import {
  AppsV1Api,
  CoreV1Api,
  KubeConfig,
  Log,
  PortForward,
  VersionApi,
  dumpYaml,
} from '@kubernetes/client-node';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { currentSettingsProfileId, getAppSettings, getIntegrationAccount, listIntegrationAccounts } from './db.js';

const REQUEST_TIMEOUT_MS = 12_000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

export type K8sRefreshMode = 'aws-eks' | 'custom' | 'none';

export type K8sConfig = {
  accountId: number | null;
  accountName: string | null;
  configPath: string | null;
  context: string | null;
  refreshMode: K8sRefreshMode;
  refreshCommand: string | null;
};

export class KubeError extends Error {
  statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'KubeError';
    this.statusCode = statusCode;
  }
}

export type KubeStatus = {
  configured: boolean;
  reachable: boolean;
  context: string | null;
  cluster: string | null;
  server: string | null;
  version: string | null;
  contexts: { name: string; cluster: string; namespace?: string }[];
  awsProfile: string | null;
  awsRegion: string | null;
  refreshMode: K8sRefreshMode;
  error?: string;
};

export type PodSummary = {
  name: string;
  namespace: string;
  phase: string;
  status: string;
  ready: string;
  restarts: number;
  node: string | null;
  ageSeconds: number;
  containers: {
    name: string;
    image: string;
    ready: boolean;
    restarts: number;
    state: string;
  }[];
};

export type DeploymentSummary = {
  name: string;
  namespace: string;
  ready: string;
  readyCount: number;
  replicas: number;
  updated: number;
  available: number;
  ageSeconds: number;
  images: string[];
};

export type TunnelKind = 'pod' | 'service' | 'deployment';

export type KubeTunnel = {
  id: string;
  accountId: number | null;
  context: string;
  namespace: string;
  kind: TunnelKind;
  target: string;
  remotePort: number;
  localPort: number;
  status: 'starting' | 'running' | 'error';
  clients: number;
  startedAt: string;
  lastError?: string;
};

export type KubeLogRecording = {
  id: string;
  accountId: number | null;
  context: string;
  namespace: string;
  pod: string;
  container: string;
  filePath: string;
  status: 'recording' | 'stopped' | 'error';
  startedAt: string;
  stoppedAt: string | null;
  bytes: number;
  lastError?: string;
};

export type EventSummary = {
  name: string;
  namespace: string;
  type: string;
  reason: string;
  message: string;
  object: string;
  ageSeconds: number;
};

export type SecretSummary = {
  name: string;
  namespace: string;
  type: string;
  keys: string[];
  ageSeconds: number;
};

export type SecretDetail = SecretSummary & {
  data: { key: string; value: string }[];
};

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

function timeout<T>(promise: Promise<T>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new KubeError(`The cluster did not respond within ${timeoutMs / 1000}s`)),
      timeoutMs,
    );
    timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

function parseErrorBody(rawMessage: string): unknown {
  const index = rawMessage.indexOf('Body: ');
  if (index === -1) return undefined;
  const chunk = rawMessage.slice(index + 6).trim();
  try {
    const parsed: unknown = JSON.parse(chunk);
    return typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
  } catch {
    return undefined;
  }
}

