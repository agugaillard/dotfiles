import { AppsV1Api, CoreV1Api, KubeConfig, VersionApi } from '@kubernetes/client-node';
import os from 'node:os';
import path from 'node:path';

const REQUEST_TIMEOUT_MS = 12_000;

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

export type EventSummary = {
  name: string;
  namespace: string;
  type: string;
  reason: string;
  message: string;
  object: string;
  ageSeconds: number;
};

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

function timeout<T>(promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new KubeError(`El cluster no respondió en ${REQUEST_TIMEOUT_MS / 1000}s`)),
      REQUEST_TIMEOUT_MS,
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
    ECONNREFUSED: 'No pude conectar con el cluster: conexión rechazada (ECONNREFUSED)',
    ENOTFOUND: 'No pude resolver el host del cluster (ENOTFOUND)',
    EAI_AGAIN: 'El DNS del cluster no está disponible (EAI_AGAIN)',
    ETIMEDOUT: 'Timeout de red conectando al cluster (ETIMEDOUT)',
    EHOSTUNREACH: 'El host del cluster no es alcanzable (EHOSTUNREACH)',
    ENETUNREACH: 'No hay ruta de red hacia el cluster (ENETUNREACH)',
    UND_ERR_CONNECT_TIMEOUT: 'Timeout de red conectando al cluster',
    CERT_HAS_EXPIRED: 'El certificado del cluster está vencido',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'El certificado TLS del cluster es self-signed y no es confiable',
    SELF_SIGNED_CERT_IN_CHAIN: 'La cadena TLS del cluster tiene un certificado no confiable',
  };
  return messages[code] ?? `Error de red conectando al cluster (${code})`;
}

export function toKubeError(err: unknown): KubeError {
  if (err instanceof KubeError) return err;
  const raw = err as { message?: string; code?: number; statusCode?: number; body?: unknown };
  const rawMessage = raw?.message ?? 'Error desconocido hablando con Kubernetes';
  const httpCode = Number(rawMessage.match(/HTTP-Code:\s*(\d+)/)?.[1] ?? 0) || undefined;

  let body = raw?.body ?? parseErrorBody(rawMessage);
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      // body no era JSON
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
      ? `Kubernetes respondió ${httpCode}`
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
  const raw = configPath ?? process.env.KUBECONFIG ?? '';
  const files = raw.split(path.delimiter).filter(Boolean);

  if (files.length === 0) {
    kc.loadFromDefault();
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

function loadConfig(context?: string): KubeConfig {
  const configPath = process.env.K8S_CONFIG_PATH;
  let kc: KubeConfig;

  try {
    kc = loadKubeConfig(configPath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new KubeError(
      `No pude leer el kubeconfig (${configPath ?? 'KUBECONFIG o ~/.kube/config'}): ${detail}`,
    );
  }

  const contexts = kc.getContexts();
  if (contexts.length === 0) {
    throw new KubeError('El kubeconfig no tiene contextos configurados');
  }

  const selected = context || process.env.K8S_CONTEXT || kc.getCurrentContext();
  if (!contexts.some((ctx) => ctx.name === selected)) {
    throw new KubeError(`El contexto "${selected}" no existe en el kubeconfig`);
  }
  kc.setCurrentContext(selected);

  return kc;
}

export async function getStatus(context?: string): Promise<KubeStatus> {
  let kc: KubeConfig;
  try {
    kc = loadConfig(context);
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

export async function listNamespaces(context: string | undefined): Promise<string[]> {
  const kc = loadConfig(context);
  const api = kc.makeApiClient(CoreV1Api);
  const list = await timeout(api.listNamespace());
  return (list.items ?? [])
    .map((ns) => ns.metadata?.name ?? '')
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export async function listPods(context: string | undefined, namespace: string | undefined): Promise<PodSummary[]> {
  const kc = loadConfig(context);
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
  context: string | undefined,
  namespace: string | undefined,
): Promise<DeploymentSummary[]> {
  const kc = loadConfig(context);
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
  context: string | undefined,
  namespace: string | undefined,
): Promise<EventSummary[]> {
  const kc = loadConfig(context);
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

export async function getPodLogs(
  context: string | undefined,
  namespace: string,
  pod: string,
  container?: string,
  tailLines = 200,
): Promise<string> {
  const kc = loadConfig(context);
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