function causeCode(err: unknown): string | undefined {
  let current = (err as { cause?: unknown })?.cause;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    const code = (current as { code?: string }).code;
    if (typeof code === 'string' && code.length > 0) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function networkMessage(err: unknown): string | undefined {
  const code = causeCode(err);
  if (!code) return undefined;
  const messages: Record<string, string> = {
    ECONNREFUSED: 'Could not connect to the cluster: connection refused (ECONNREFUSED)',
    ENOTFOUND: 'Could not resolve cluster host (ENOTFOUND)',
    EAI_AGAIN: 'Cluster DNS is unavailable (EAI_AGAIN)',
    ETIMEDOUT: 'Network timeout connecting to the cluster (ETIMEDOUT)',
    EHOSTUNREACH: 'Cluster host is unreachable (EHOSTUNREACH)',
    ENETUNREACH: 'No network route to the cluster (ENETUNREACH)',
    UND_ERR_CONNECT_TIMEOUT: 'Network timeout connecting to the cluster',
    CERT_HAS_EXPIRED: 'Cluster certificate has expired',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'Cluster TLS certificate is self-signed and untrusted',
    SELF_SIGNED_CERT_IN_CHAIN: 'Cluster TLS chain contains an untrusted certificate',
  };
  return messages[code] ?? `Network error connecting to the cluster (${code})`;
}

export function toKubeError(err: unknown): KubeError {
  if (err instanceof KubeError) return err;
  const raw = err as { message?: string; code?: number; statusCode?: number; body?: unknown };
  const rawMessage = raw?.message ?? 'Unknown error communicating with Kubernetes';
  const httpCode = Number(rawMessage.match(/HTTP-Code:\s*(\d+)/)?.[1] ?? 0) || undefined;

  let body = raw?.body ?? parseErrorBody(rawMessage);
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      // body was not JSON
    }
  }

  const bodyMessage =
    body && typeof body === 'object' && 'message' in body
      ? String((body as { message: unknown }).message)
      : undefined;
  const kubernetesMessage = rawMessage.match(/Message:\s*([^\n]+)/)?.[1];
  const usefulMessage =
    kubernetesMessage && !kubernetesMessage.includes('Unknown API Status Code')
      ? kubernetesMessage
      : undefined;

  const message =
    bodyMessage ??
    usefulMessage ??
    (httpCode
      ? `Kubernetes responded ${httpCode}`
      : (networkMessage(err) ?? rawMessage.replace(/^Error:\s*/, '')));

  return new KubeError(
    message.replace(/\s+/g, ' ').trim(),
    raw?.code ?? raw?.statusCode ?? httpCode,
  );
}

function mergeKubeConfig(base: KubeConfig, extra: KubeConfig): void {
  const clusterNames = new Set(base.getClusters().map((cluster) => cluster.name));
  for (const cluster of extra.getClusters()) {
    if (clusterNames.has(cluster.name)) continue;
    base.addCluster(cluster);
    clusterNames.add(cluster.name);
  }

  const userNames = new Set(base.getUsers().map((user) => user.name));
  for (const user of extra.getUsers()) {
    if (userNames.has(user.name)) continue;
    base.addUser(user);
    userNames.add(user.name);
  }

  const contextNames = new Set(base.getContexts().map((ctx) => ctx.name));
  for (const ctx of extra.getContexts()) {
    if (contextNames.has(ctx.name)) continue;
    base.addContext(ctx);
    contextNames.add(ctx.name);
  }
}

function loadKubeConfig(configPath?: string): KubeConfig {
  const kc = new KubeConfig();
  const raw = configPath ?? '';
  const files = raw.split(path.delimiter).filter(Boolean);

  if (files.length === 0) {
    kc.loadFromFile(path.join(os.homedir(), '.kube', 'config'));
    return kc;
  }

  kc.loadFromFile(expandHome(files[0]));
  for (const file of files.slice(1)) {
    const extra = new KubeConfig();
    extra.loadFromFile(expandHome(file));
    mergeKubeConfig(kc, extra);
  }
  return kc;
}

export function resolveK8sConfig(accountId?: number | null): K8sConfig {
  if (accountId) {
    const account = getIntegrationAccount(accountId);
    if (account.kind !== 'k8s') {
      throw new KubeError('The selected entry is not a Kubernetes kubeconfig.', 400);
    }
    return {
      accountId: account.id,
      accountName: account.name,
      configPath: String(account.config.configPath ?? '') || null,
      context: String(account.config.context ?? '') || null,
      refreshMode: refreshModeOf(account.config.refreshMode),
      refreshCommand: String(account.config.refreshCommand ?? '') || null,
    };
  }

  const settings = getAppSettings();
  return {
    accountId: null,
    accountName: null,
    configPath: settings.k8sConfigPath || null,
    context: settings.k8sContext || null,
    refreshMode: 'none',
    refreshCommand: null,
  };
}

function awsRegionFor(kc: KubeConfig): string | null {
  const exec = kc.getCurrentUser()?.exec as
    | { args?: string[]; env?: { name?: string; value?: string }[] }
    | undefined;
  const args = exec?.args ?? [];
  const index = args.indexOf('--region');
  if (index !== -1 && args[index + 1]) return args[index + 1] ?? null;
  const fromEnv = (exec?.env ?? []).find((item) => item.name === 'AWS_REGION' || item.name === 'AWS_DEFAULT_REGION');
  if (fromEnv?.value) return fromEnv.value;
  // arn:aws:eks:<region>:<account>:cluster/<name>
  const arn = kc.getCurrentCluster()?.name ?? '';
  const match = /^arn:aws:eks:([a-z0-9-]+):/.exec(arn);
  return match?.[1] ?? null;
}

function awsProfileFor(kc: KubeConfig): string | null {
  const exec = kc.getCurrentUser()?.exec as
    | { env?: { name?: string; value?: string }[] }
    | undefined;
  const entry = (exec?.env ?? []).find(
    (item) => item.name === 'AWS_PROFILE' || item.name === 'AWS_DEFAULT_PROFILE',
  );
  const value = entry?.value?.trim();
  return value ? value : null;
}

function refreshModeOf(value: unknown): K8sRefreshMode {
  const mode = String(value ?? '').toLowerCase();
  if (mode === 'custom' || mode === 'none') return mode;
  // Existing EKS entries predate the setting; keep their behaviour working.
  return 'aws-eks';
}

function loadConfig(accountId?: number | null, context?: string): KubeConfig {
  const account = resolveK8sConfig(accountId);
  const configPath = account.configPath ?? undefined;
  let kc: KubeConfig;

  try {
    kc = loadKubeConfig(configPath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new KubeError(
      `Could not read the kubeconfig (${configPath ?? 'KUBECONFIG or ~/.kube/config'}): ${detail}`,
    );
  }

  const contexts = kc.getContexts();
  if (contexts.length === 0) {
    throw new KubeError('The kubeconfig has no contexts configured');
  }

  const selected = context || account.context || kc.getCurrentContext();
  if (!contexts.some((ctx) => ctx.name === selected)) {
    throw new KubeError(`The context "${selected}" does not exist in the kubeconfig`);
  }
  kc.setCurrentContext(selected);

  return kc;
}

export async function getStatus(
  accountId?: number | null,
  context?: string,
): Promise<KubeStatus> {
  let kc: KubeConfig;
  try {
    kc = loadConfig(accountId, context);
  } catch (err) {
    const detail = err instanceof KubeError ? err.message : String(err);
    return {
      configured: false,
      reachable: false,
      context: null,
      cluster: null,
      server: null,
      version: null,
      contexts: [],
      awsProfile: null,
      awsRegion: null,
      refreshMode: resolveK8sConfig(accountId).refreshMode,
      error: detail,
    };
  }

  const cluster = kc.getCurrentCluster();
  const base: KubeStatus = {
    configured: true,
    reachable: false,
    context: kc.getCurrentContext(),
    cluster: cluster?.name ?? null,
    server: cluster?.server ?? null,
    version: null,
    contexts: kc.getContexts().map((ctx) => ({
      name: ctx.name,
      cluster: ctx.cluster,
      namespace: ctx.namespace,
    })),
    awsProfile: awsProfileFor(kc),
    awsRegion: awsRegionFor(kc),
    refreshMode: resolveK8sConfig(accountId).refreshMode,
  };

  try {
    const versionApi = kc.makeApiClient(VersionApi);
    const version = await timeout(versionApi.getCode());
    return { ...base, reachable: true, version: version.gitVersion ?? null };
  } catch (err) {
    const kubeErr = toKubeError(err);
    return { ...base, error: kubeErr.message };
  }
}

function ageSeconds(created?: Date): number {
  if (!created) return 0;
  return Math.max(0, Math.round((Date.now() - new Date(created).getTime()) / 1000));
}

function containerState(state?: {
  running?: { startedAt?: Date };
  waiting?: { reason?: string };
  terminated?: { reason?: string };
}): string {
  if (!state) return 'unknown';
  if (state.running) return 'running';
  if (state.waiting) return state.waiting.reason ?? 'waiting';
  if (state.terminated) return state.terminated.reason ?? 'terminated';
  return 'unknown';
}

function podStatus(pod: {
  metadata?: { deletionTimestamp?: Date };
  status?: {
    phase?: string;
    reason?: string;
    containerStatuses?: {
      ready: boolean;
      restartCount: number;
      state?: {
        running?: unknown;
        waiting?: { reason?: string };
        terminated?: { reason?: string };
      };
    }[];
  };
}): string {
  if (pod.metadata?.deletionTimestamp) return 'Terminating';
  const status = pod.status;
  if (!status) return 'Unknown';
  const waiting = status.containerStatuses
    ?.map((c) => c.state?.waiting?.reason)
    .find((reason) => Boolean(reason));
  if (waiting) return waiting;
  if (status.phase === 'Running') {
    const allReady = status.containerStatuses?.every((c) => c.ready) ?? false;
    if (!allReady) return 'NotReady';
    return 'Running';
  }
  return status.phase ?? status.reason ?? 'Unknown';
}

export async function listNamespaces(
  accountId: number | null | undefined,
  context: string | undefined,
): Promise<string[]> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const list = await timeout(api.listNamespace());
  return (list.items ?? [])
    .map((ns) => ns.metadata?.name ?? '')
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export type KubeconfigRefresh = {
  ok: boolean;
  command: string;
  output: string;
};

function awsBinary(): string {
  for (const candidate of ['/usr/local/bin/aws', '/opt/homebrew/bin/aws', '/usr/bin/aws']) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return 'aws';
}

/**
 * Mirrors the shell aliases, e.g.
 * aws --profile samldev-ia eks --region us-east-1 update-kubeconfig \
 *   --kubeconfig ~/.kube/dev-ia --name dev-ia
 */
function runCommand(
  binary: string,
  args: string[],
  display: string,
): Promise<KubeconfigRefresh> {
  return new Promise<KubeconfigRefresh>((resolve) => {
    const child = spawn(binary, args, {
      env: { ...process.env, AWS_PAGER: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 20_000) output = output.slice(-20_000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2_000);
    }, 60_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, command: display, output: `${output}\n${err.message}`.trim() });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, command: display, output: output.trim() });
    });
  });
}

/**
 * Regenerates the kubeconfig with whatever the entry declares:
 *  - aws-eks: `aws eks update-kubeconfig`, mirroring the dia/dcp aliases.
 *  - custom:  the command stored in the entry.
 */
export async function refreshKubeconfig(
  accountId?: number | null,
  context?: string,
): Promise<KubeconfigRefresh> {
  const account = resolveK8sConfig(accountId);

  if (account.refreshMode === 'none') {
    throw new KubeError('This kubeconfig has no refresh method configured.', 400);
  }

  if (account.refreshMode === 'custom') {
    const command = account.refreshCommand?.trim();
    if (!command) {
      throw new KubeError('Set the refresh command for this kubeconfig in Settings.', 400);
    }
    return runCommand('/bin/sh', ['-c', command], command);
  }

  const kc = loadConfig(accountId, context);
  const cluster = kc.getCurrentCluster();
  const profile = awsProfileFor(kc);
  const region = awsRegionFor(kc);

  if (!account.configPath) {
    throw new KubeError('Set a kubeconfig path for this entry in Settings first.', 400);
  }
  if (!cluster?.name) {
    throw new KubeError('The kubeconfig has no current cluster.', 400);
  }
  if (!profile) {
    throw new KubeError('The kubeconfig does not declare an AWS profile to use.', 400);
  }

  // The kubeconfig names EKS clusters by ARN; the CLI expects the short name.
  const clusterName = cluster.name.includes('cluster/')
    ? (cluster.name.split('cluster/').pop() ?? cluster.name)
    : cluster.name;

  const args = [
    '--profile',
    profile,
    'eks',
    '--region',
    region ?? 'us-east-1',
    'update-kubeconfig',
    '--kubeconfig',
    expandHome(account.configPath),
    '--name',
    clusterName,
  ];

  return runCommand(awsBinary(), args, `${awsBinary()} ${args.join(' ')}`);
}

export async function listPods(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string | undefined,
): Promise<PodSummary[]> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const list = namespace
    ? await timeout(api.listNamespacedPod({ namespace }))
    : await timeout(api.listPodForAllNamespaces());

  return (list.items ?? [])
    .map((pod) => {
      const containers = pod.status?.containerStatuses ?? [];
      const readyCount = containers.filter((c) => c.ready).length;
      return {
        name: pod.metadata?.name ?? '—',
        namespace: pod.metadata?.namespace ?? namespace ?? '—',
        phase: pod.status?.phase ?? 'Unknown',
        status: podStatus(pod),
        ready: `${readyCount}/${containers.length || (pod.spec?.containers.length ?? 0)}`,
        restarts: containers.reduce((sum, c) => sum + (c.restartCount ?? 0), 0),
        node: pod.spec?.nodeName ?? null,
        ageSeconds: ageSeconds(pod.metadata?.creationTimestamp),
        containers: containers.map((c) => ({
          name: c.name,
          image: c.image ?? '',
          ready: c.ready,
          restarts: c.restartCount ?? 0,
          state: containerState(c.state),
        })),
      };
    })
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

export async function listDeployments(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string | undefined,
): Promise<DeploymentSummary[]> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(AppsV1Api);
  const list = namespace
    ? await timeout(api.listNamespacedDeployment({ namespace }))
    : await timeout(api.listDeploymentForAllNamespaces());

  return (list.items ?? [])
    .map((dep) => {
      const replicas = dep.spec?.replicas ?? 0;
      const ready = dep.status?.readyReplicas ?? 0;
      return {
        name: dep.metadata?.name ?? '—',
        namespace: dep.metadata?.namespace ?? namespace ?? '—',
        ready: `${ready}/${replicas}`,
        readyCount: ready,
        replicas,
        updated: dep.status?.updatedReplicas ?? 0,
        available: dep.status?.availableReplicas ?? 0,
        ageSeconds: ageSeconds(dep.metadata?.creationTimestamp),
        images: (dep.spec?.template?.spec?.containers ?? []).map((c) => c.image ?? '').filter(Boolean),
      };
    })
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

export async function listEvents(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string | undefined,
): Promise<EventSummary[]> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const list = namespace
    ? await timeout(api.listNamespacedEvent({ namespace }))
    : await timeout(api.listEventForAllNamespaces());

  return (list.items ?? [])
    .map((event) => ({
      name: event.metadata?.name ?? '—',
      namespace: event.metadata?.namespace ?? namespace ?? '—',
      type: event.type ?? 'Normal',
      reason: event.reason ?? '—',
      message: event.message ?? '',
      object: `${event.involvedObject?.kind ?? 'Object'}/${event.involvedObject?.name ?? '—'}`,
      ageSeconds: ageSeconds(event.lastTimestamp ?? event.eventTime ?? event.metadata?.creationTimestamp),
    }))
    .sort((a, b) => a.ageSeconds - b.ageSeconds)
    .slice(0, 100);
}

export async function listSecrets(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string | undefined,
): Promise<SecretSummary[]> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const list = namespace
    ? await timeout(api.listNamespacedSecret({ namespace }), 30_000)
    : await timeout(api.listSecretForAllNamespaces(), 30_000);

  return (list.items ?? [])
    .map((secret) => ({
      name: secret.metadata?.name ?? '—',
      namespace: secret.metadata?.namespace ?? namespace ?? '—',
      type: secret.type ?? 'Opaque',
      keys: Object.keys(secret.data ?? {}).sort(),
      ageSeconds: ageSeconds(secret.metadata?.creationTimestamp),
    }))
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

function decodeSecretValue(value: string): string {
  try {
    return Buffer.from(value, 'base64').toString('utf8');
  } catch {
    return value;
  }
}

export async function getSecret(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string,
  name: string,
): Promise<SecretDetail> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const secret = await timeout(api.readNamespacedSecret({ namespace, name }));
  const data = Object.entries(secret.data ?? {})
    .map(([key, value]) => ({ key, value: decodeSecretValue(value) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  return {
    name: secret.metadata?.name ?? name,
    namespace: secret.metadata?.namespace ?? namespace,
    type: secret.type ?? 'Opaque',
    keys: data.map((item) => item.key),
    ageSeconds: ageSeconds(secret.metadata?.creationTimestamp),
    data,
  };
}

export async function getPodManifest(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string,
  pod: string,
): Promise<string> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  const object = await timeout(api.readNamespacedPod({ namespace, name: pod }));
  return dumpYaml(object, { noRefs: true, lineWidth: 120 });
}

export async function getPodLogs(
  accountId: number | null | undefined,
  context: string | undefined,
  namespace: string,
  pod: string,
  container?: string,
  tailLines = 200,
): Promise<string> {
  const kc = loadConfig(accountId, context);
  const api = kc.makeApiClient(CoreV1Api);
  return timeout(
    api.readNamespacedPodLog({
      namespace,
      name: pod,
      container,
      tailLines: Math.min(Math.max(tailLines, 1), 2000),
      timestamps: true,
    }),
  );
}

type TunnelRecord = KubeTunnel & {
  profileId: number;
  server: net.Server;
  sockets: Set<net.Socket>;
  forwards: Set<{ close: () => void }>;
};

type LogRecordingRecord = KubeLogRecording & {
  profileId: number;
  controller?: AbortController;
  stream?: fs.WriteStream;
};

const tunnels = new Map<string, TunnelRecord>();
const logRecordings = new Map<string, LogRecordingRecord>();

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function kubeName(value: unknown, label: string): string {
  const name = String(value ?? '').trim();
  if (!name || name.length > 253 || !/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/.test(name)) {
    throw new KubeError(`Invalid ${label}.`, 400);
  }
  return name;
}

function portNumber(value: unknown, label: string, allowZero = false): number {
  const port = Number(value);
  const min = allowZero ? 0 : 1;
  if (!Number.isInteger(port) || port < min || port > 65535) {
    throw new KubeError(`${label} must be between ${min} and 65535.`, 400);
  }
  return port;
}

function tunnelSummary(record: TunnelRecord): KubeTunnel {
  return {
    id: record.id,
    accountId: record.accountId,
    context: record.context,
    namespace: record.namespace,
    kind: record.kind,
    target: record.target,
    remotePort: record.remotePort,
    localPort: record.localPort,
    status: record.status,
    clients: record.sockets.size,
    startedAt: record.startedAt,
    ...(record.lastError ? { lastError: record.lastError } : {}),
  };
}

export async function startTunnel(raw: Record<string, unknown>): Promise<KubeTunnel> {
  const kind = String(raw.kind ?? '') as TunnelKind;
  if (!['pod', 'service', 'deployment'].includes(kind)) {
    throw new KubeError('Tunnel target must be pod, service, or deployment.', 400);
  }
  const namespace = kubeName(raw.namespace, 'namespace');
  const target = kubeName(raw.target, 'target name');
  const remotePort = portNumber(raw.remotePort, 'Target port');
  const localPort = portNumber(raw.localPort ?? 0, 'Local port', true);
  const rawAccount = raw.accountId ?? raw.account;
  const accountId =
    rawAccount === undefined || rawAccount === null || rawAccount === ''
      ? null
      : Number(rawAccount);
  const kc = loadConfig(
    Number.isInteger(accountId) && Number(accountId) > 0 ? Number(accountId) : null,
    optionalString(raw.context),
  );

  const record: TunnelRecord = {
    id: randomUUID(),
    profileId: currentSettingsProfileId(),
    accountId: Number.isInteger(accountId) && Number(accountId) > 0 ? Number(accountId) : null,
    context: kc.getCurrentContext(),
    namespace,
    kind,
    target,
    remotePort,
    localPort,
    status: 'starting',
    clients: 0,
    startedAt: new Date().toISOString(),
    server: null as unknown as net.Server,
    sockets: new Set(),
    forwards: new Set(),
  };

  const server = net.createServer((socket) => {
    record.sockets.add(socket);
    socket.on('error', () => {
      // A client can disconnect at any time.
    });
    socket.on('close', () => {
      record.sockets.delete(socket);
    });

    const input = new PassThrough();
    const output = new PassThrough();
    socket.pipe(input);
    output.pipe(socket);

    const forward = new PortForward(kc, false);
    const connection =
      kind === 'service'
        ? forward.portForwardService(namespace, target, [remotePort], output, null, input)
        : kind === 'deployment'
          ? forward.portForwardDeployment(namespace, target, [remotePort], output, null, input)
          : forward.portForward(namespace, target, [remotePort], output, null, input);

    connection
      .then((forwardSocket) => {
        const resolved = typeof forwardSocket === 'function' ? forwardSocket() : forwardSocket;
        if (!resolved) return;
        if (socket.destroyed) {
          resolved.close();
          return;
        }
        record.forwards.add(resolved);
        socket.once('close', () => {
          try {
            resolved.close();
          } catch {
            // already closed
          }
          record.forwards.delete(resolved);
          input.destroy();
          output.destroy();
        });
      })
      .catch((err) => {
        record.lastError = toKubeError(err).message;
        socket.destroy();
      });
  });

  record.server = server;
  server.on('error', (err) => {
    record.status = 'error';
    record.lastError = err.message;
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE') {
          reject(new KubeError(`Local port ${localPort} is already in use.`, 409));
        } else {
          reject(new KubeError(`Could not open local port: ${err.message}`, 502));
        }
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(localPort, '127.0.0.1');
    });
  } catch (err) {
    server.close();
    throw err;
  }

  const address = server.address();
  if (address && typeof address === 'object') record.localPort = address.port;
  record.status = 'running';
  tunnels.set(record.id, record);
  return tunnelSummary(record);
}

export function listTunnels(): KubeTunnel[] {
  const profileId = currentSettingsProfileId();
  return [...tunnels.values()]
    .filter((record) => record.profileId === profileId)
    .map(tunnelSummary)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

export async function stopTunnel(id: string): Promise<{ ok: true; id: string }> {
  const record = tunnels.get(id);
  if (!record || record.profileId !== currentSettingsProfileId()) {
    throw new KubeError('Tunnel not found.', 404);
  }
  tunnels.delete(id);
  for (const socket of record.sockets) socket.destroy();
  for (const forward of record.forwards) {
    try {
      forward.close();
    } catch {
      // already closed
    }
  }
  await new Promise<void>((resolve) => {
    record.server.close(() => resolve());
    setTimeout(resolve, 2_000).unref();
  });
  return { ok: true, id };
}

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]+/g, '_');
}

function recordingSummary(record: LogRecordingRecord): KubeLogRecording {
  return {
    id: record.id,
    accountId: record.accountId,
    context: record.context,
    namespace: record.namespace,
    pod: record.pod,
    container: record.container,
    filePath: record.filePath,
    status: record.status,
    startedAt: record.startedAt,
    stoppedAt: record.stoppedAt,
    bytes: record.stream?.bytesWritten ?? record.bytes,
    ...(record.lastError ? { lastError: record.lastError } : {}),
  };
}

export async function startLogRecording(raw: Record<string, unknown>): Promise<KubeLogRecording> {
  const namespace = kubeName(raw.namespace, 'namespace');
  const pod = kubeName(raw.pod, 'pod name');
  const container = kubeName(raw.container, 'container name');
  const tailLines = Math.min(Math.max(Math.trunc(Number(raw.tailLines ?? 200)) || 200, 1), 2_000);
  const rawAccount = raw.accountId ?? raw.account;
  const accountId =
    rawAccount === undefined || rawAccount === null || rawAccount === ''
      ? null
      : Number(rawAccount);
  const kc = loadConfig(
    Number.isInteger(accountId) && Number(accountId) > 0 ? Number(accountId) : null,
    optionalString(raw.context),
  );
  const contextName = kc.getCurrentContext();

  const requested = optionalString(raw.filePath);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = requested
    ? path.resolve(projectRoot, expandHome(requested))
    : path.join(
        projectRoot,
        'data',
        'logs',
        'k8s',
        safeSegment(contextName),
        safeSegment(namespace),
        `${safeSegment(pod)}_${safeSegment(container)}_${stamp}.log`,
      );

  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const stream = fs.createWriteStream(filePath, { flags: 'a' });
  const record: LogRecordingRecord = {
    id: randomUUID(),
    profileId: currentSettingsProfileId(),
    accountId: Number.isInteger(accountId) && Number(accountId) > 0 ? Number(accountId) : null,
    context: contextName,
    namespace,
    pod,
    container,
    filePath,
    status: 'recording',
    startedAt: new Date().toISOString(),
    stoppedAt: null,
    bytes: 0,
    stream,
  };

  stream.on('error', (err) => {
    record.status = 'error';
    record.lastError = err.message;
    record.stoppedAt = new Date().toISOString();
  });
  stream.on('close', () => {
    record.bytes = stream.bytesWritten;
    if (record.status === 'recording') {
      record.status = 'stopped';
      record.stoppedAt = new Date().toISOString();
    }
  });

  try {
    const log = new Log(kc);
    record.controller = await log.log(namespace, pod, container, stream, {
      follow: true,
      tailLines,
      timestamps: true,
    });
  } catch (err) {
    stream.destroy();
    record.status = 'error';
    record.lastError = toKubeError(err).message;
    record.stoppedAt = new Date().toISOString();
    logRecordings.set(record.id, record);
    throw new KubeError(record.lastError, 502);
  }

  logRecordings.set(record.id, record);
  return recordingSummary(record);
}

export function listLogRecordings(): KubeLogRecording[] {
  const profileId = currentSettingsProfileId();
  return [...logRecordings.values()]
    .filter((record) => record.profileId === profileId)
    .map(recordingSummary)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export function stopLogRecording(id: string): { ok: true; recording: KubeLogRecording } {
  const record = logRecordings.get(id);
  if (!record || record.profileId !== currentSettingsProfileId()) {
    throw new KubeError('Log recording not found.', 404);
  }
  record.controller?.abort();
  record.stream?.end();
  record.status = 'stopped';
  record.stoppedAt = new Date().toISOString();
  record.bytes = record.stream?.bytesWritten ?? record.bytes;
  return { ok: true, recording: recordingSummary(record) };
}


export type KubeLoadedAccountSummary = {
  id: number | null;
  name: string;
  configPath: string;
  currentContext: string | null;
  contexts: string[];
  loaded: boolean;
  error?: string;
};

export type KubeDirFileSummary = {
  name: string;
  path: string;
  currentContext: string | null;
  contexts: string[];
  valid: boolean;
};

export type KubeLocalSummary = {
  accounts: KubeLoadedAccountSummary[];
  kubeDirFiles: KubeDirFileSummary[];
  activeTunnels: number;
};

function inspectKubeconfig(configPath?: string, defaultContext?: string | null): {
  loaded: boolean;
  currentContext: string | null;
  contexts: string[];
  error?: string;
} {
  try {
    const kc = loadKubeConfig(configPath);
    const contexts = kc.getContexts().map((ctx) => ctx.name);
    const current = defaultContext || kc.getCurrentContext() || contexts[0] || null;
    return { loaded: contexts.length > 0, currentContext: current, contexts };
  } catch (err) {
    return {
      loaded: false,
      currentContext: null,
      contexts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function scanKubeDirectory(): KubeDirFileSummary[] {
  const kubeDir = path.join(os.homedir(), '.kube');
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(kubeDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: KubeDirFileSummary[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.startsWith('.') || entry.name.endsWith('.lock')) continue;
    const fullPath = path.join(kubeDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.size === 0 || stat.size > 2_000_000) continue;
      const kc = new KubeConfig();
      kc.loadFromFile(fullPath);
      const contexts = kc.getContexts().map((ctx) => ctx.name);
      if (contexts.length === 0 && kc.getClusters().length === 0) continue;
      files.push({
        name: entry.name,
        path: `~/.kube/${entry.name}`,
        currentContext: kc.getCurrentContext() || contexts[0] || null,
        contexts,
        valid: contexts.length > 0,
      });
    } catch {
      // Ignore non-kubeconfig files inside ~/.kube (e.g. cache files)
    }
  }

  return files.sort((a, b) =>
    a.name === 'config' ? -1 : b.name === 'config' ? 1 : a.name.localeCompare(b.name),
  );
}

export function getKubeLocalSummary(): KubeLocalSummary {
  const configuredAccounts = listIntegrationAccounts('k8s');
  const accounts: KubeLoadedAccountSummary[] = configuredAccounts.map((account) => {
    const configPath = String(account.config.configPath ?? '') || '~/.kube/config';
    const context = String(account.config.context ?? '') || null;
    const inspected = inspectKubeconfig(String(account.config.configPath ?? '') || undefined, context);
    return {
      id: account.id,
      name: account.name,
      configPath,
      currentContext: inspected.currentContext,
      contexts: inspected.contexts,
      loaded: inspected.loaded,
      ...(inspected.error ? { error: inspected.error } : {}),
    };
  });

  if (accounts.length === 0) {
    const settings = getAppSettings();
    const configPath = settings.k8sConfigPath || '~/.kube/config';
    const inspected = inspectKubeconfig(
      settings.k8sConfigPath || undefined,
      settings.k8sContext || null,
    );
    if (inspected.loaded || settings.k8sConfigPath) {
      accounts.push({
        id: null,
        name: 'Default',
        configPath,
        currentContext: inspected.currentContext,
        contexts: inspected.contexts,
        loaded: inspected.loaded,
        ...(inspected.error ? { error: inspected.error } : {}),
      });
    }
  }

  return {
    accounts,
    kubeDirFiles: scanKubeDirectory(),
    activeTunnels: listTunnels().length,
  };
}
