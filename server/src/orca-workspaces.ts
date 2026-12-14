import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { getAppSettings } from './db.js';
import {
  readOrcaAgentHistory,
  readOrcaAgentModel,
  readOrcaRuntimeStatus,
  type OrcaAgentRuntimeStatus,
} from './orca-runtime.js';

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 10_000;

export type OrcaLinkedPr = {
  repo: string;
  number: number;
  url: string;
};

export type OrcaEnvironmentInfo = {
  id: string;
  name: string;
};

export type OrcaWorkspace = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  workspaceStatus: string;
  linkedPrs: OrcaLinkedPr[];
  repoId: string;
  projectId: string;
  hostId: string;
  hostName: string;
  environment: string | null;
};

export type OrcaWorkspaceSummary = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  isMainWorktree: boolean;
  workspaceStatus: string;
  lastActivityAt: string | null;
  isPinned: boolean;
  linkedPrs: OrcaLinkedPr[];
  repoId: string;
  projectId: string;
  hostId: string;
  hostName: string;
  environment: string | null;
};

export type OrcaInstalledAgent = {
  id: string;
  name: string;
  isDefault: boolean;
  environment: string | null;
};

export type OrcaAgentModel = {
  id: string;
  label: string;
  isDefault: boolean;
  description?: string;
};

export type OrcaLaunchAgentInput = {
  worktreeId: string;
  agent: string;
  model?: string;
  prompt?: string;
  surface?: 'chat' | 'terminal';
  environment?: string | null;
};

export type OrcaUpdateWorkspaceInput = {
  id: string;
  workspaceStatus?: string;
  environment?: string | null;
};

export type OrcaProject = {
  id: string;
  projectId: string;
  repoId: string;
  displayName: string;
  path: string;
  kind: string;
  hostId: string;
  hostName: string;
  environment: string | null;
  setupState: string;
  workspaces: OrcaWorkspaceSummary[];
};

export type OrcaCreateProjectInput =
  | { mode: 'new'; name: string; parentPath: string }
  | { mode: 'existing'; path: string };

export type OrcaCreateWorkspaceInput = {
  repoId: string;
  name: string;
  baseBranch?: string;
  environment?: string | null;
};

export type OrcaAgent = {
  id: string;
  agent: string;
  kind: string;
  state: string;
  workspace: string;
  repo: string;
  title: string;
  lastMessage: string | null;
  model: string | null;
  updatedAt: string | null;
  worktreeId: string;
  worktreePath: string;
  hostId: string;
  hostName: string;
  environment: string | null;
};

export type OrcaAgentEntry = {
  kind: 'message' | 'tool' | 'interrupted' | 'other' | 'question' | 'approval';
  role: string | null;
  text: string;
  name: string;
  state: string;
  interrupted?: boolean;
  images?: string[];
  itemId?: string;
  revision?: number;
  question?: OrcaAgentQuestion;
  approval?: OrcaAgentApproval;
};

export type OrcaAgentPromptOption = {
  id: string;
  label: string;
  description?: string;
  intent?: string;
};

export type OrcaAgentQuestionPrompt = {
  id: string;
  question: string;
  header: string;
  multiSelect: boolean;
  options: OrcaAgentPromptOption[];
  freeTextQuestionId?: string;
  skippable?: boolean;
};

export type OrcaAgentQuestionAnswer = {
  questionId: string;
  optionIds: string[];
  other?: string;
};

export type OrcaAgentPromptResolution = {
  state: string;
  selectedOptionId: string | null;
  resolvedAt: number | null;
  answers: OrcaAgentQuestionAnswer[];
};

export type OrcaAgentQuestion = {
  question: string;
  options: OrcaAgentPromptOption[];
  questions: OrcaAgentQuestionPrompt[];
  resolution: OrcaAgentPromptResolution;
};

export type OrcaAgentApproval = {
  title: string;
  displayName?: string;
  toolName?: string;
  description?: string;
  detail?: string;
  options: OrcaAgentPromptOption[];
  resolution: OrcaAgentPromptResolution;
};

export type OrcaAgentDiffFile = {
  path: string;
  added: number;
  removed: number;
  edits: number;
};

export type OrcaAgentDiffStats = {
  files: OrcaAgentDiffFile[];
  added: number;
  removed: number;
  truncated: boolean;
};

export type OrcaAgentRunningCommand = {
  id: string;
  label: string;
  source: 'tool' | 'background';
  state: string;
};

export type OrcaAgentConversation = {
  id: string;
  state: string | null;
  limited: boolean;
  entries: OrcaAgentEntry[];
  diffStats?: OrcaAgentDiffStats | null;
  runningCommands?: OrcaAgentRunningCommand[];
  runtime?: OrcaAgentRuntimeStatus | null;
};

function orcaBin(): string {
  const configured = process.env.ORCA_BIN?.trim();
  if (configured) return configured;
  const app = '/Applications/Orca.app/Contents/Resources/bin/orca';
  return fs.existsSync(app) ? app : 'orca';
}

/** Orca exits non-zero for recoverable errors but still prints a JSON envelope. */
function orcaJsonError(output: unknown): string | null {
  if (typeof output !== 'string' || !output.trim()) return null;
  try {
    const parsed = JSON.parse(output) as {
      ok?: boolean;
      error?: { message?: unknown };
    };
    if (parsed.ok === false && typeof parsed.error?.message === 'string') {
      return parsed.error.message;
    }
  } catch {
    // Not JSON: fall back to the process message/stderr.
  }
  return null;
}

function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const value = error as {
      code?: unknown;
      message?: unknown;
      stdout?: unknown;
      stderr?: unknown;
    };
    if (value.code === 'ENOENT') {
      return 'orca is not installed or not on the server PATH';
    }
    const jsonMessage =
      orcaJsonError(value.stdout) ?? orcaJsonError(value.stderr);
    if (jsonMessage) return jsonMessage;
    if (typeof value.stderr === 'string' && value.stderr.trim()) {
      return value.stderr.trim();
    }
    if (typeof value.message === 'string' && value.message.trim()) {
      return value.message;
    }
  }
  return String(error);
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

type OrcaTarget = {
  /** Paired Orca runtime id, or null for this machine. */
  environment: string | null;
  name: string;
};

function environmentArgs(environment?: string | null): string[] {
  const id = environment?.trim();
  return id && id !== 'local' ? ['--environment', id] : [];
}

const agentChatDirs = new Map<string, string>();

function orcaUserDataDir(): string {
  const explicit = process.env.ORCA_USER_DATA_PATH?.trim();
  if (explicit) return explicit;
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'orca');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim();
    return join(appData || join(homedir(), 'AppData', 'Roaming'), 'orca');
  }
  return join(homedir(), '.config', 'orca');
}

async function orcaAgentChatDir(
  id: string,
  environment?: string | null,
): Promise<string | null> {
  const key = `${id}\0${environment ?? ''}`;
  const cached = agentChatDirs.get(key);
  if (cached) return cached;
  try {
    const { stdout } = await execFileAsync(
      orcaBin(),
      ['agent', 'show', id, ...environmentArgs(environment), '--json'],
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as { result?: Record<string, unknown> };
    const places = Array.isArray(parsed.result?.places) ? parsed.result.places : [];
    const paneKey = places
      .map((place) =>
        place && typeof place === 'object'
          ? asText((place as Record<string, unknown>).paneKey)
          : '',
      )
      .find(Boolean);
    const chatId = paneKey?.split(':').pop()?.trim() ?? '';
    if (!chatId) return null;
    const dir = join(
      orcaUserDataDir(),
      'chat-scratch',
      chatId.replace(/-/g, ''),
    );
    agentChatDirs.set(key, dir);
    return dir;
  } catch {
    return null;
  }
}

const visualContentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

async function existingFile(path: string): Promise<string | null> {
  try {
    const stat = await fs.promises.stat(path);
    return stat.isFile() ? path : null;
  } catch {
    return null;
  }
}

async function findVisualInChatScratch(name: string): Promise<string | null> {
  const root = join(orcaUserDataDir(), 'chat-scratch');
  let best: { path: string; mtime: number } | null = null;
  try {
    const entries = await fs.promises.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const target = join(root, entry.name, name);
      try {
        const stat = await fs.promises.stat(target);
        if (stat.isFile() && (!best || stat.mtimeMs > best.mtime)) {
          best = { path: target, mtime: stat.mtimeMs };
        }
      } catch {
        // keep looking
      }
    }
  } catch {
    return null;
  }
  return best?.path ?? null;
}

const attachmentContentTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

export async function readOrcaAgentAttachment(
  value: string,
): Promise<{ path: string; contentType: string } | null> {
  if (!value || value.includes('\u0000') || !isAbsolute(value)) return null;
  const requestedType = attachmentContentTypes[extname(value).toLowerCase()];
  if (!requestedType) return null;
  try {
    const real = await fs.promises.realpath(value);
    const contentType = attachmentContentTypes[extname(real).toLowerCase()];
    if (!contentType) return null;
    const stat = await fs.promises.stat(real);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null;
    return { path: real, contentType };
  } catch {
    return null;
  }
}

export async function readOrcaAgentVisual(
  id: string,
  file: string,
  environment?: string | null,
): Promise<{ path: string; contentType: string } | null> {
  const name = basename(file);
  if (name !== file || !/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const contentType = visualContentTypes[extname(name).toLowerCase()];
  if (!contentType) return null;
  const dir = await orcaAgentChatDir(id, environment);
  let target = dir ? await existingFile(join(dir, name)) : null;
  target ??= await findVisualInChatScratch(name);
  if (!target) return null;
  try {
    const stat = await fs.promises.stat(target);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null;
    return { path: target, contentType };
  } catch {
    return null;
  }
}

function wildcardMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

/** Host part of every `host:path` line in Settings -> Orca. */
function orcaHostFilters(): string[] | null {
  const raw = getAppSettings().orcaProjectFilters;
  const filters: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let separator = -1;
    for (let index = 0; index < trimmed.length; index += 1) {
      if (trimmed[index] !== ':') continue;
      const rest = trimmed.slice(index + 1);
      if (rest.startsWith('/') || rest.startsWith('~') || /^[A-Za-z]:[\\/]/.test(rest)) {
        separator = index;
        break;
      }
    }
    if (separator === -1) separator = trimmed.indexOf(':');
    filters.push(
      (separator === -1 ? '*' : trimmed.slice(0, separator).trim()) || '*',
    );
  }
  return filters.length > 0 ? filters : null;
}

function isUnreachableRemoteError(error: unknown): boolean {
  const message = describeError(error).toLowerCase();
  return [
    'could not connect to the remote orca runtime',
    'econnrefused',
    'etimedout',
    'timed out',
    'enotfound',
    'ehostunreach',
    'network is unreachable',
  ].some((part) => message.includes(part));
}

function targetMatchesHostFilters(
  target: OrcaTarget,
  hostNames: Map<string, string>,
  filters: string[],
): boolean {
  const candidates = target.environment
    ? [target.name, target.environment, `runtime:${target.environment}`]
    : [target.name, hostNames.get('local') ?? 'local', 'local'];
  return filters.some((pattern) =>
    candidates.some((candidate) => wildcardMatch(pattern, candidate)),
  );
}

function hostNameFor(
  hostId: string,
  environment: OrcaTarget | null,
  hostNames: Map<string, string>,
): string {
  if (environment) return environment.name;
  return hostNames.get(hostId) || hostId || 'local';
}

/**
 * This machine plus every paired Orca runtime. `host list` also names SSH
 * targets, but those are execution hosts inside this runtime, not separate
 * environments.
 */
async function listOrcaTargets(): Promise<{
  targets: OrcaTarget[];
  hostNames: Map<string, string>;
  error?: string;
}> {
  const targets: OrcaTarget[] = [{ environment: null, name: 'local' }];
  const hostNames = new Map<string, string>();
  const errors: string[] = [];

  try {
    const result = await runOrcaJson(['host', 'list', '--json'], COMMAND_TIMEOUT_MS);
    const rows = Array.isArray(result.hosts) ? result.hosts : [];
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const host = raw as Record<string, unknown>;
      const id = asText(host.id);
      if (!id) continue;
      hostNames.set(id, asText(host.machineName) || asText(host.name) || id);
    }
  } catch (error) {
    errors.push(describeError(error));
  }

  try {
    const environments = await runOrcaJson(
      ['environment', 'list', '--json'],
      COMMAND_TIMEOUT_MS,
    );
    const rows = Array.isArray(environments.environments)
      ? environments.environments
      : [];
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const environment = raw as Record<string, unknown>;
      const id = asText(environment.id);
      if (!id) continue;
      const name = asText(environment.name) || id;
      targets.push({ environment: id, name });
      hostNames.set(`runtime:${id}`, name);
    }
  } catch (error) {
    errors.push(describeError(error));
  }

  const localName = hostNames.get('local');
  if (localName) targets[0] = { environment: null, name: localName };

  // Only query hosts that the Settings -> Orca filters can show. This keeps an
  // offline environment out of the page when the user asked for `local:*`.
  const filters = orcaHostFilters();
  const visibleTargets = filters
    ? targets.filter((target) => targetMatchesHostFilters(target, hostNames, filters))
    : targets;

  return {
    targets: visibleTargets,
    hostNames,
    ...(errors.length > 0 ? { error: errors.join(' · ') } : {}),
  };
}

function effectiveHost(
  rawHostId: string,
  target: OrcaTarget | null,
  hostNames: Map<string, string>,
): { hostId: string; hostName: string } {
  if (target?.environment) {
    return { hostId: `runtime:${target.environment}`, hostName: target.name };
  }
  const hostId = rawHostId || 'local';
  return { hostId, hostName: hostNameFor(hostId, null, hostNames) };
}

function pathBasename(value: string): string {
  const cleaned = value.replace(/\/+$/, '');
  return cleaned.slice(cleaned.lastIndexOf('/') + 1) || cleaned;
}

/**
 * Runs an Orca CLI command and returns its JSON result. Orca prints a JSON
 * envelope even when it exits non-zero, so prefer its message over stderr.
 */
async function runOrcaJson(
  args: string[],
  timeout = 30_000,
  maxBuffer = 16 * 1024 * 1024,
): Promise<Record<string, unknown>> {
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync(orcaBin(), args, { timeout, maxBuffer }));
  } catch (error) {
    const output = (error as { stdout?: unknown }).stdout;
    if (typeof output === 'string' && output.trim()) stdout = output;
    else throw new Error(describeError(error));
  }

  let parsed: {
    ok?: boolean;
    result?: Record<string, unknown>;
    error?: { message?: unknown };
  };
  try {
    parsed = JSON.parse(stdout) as typeof parsed;
  } catch {
    throw new Error('Orca returned an invalid response.');
  }

  if (parsed.ok === false) {
    throw new Error(
      typeof parsed.error?.message === 'string'
        ? parsed.error.message
        : 'Orca command failed.',
    );
  }
  return parsed.result ?? {};
}

function parsePrUrl(url: string): { repo: string; number: number } | null {
  const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(url);
  if (!match) return null;
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function extractLinkedPrs(rawItems: unknown): OrcaLinkedPr[] {
  const linkedPrs: OrcaLinkedPr[] = [];
  if (!Array.isArray(rawItems)) return linkedPrs;
  for (const linked of rawItems) {
    if (!linked || typeof linked !== 'object') continue;
    const entry = linked as Record<string, unknown>;
    if (entry.provider !== 'github' || entry.type !== 'pr') continue;
    const url = asText(entry.url);
    const parsed = parsePrUrl(url);
    if (!parsed) continue;
    linkedPrs.push({ ...parsed, url });
  }
  return linkedPrs;
}

function toWorkspace(workspace: OrcaWorkspaceSummary): OrcaWorkspace {
  return {
    id: workspace.id,
    displayName: workspace.displayName,
    branch: workspace.branch,
    path: workspace.path,
    workspaceStatus: workspace.workspaceStatus,
    linkedPrs: workspace.linkedPrs,
    repoId: workspace.repoId,
    projectId: workspace.projectId,
    hostId: workspace.hostId,
    hostName: workspace.hostName,
    environment: workspace.environment,
  };
}

function toAgent(
  raw: unknown,
  target: OrcaTarget | null,
  hostNames: Map<string, string>,
): OrcaAgent | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = asText(item.orcaSessionId) || asText(item.id);
  if (!id) return null;
  const updated = Number(item.updatedAt);
  const lastMessage = asText(item.lastAssistantMessage).trim();
  const worktreeId = asText(item.worktreeId);
  const host = effectiveHost(asText(item.hostId), target, hostNames);
  return {
    id,
    agent: asText(item.agent) || 'agent',
    kind: asText(item.kind) || 'chat',
    state: asText(item.state) || 'unknown',
    workspace: asText(item.workspace),
    repo: asText(item.repo),
    title: asText(item.title),
    lastMessage: lastMessage ? lastMessage.slice(0, 2_000) : null,
    model: asText(item.model) || null,
    updatedAt: Number.isFinite(updated) ? new Date(updated).toISOString() : null,
    worktreeId,
    worktreePath: worktreeId.split('::')[1] ?? '',
    hostId: host.hostId,
    hostName: host.hostName,
    environment: target?.environment ?? null,
  };
}

/**
 * Lists Orca agents (chat and terminal) known to this host. Orca is optional:
 * callers get an error string and no rows when the CLI is unavailable.
 */
export async function listOrcaAgents(): Promise<{
  agents: OrcaAgent[];
  error?: string;
}> {
  const { targets, hostNames, error: targetError } = await listOrcaTargets();
  const errors: string[] = targetError ? [targetError] : [];
  const agents: OrcaAgent[] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await runOrcaJson(
          ['agent', 'list', ...environmentArgs(target.environment), '--json'],
          COMMAND_TIMEOUT_MS,
          16 * 1024 * 1024,
        );
        const rows = Array.isArray(result.agents) ? result.agents : [];
        const mapped = rows
          .map((raw) =>
            toAgent(raw, target.environment ? target : null, hostNames),
          )
          .filter((agent): agent is OrcaAgent => agent !== null);
        if (!target.environment) {
          await Promise.all(
            mapped.map(async (agent) => {
              agent.model = await readOrcaAgentModel(agent.id, null);
            }),
          );
        }
        agents.push(...mapped);
      } catch (error) {
        if (!target.environment || !isUnreachableRemoteError(error)) {
          errors.push(`${target.name}: ${describeError(error)}`);
        }
      }
    }),
  );

  agents.sort((a, b) => {
    const aWorking = a.state === 'working' ? 1 : 0;
    const bWorking = b.state === 'working' ? 1 : 0;
    if (aWorking !== bWorking) return bWorking - aWorking;
    return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  });

  return {
    agents,
    ...(errors.length > 0 ? { error: [...new Set(errors)].join(' · ') } : {}),
  };
}

function isInterruptedMessageText(text: string): boolean {
  return /^\[request interrupted\b/i.test(text.trim());
}

function toAgentEntry(raw: unknown): OrcaAgentEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const kind = asText(item.kind);
  if (kind === 'message') {
    const role = asText(item.role) || null;
    const text = asText(item.text);
    if (role === 'user' && isInterruptedMessageText(text)) {
      return {
        kind: 'interrupted',
        role: null,
        text: '',
        name: '',
        state: 'partial',
      };
    }
    return {
      kind: 'message',
      role,
      text,
      name: '',
      state: '',
    };
  }
  if (kind === 'tool') {
    return {
      kind: 'tool',
      role: null,
      text: '',
      name: asText(item.name),
      state: asText(item.state),
    };
  }
  return {
    kind: 'other',
    role: null,
    text: asText(item.text),
    name: asText(item.name),
    state: asText(item.state),
  };
}

function isInterruptedTurnBody(body: Record<string, unknown>): boolean {
  if (asText(body.kind) !== 'turn') return false;
  const state = asText(body.state).toLowerCase();
  const outcome =
    typeof body.outcome === 'string'
      ? body.outcome.toLowerCase()
      : body.outcome && typeof body.outcome === 'object'
        ? asText((body.outcome as Record<string, unknown>).kind).toLowerCase()
        : '';
  return (
    state === 'interrupted' ||
    state === 'cancelled' ||
    state === 'canceled' ||
    outcome === 'cancellation' ||
    outcome === 'cancelled' ||
    outcome === 'canceled' ||
    outcome === 'interrupted'
  );
}

function mapRuntimeHistoryEntries(items: unknown[]): OrcaAgentEntry[] {
  const interruptedTurnIds = new Set<string>();
  const interruptedUserIds = new Set<string>();
  const lastIndexByTurnId = new Map<string, number>();

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const itemId = asText(item.itemId);
    const body =
      item.body && typeof item.body === 'object'
        ? (item.body as Record<string, unknown>)
        : null;
    if (!body) continue;
    const turnScope =
      item.turnScope && typeof item.turnScope === 'object'
        ? (item.turnScope as Record<string, unknown>)
        : null;
    const scopedTurnId = asText(turnScope?.turnItemId);
    if (scopedTurnId) {
      lastIndexByTurnId.set(scopedTurnId, i);
    }
    if (isInterruptedTurnBody(body) && itemId) {
      interruptedTurnIds.add(itemId);
      const userItemId = asText(body.userItemId);
      if (userItemId) interruptedUserIds.add(userItemId);
      if (!lastIndexByTurnId.has(itemId)) {
        lastIndexByTurnId.set(itemId, i);
      }
    }
  }

  const interruptedEndIndices = new Map<number, string[]>();
  for (const turnId of interruptedTurnIds) {
    const endIndex = lastIndexByTurnId.get(turnId);
    if (endIndex === undefined) continue;
    const list = interruptedEndIndices.get(endIndex) ?? [];
    list.push(turnId);
    interruptedEndIndices.set(endIndex, list);
  }

  const entries: OrcaAgentEntry[] = [];
  const turnHasOutput = new Set<string>();

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    const item =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    const itemId = item ? asText(item.itemId) : '';
    const turnScope =
      item?.turnScope && typeof item.turnScope === 'object'
        ? (item.turnScope as Record<string, unknown>)
        : null;
    const scopedTurnId = asText(turnScope?.turnItemId);

    const entry = toRuntimeAgentEntry(raw);
    if (entry) {
      if (
        entry.kind === 'message' &&
        entry.role === 'user' &&
        isInterruptedMessageText(entry.text)
      ) {
        if (entries[entries.length - 1]?.kind !== 'interrupted') {
          entries.push({
            kind: 'interrupted',
            role: null,
            text: '',
            name: '',
            state: 'partial',
          });
        }
      } else {
        if (
          entry.kind === 'message' &&
          entry.role === 'user' &&
          itemId &&
          interruptedUserIds.has(itemId)
        ) {
          entry.interrupted = true;
        }
        if (
          scopedTurnId &&
          interruptedTurnIds.has(scopedTurnId) &&
          (entry.kind === 'message' || entry.kind === 'tool')
        ) {
          turnHasOutput.add(scopedTurnId);
        }
        entries.push(entry);
      }
    }

    const endedTurns = interruptedEndIndices.get(i);
    if (endedTurns) {
      for (const turnId of endedTurns) {
        if (entries[entries.length - 1]?.kind === 'interrupted') continue;
        entries.push({
          kind: 'interrupted',
          role: null,
          text: '',
          name: '',
          state: turnHasOutput.has(turnId) ? 'partial' : 'cancelled',
        });
      }
    }
  }

  return entries;
}

function promptItemMeta(item: Record<string, unknown>): {
  itemId?: string;
  revision?: number;
} {
  const itemId = asText(item.itemId).trim();
  const revision = Number(item.revision);
  return {
    ...(itemId ? { itemId } : {}),
    ...(Number.isInteger(revision) && revision > 0 ? { revision } : {}),
  };
}

function parsePromptOptions(value: unknown): OrcaAgentPromptOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const option = raw as Record<string, unknown>;
    const id = asText(option.id).trim();
    const label = asText(option.label).trim();
    if (!id || !label) return [];
    const description = asText(option.description).trim();
    const intent = asText(option.intent).trim();
    return [
      {
        id,
        label,
        ...(description ? { description } : {}),
        ...(intent ? { intent } : {}),
      },
    ];
  });
}

function parseQuestionPrompts(
  body: Record<string, unknown>,
): OrcaAgentQuestionPrompt[] {
  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  const items = rawQuestions.length > 0 ? rawQuestions : [body];
  return items.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object') return [];
    const question = raw as Record<string, unknown>;
    const text =
      asText(question.question).trim() || asText(question.header).trim();
    if (!text) return [];
    const id = asText(question.id).trim() || `q${index + 1}`;
    const header = asText(question.header).trim() || text;
    const freeTextQuestionId = asText(question.freeTextQuestionId).trim();
    return [
      {
        id,
        question: text,
        header,
        multiSelect: question.multiSelect === true,
        options: parsePromptOptions(question.options),
        ...(freeTextQuestionId ? { freeTextQuestionId } : {}),
        ...(question.skippable === true ? { skippable: true } : {}),
      },
    ];
  });
}

function parsePromptResolution(value: unknown): OrcaAgentPromptResolution {
  const raw =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const answers = Array.isArray(raw.answers)
    ? raw.answers.flatMap((item) => {
        if (!item || typeof item !== 'object') return [];
        const answer = item as Record<string, unknown>;
        const questionId = asText(answer.questionId).trim();
        if (!questionId) return [];
        const optionIds = Array.isArray(answer.optionIds)
          ? answer.optionIds
              .map((id) => asText(id).trim())
              .filter((id): id is string => Boolean(id))
          : [];
        const other = asText(answer.other).trim();
        return [
          {
            questionId,
            optionIds,
            ...(other ? { other } : {}),
          },
        ];
      })
    : [];
  const selectedOptionId = asText(raw.selectedOptionId).trim();
  const resolvedAt = Number(raw.resolvedAt);
  return {
    state: asText(raw.state).trim() || 'pending',
    selectedOptionId: selectedOptionId || null,
    resolvedAt: Number.isFinite(resolvedAt) ? resolvedAt : null,
    answers,
  };
}

function toRuntimeAgentEntry(raw: unknown): OrcaAgentEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const body =
    item.body && typeof item.body === 'object'
      ? (item.body as Record<string, unknown>)
      : null;
  if (!body) return null;
  const kind = asText(body.kind);
  if (kind === 'message') {
    const role = asText(body.role);
    if (role !== 'user' && role !== 'assistant') return null;
    const blocks = Array.isArray(body.blocks) ? body.blocks : [];
    const text = blocks
      .map((block) =>
        block && typeof block === 'object'
          ? asText((block as Record<string, unknown>).text)
          : '',
      )
      .filter(Boolean)
      .join('\n')
      .trim();
    const images = blocks.flatMap((block) => {
      if (!block || typeof block !== 'object') return [];
      const value = block as Record<string, unknown>;
      if (asText(value.type) !== 'image-ref') return [];
      const path = asText(value.path).trim();
      return path ? [path] : [];
    });
    if (!text && images.length === 0) return null;
    return {
      kind: 'message',
      role,
      text,
      name: '',
      state: '',
      ...(images.length > 0 ? { images } : {}),
    };
  }
  if (kind === 'tool-call' || kind === 'tool') {
    return {
      kind: 'tool',
      role: null,
      text: '',
      name: asText(body.name),
      state: asText(body.state),
    };
  }
  if (kind === 'question') {
    const questions = parseQuestionPrompts(body);
    if (questions.length === 0) return null;
    const text =
      asText(body.question).trim() || questions[0]?.question || 'Question';
    return {
      kind: 'question',
      role: null,
      text,
      name: '',
      state: '',
      ...promptItemMeta(item),
      question: {
        question: text,
        options: parsePromptOptions(body.options),
        questions,
        resolution: parsePromptResolution(body.resolution),
      },
    };
  }
  if (kind === 'approval') {
    const title = asText(body.title).trim() || 'Approval requested';
    const options = parsePromptOptions(body.options);
    if (options.length === 0) return null;
    const displayName = asText(body.displayName).trim();
    const toolName = asText(body.toolName).trim();
    const description = asText(body.description).trim();
    const detail = asText(body.detail).trim();
    return {
      kind: 'approval',
      role: null,
      text: title,
      name: toolName,
      state: '',
      ...promptItemMeta(item),
      approval: {
        title,
        options,
        ...(displayName ? { displayName } : {}),
        ...(toolName ? { toolName } : {}),
        ...(description ? { description } : {}),
        ...(detail ? { detail } : {}),
        resolution: parsePromptResolution(body.resolution),
      },
    };
  }
  return null;
}

function diffPatchCounts(value: unknown): {
  added: number;
  removed: number;
  truncated: boolean;
} {
  const patch =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : null;
  const head = asText(patch?.head);
  let added = 0;
  let removed = 0;
  for (const line of head.split(/\r?\n/)) {
    if (
      !line ||
      line.startsWith('+++') ||
      line.startsWith('---') ||
      line.startsWith('\\')
    ) {
      continue;
    }
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed, truncated: patch?.truncated === true };
}

function collectRuntimeDiffStats(
  items: unknown[],
): OrcaAgentDiffStats | null {
  const byPath = new Map<string, OrcaAgentDiffFile>();
  let truncated = false;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item || typeof item !== 'object') continue;
    const body = (item as Record<string, unknown>).body;
    if (!body || typeof body !== 'object') continue;
    const record = body as Record<string, unknown>;
    const kind = asText(record.kind);
    if (kind === 'message' && asText(record.role) === 'user') break;
    if (kind !== 'diff') continue;
    const path = asText(record.path).trim();
    if (!path) continue;
    const counts = diffPatchCounts(record.patch);
    const current = byPath.get(path) ?? {
      path,
      added: 0,
      removed: 0,
      edits: 0,
    };
    current.added += counts.added;
    current.removed += counts.removed;
    current.edits += 1;
    byPath.set(path, current);
    if (counts.truncated) truncated = true;
  }
  if (byPath.size === 0) return null;
  const files = [...byPath.values()].sort(
    (left, right) =>
      right.added +
        right.removed -
        (left.added + left.removed) ||
      left.path.localeCompare(right.path),
  );
  return {
    files,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
    truncated,
  };
}

function collectRuntimeRunningCommands(
  items: unknown[],
): OrcaAgentRunningCommand[] {
  const commands = new Map<string, OrcaAgentRunningCommand>();
  const add = (
    id: string,
    label: string,
    source: OrcaAgentRunningCommand['source'],
    state: string,
  ) => {
    const key = id || `${source}:${label}`;
    const current = commands.get(key);
    if (current && source !== 'background') return;
    commands.set(key, {
      id: key,
      label: label.length > 240 ? `${label.slice(0, 239)}…` : label,
      source,
      state,
    });
  };

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const body =
      record.body && typeof record.body === 'object'
        ? (record.body as Record<string, unknown>)
        : null;
    if (!body) continue;
    const kind = asText(body.kind);
    if (kind === 'tool-call') {
      const name = asText(body.name);
      const state = asText(body.state);
      if (!isCommandToolName(name) || !isRunningCommandState(state)) continue;
      const input =
        body.input && typeof body.input === 'object'
          ? (body.input as Record<string, unknown>)
          : null;
      const command = asText(input?.command).trim();
      const label = command.replace(/\s+/g, ' ') || name;
      add(
        asText(body.callId) || asText(record.itemId),
        label,
        'tool',
        state,
      );
      continue;
    }
    if (kind !== 'message') continue;
    const blocks = Array.isArray(body.blocks) ? body.blocks : [];
    for (const rawBlock of blocks) {
      if (!rawBlock || typeof rawBlock !== 'object') continue;
      const block = rawBlock as Record<string, unknown>;
      if (asText(block.type) !== 'background-task') continue;
      if (asText(block.kind) !== 'command') continue;
      const state = asText(block.state);
      if (isFinishedTaskState(state) || Number(block.settledAt) > 0) continue;
      const label = asText(block.label).trim();
      add(
        asText(block.taskId) || asText(block.parentToolUseId),
        label.replace(/\s+/g, ' ') || asText(block.kind),
        'background',
        state,
      );
    }
  }
  return [...commands.values()];
}

const COMMAND_TOOL_NAMES = new Set([
  'shell',
  'bash',
  'zsh',
  'sh',
  'terminal',
  'exec',
  'execute',
  'command',
  'run',
  'run_command',
  'exec_command',
]);

function isCommandToolName(name: string): boolean {
  const value = name.trim().toLowerCase();
  return (
    COMMAND_TOOL_NAMES.has(value) ||
    value.includes('shell') ||
    value.includes('command') ||
    value.includes('terminal')
  );
}

function isRunningCommandState(state: string): boolean {
  return ['running', 'pending', 'in_progress', 'working', 'queued'].includes(
    state.trim().toLowerCase(),
  );
}

function isFinishedTaskState(state: string): boolean {
  return [
    'done',
    'completed',
    'success',
    'succeeded',
    'error',
    'failed',
    'cancelled',
    'canceled',
    'blocked',
    'stopped',
    'settled',
  ].includes(state.trim().toLowerCase());
}

export async function readOrcaAgent(
  id: string,
  limit = 100,
  environment?: string | null,
): Promise<{ conversation: OrcaAgentConversation; error?: string }> {
  const safeLimit = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 100;
  const runtime = await readOrcaRuntimeStatus(id, environment);
  const fullHistory = await readOrcaAgentHistory(id, environment);
  if (fullHistory) {
    const entries = mapRuntimeHistoryEntries(fullHistory.items);
    return {
      conversation: {
        id,
        state: null,
        limited: !fullHistory.complete,
        entries,
        diffStats: collectRuntimeDiffStats(fullHistory.items),
        runningCommands: collectRuntimeRunningCommands(fullHistory.items),
        runtime,
      },
    };
  }
  try {
    const { stdout } = await execFileAsync(
      orcaBin(),
      [
        'agent',
        'read',
        id,
        '--limit',
        String(safeLimit),
        ...environmentArgs(environment),
        '--json',
      ],
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      result?: Record<string, unknown>;
    };
    const result = parsed.result ?? {};
    const entries = Array.isArray(result.entries)
      ? result.entries
          .map(toAgentEntry)
          .filter((entry): entry is OrcaAgentEntry => entry !== null)
      : [];
    return {
      conversation: {
        id: asText(result.orcaSessionId) || id,
        state: asText(result.state) || null,
        limited: result.limited === true,
        entries,
        diffStats: null,
        runningCommands: [],
        runtime,
      },
    };
  } catch (error) {
    return {
      conversation: {
        id,
        state: null,
        limited: false,
        entries: [],
        diffStats: null,
        runningCommands: [],
        runtime,
      },
      error: describeError(error),
    };
  }
}

export async function sendOrcaAgent(
  id: string,
  text: string,
  environment?: string | null,
): Promise<{
  sent: boolean;
  requestId: string | null;
  delivery: string | null;
  error?: string;
}> {
  try {
    const { stdout } = await execFileAsync(
      orcaBin(),
      ['agent', 'send', id, text, ...environmentArgs(environment), '--json'],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      ok?: boolean;
      result?: Record<string, unknown>;
    };
    const receipt =
      parsed.result?.receipt && typeof parsed.result.receipt === 'object'
        ? (parsed.result.receipt as Record<string, unknown>)
        : {};
    return {
      sent: parsed.ok !== false,
      requestId:
        asText(parsed.result?.requestId) || asText(receipt.requestId) || null,
      delivery: asText(receipt.delivery) || null,
    };
  } catch (error) {
    return {
      sent: false,
      requestId: null,
      delivery: null,
      error: describeError(error),
    };
  }
}

type CollectedWorktrees = {
  workspaces: OrcaWorkspaceSummary[];
  targets: OrcaTarget[];
  hostNames: Map<string, string>;
  errors: string[];
};

async function collectOrcaWorktrees(): Promise<CollectedWorktrees> {
  const { targets, hostNames, error: targetError } = await listOrcaTargets();
  const errors: string[] = targetError ? [targetError] : [];
  const workspaces: OrcaWorkspaceSummary[] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await runOrcaJson(
          ['worktree', 'list', ...environmentArgs(target.environment), '--json'],
          COMMAND_TIMEOUT_MS,
          32 * 1024 * 1024,
        );
        const rows = Array.isArray(result.worktrees) ? result.worktrees : [];
        for (const raw of rows) {
          const workspace = toWorkspaceSummary(
            raw,
            target.environment ? target : null,
            hostNames,
          );
          if (workspace) workspaces.push(workspace);
        }
      } catch (error) {
        if (!target.environment || !isUnreachableRemoteError(error)) {
          errors.push(`${target.name}: ${describeError(error)}`);
        }
      }
    }),
  );

  return { workspaces, targets, hostNames, errors };
}

/**
 * Lists the Orca-managed workspaces/worktrees across this machine and every
 * paired Orca runtime. Orca is optional: callers get an error string and no
 * rows when the CLI is unavailable.
 */
export async function listOrcaWorkspaces(): Promise<{
  workspaces: OrcaWorkspace[];
  error?: string;
}> {
  const { workspaces, errors } = await collectOrcaWorktrees();
  return {
    workspaces: workspaces.map(toWorkspace).filter(
      (workspace): workspace is OrcaWorkspace => workspace !== null,
    ),
    ...(errors.length > 0 ? { error: errors.join(' · ') } : {}),
  };
}

function toProjectSetup(
  raw: unknown,
  target: OrcaTarget | null,
  hostNames: Map<string, string>,
): Omit<OrcaProject, 'workspaces'> | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const repoId = asText(item.repoId);
  const projectId = asText(item.projectId);
  const path = asText(item.path);
  if (!repoId || !projectId || !path) return null;
  const host = effectiveHost(asText(item.hostId), target, hostNames);
  const setupId = asText(item.id) || repoId;
  return {
    id: `${target?.environment ?? 'local'}:${setupId}`,
    projectId,
    repoId,
    displayName: asText(item.displayName) || asText(item.projectId) || repoId,
    path,
    kind: asText(item.kind) || 'git',
    hostId: host.hostId,
    hostName: host.hostName,
    environment: target?.environment ?? null,
    setupState: asText(item.setupState) || 'ready',
  };
}

function toWorkspaceSummary(
  raw: unknown,
  target: OrcaTarget | null,
  hostNames: Map<string, string>,
): OrcaWorkspaceSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = asText(item.id);
  const path = asText(item.path);
  if (!id || !path) return null;
  const lastActivity = Number(item.lastActivityAt);
  const host = effectiveHost(asText(item.hostId), target, hostNames);
  return {
    id,
    displayName: asText(item.displayName) || asText(item.branch) || 'workspace',
    branch: asText(item.branch).replace(/^refs\/heads\//, ''),
    path,
    isMainWorktree: item.isMainWorktree === true,
    workspaceStatus: asText(item.workspaceStatus),
    lastActivityAt:
      Number.isFinite(lastActivity) && lastActivity > 0
        ? new Date(lastActivity).toISOString()
        : null,
    isPinned: item.isPinned === true,
    linkedPrs: extractLinkedPrs(item.linkedItems),
    repoId: asText(item.repoId),
    projectId: asText(item.projectId),
    hostId: host.hostId,
    hostName: host.hostName,
    environment: target?.environment ?? null,
  };
}

function workspaceKey(workspace: OrcaWorkspaceSummary): string {
  return `${workspace.environment ?? 'local'}:${workspace.hostId}:${workspace.id}`;
}

function sortWorkspaces(
  workspaces: OrcaWorkspaceSummary[],
): OrcaWorkspaceSummary[] {
  return [...workspaces].sort(
    (a, b) =>
      Number(b.isMainWorktree) - Number(a.isMainWorktree) ||
      a.displayName.localeCompare(b.displayName),
  );
}

/**
 * Lists Orca projects with their workspaces across this machine and every
 * paired Orca runtime. Project setups and worktrees are read independently so
 * a failure in one still returns the rows that are available.
 */
export async function listOrcaProjects(): Promise<{
  projects: OrcaProject[];
  error?: string;
}> {
  const { workspaces, targets, hostNames, errors } = await collectOrcaWorktrees();
  const setups: Omit<OrcaProject, 'workspaces'>[] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await runOrcaJson(
          ['project', 'setups', ...environmentArgs(target.environment), '--json'],
          COMMAND_TIMEOUT_MS,
        );
        const rows = Array.isArray(result.setups) ? result.setups : [];
        for (const raw of rows) {
          const setup = toProjectSetup(raw, target.environment ? target : null, hostNames);
          if (setup) setups.push(setup);
        }
      } catch (error) {
        if (!target.environment || !isUnreachableRemoteError(error)) {
          errors.push(`${target.name}: ${describeError(error)}`);
        }
      }
    }),
  );

  const used = new Set<string>();
  const projects: OrcaProject[] = setups.map((setup) => {
    const matching = workspaces.filter((workspace) => {
      if (used.has(workspaceKey(workspace))) return false;
      if (workspace.hostId !== setup.hostId) return false;
      return (
        workspace.repoId === setup.repoId ||
        workspace.projectId === setup.projectId
      );
    });
    for (const workspace of matching) used.add(workspaceKey(workspace));
    return { ...setup, workspaces: sortWorkspaces(matching) };
  });

  // A worktree on an SSH target or a runtime without a listed project setup
  // still needs a place in the explorer. Group those under a synthetic project
  // so they can be selected, filtered by host:path, and used with the CLI.
  const synthetic = new Map<string, OrcaProject>();
  for (const workspace of workspaces) {
    if (used.has(workspaceKey(workspace))) continue;
    const projectKey = `${workspace.hostId}:${
      workspace.projectId || workspace.repoId || workspace.path
    }`;
    let project = synthetic.get(projectKey);
    if (!project) {
      const path =
        workspaces.find(
          (candidate) =>
            candidate.hostId === workspace.hostId &&
            (candidate.projectId || candidate.repoId) ===
              (workspace.projectId || workspace.repoId) &&
            candidate.isMainWorktree,
        )?.path ?? workspace.path;
      project = {
        id: `${workspace.environment ?? 'local'}:${projectKey}`,
        projectId: workspace.projectId || workspace.repoId || projectKey,
        repoId: workspace.repoId || workspace.projectId,
        displayName:
          pathBasename(workspace.projectId || workspace.repoId || path) ||
          workspace.hostName,
        path,
        kind: 'git',
        hostId: workspace.hostId,
        hostName: workspace.hostName,
        environment: workspace.environment,
        setupState: 'ready',
        workspaces: [],
      };
      synthetic.set(projectKey, project);
      projects.push(project);
    }
    project.workspaces.push(workspace);
  }

  for (const project of projects) {
    project.workspaces = sortWorkspaces(project.workspaces);
  }

  projects.sort(
    (a, b) =>
      a.hostName.localeCompare(b.hostName) ||
      a.displayName.localeCompare(b.displayName),
  );

  return {
    projects,
    ...(errors.length > 0 ? { error: [...new Set(errors)].join(' · ') } : {}),
  };
}

/** Lists branch refs for a project, local branches first. */
export async function listOrcaRefs(
  repoId: string,
  query = '',
  environment?: string | null,
): Promise<{ refs: string[]; truncated: boolean; error?: string }> {
  const id = repoId.trim();
  if (!id) return { refs: [], truncated: false, error: 'Project is required.' };
  try {
    const result = await runOrcaJson([
      'repo',
      'search-refs',
      '--repo',
      `id:${id}`,
      '--query',
      query.trim() || ' ',
      '--limit',
      '200',
      ...environmentArgs(environment),
      '--json',
    ]);
    const details = Array.isArray(result.refDetails) ? result.refDetails : [];
    const localNames = new Set<string>();
    for (const raw of details) {
      if (!raw || typeof raw !== 'object') continue;
      const detail = raw as Record<string, unknown>;
      const refName = asText(detail.refName);
      const localName = asText(detail.localBranchName);
      if (refName.startsWith('refs/heads/')) {
        localNames.add(localName || refName.slice('refs/heads/'.length));
      }
    }
    const refs: string[] = [];
    const add = (name: string) => {
      if (name && !refs.includes(name)) refs.push(name);
    };
    for (const raw of details) {
      if (!raw || typeof raw !== 'object') continue;
      const detail = raw as Record<string, unknown>;
      const refName = asText(detail.refName);
      const localName = asText(detail.localBranchName);
      if (refName.startsWith('refs/heads/')) {
        add(localName || refName.slice('refs/heads/'.length));
      } else if (refName.startsWith('refs/remotes/')) {
        if (!localNames.has(localName)) {
          add(refName.slice('refs/remotes/'.length));
        }
      } else if (refName.startsWith('refs/tags/')) {
        add(refName.slice('refs/tags/'.length));
      }
    }
    return { refs, truncated: result.truncated === true };
  } catch (err) {
    return { refs: [], truncated: false, error: describeError(err) };
  }
}

/**
 * Creates a project either from an existing folder or as a new Git repository
 * inside the chosen parent, mirroring Orca's own "new project" defaults.
 */
export async function createOrcaProject(
  input: OrcaCreateProjectInput,
): Promise<{ ok: true; path: string }> {
  if (input.mode === 'existing') {
    const target = input.path.trim();
    if (!target || !isAbsolute(target)) {
      throw new Error('Folder path must be an absolute path.');
    }
    let kind: 'git' | 'folder' = 'folder';
    try {
      await execFileAsync('git', ['-C', target, 'rev-parse', '--is-inside-work-tree'], {
        timeout: 5_000,
      });
      kind = 'git';
    } catch {
      // Not a Git checkout: register it as a folder project.
    }
    const result = await runOrcaJson([
      'repo',
      'add',
      '--path',
      target,
      '--kind',
      kind,
      '--json',
    ]);
    const repo = result.repo as Record<string, unknown> | undefined;
    return { ok: true, path: asText(repo?.path) || target };
  }

  const name = input.name.trim();
  const parentPath = input.parentPath.trim();
  if (!name) throw new Error('Project name is required.');
  if (/[\\/]/.test(name) || name === '.' || name === '..') {
    throw new Error('Project name cannot contain slashes.');
  }
  if (!parentPath || !isAbsolute(parentPath)) {
    throw new Error('Parent folder must be an absolute path.');
  }

  const target = join(parentPath, name);
  let createdTarget = false;
  try {
    const entries = await fs.promises.readdir(target);
    if (entries.length > 0) {
      throw new Error(`"${name}" already exists at this location and is not empty.`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await fs.promises.mkdir(target, { recursive: false });
    createdTarget = true;
  }

  try {
    await execFileAsync('git', ['-C', target, 'init'], { timeout: 15_000 });
    await execFileAsync(
      'git',
      ['-C', target, 'commit', '--allow-empty', '-m', 'Initial commit'],
      { timeout: 15_000 },
    );
  } catch (error) {
    if (createdTarget) {
      await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
    } else {
      await fs.promises
        .rm(join(target, '.git'), { recursive: true, force: true })
        .catch(() => {});
    }
    throw new Error(`Could not initialize the Git project. ${describeError(error)}`);
  }

  const result = await runOrcaJson([
    'repo',
    'add',
    '--path',
    target,
    '--kind',
    'git',
    '--json',
  ]);
  const repo = result.repo as Record<string, unknown> | undefined;
  return { ok: true, path: asText(repo?.path) || target };
}

/** Creates a new Orca workspace from a project, optionally from a base ref. */
export async function createOrcaWorkspace(
  input: OrcaCreateWorkspaceInput,
): Promise<{ ok: true; id: string | null }> {
  const repoId = input.repoId.trim();
  const name = input.name.trim();
  if (!repoId) throw new Error('Project is required.');
  if (!name) throw new Error('Workspace name is required.');
  if (/[\\/]/.test(name)) throw new Error('Workspace name cannot contain slashes.');

  const args = [
    'worktree',
    'create',
    '--repo',
    `id:${repoId}`,
    '--name',
    name,
    '--no-parent',
  ];
  const baseBranch = input.baseBranch?.trim();
  if (baseBranch) args.push('--base-branch', baseBranch);
  args.push(...environmentArgs(input.environment), '--json');

  const result = await runOrcaJson(args, 120_000, 32 * 1024 * 1024);
  const worktree = result.worktree as Record<string, unknown> | undefined;
  return { ok: true, id: asText(worktree?.id) || null };
}

/** Removes an Orca workspace. The main checkout is refused by Orca itself. */
export async function deleteOrcaWorkspace(
  id: string,
  environment?: string | null,
): Promise<{ ok: true }> {
  const workspaceId = id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');
  await runOrcaJson(
    [
      'worktree',
      'rm',
      '--worktree',
      `id:${workspaceId}`,
      '--force',
      ...environmentArgs(environment),
      '--json',
    ],
    120_000,
  );
  return { ok: true };
}

/** Lists installed agent CLIs available for launching inside Orca workspaces. */
export async function listInstalledOrcaAgents(): Promise<{
  agents: OrcaInstalledAgent[];
  error?: string;
}> {
  const { targets, error: targetError } = await listOrcaTargets();
  const errors: string[] = targetError ? [targetError] : [];
  const agents: OrcaInstalledAgent[] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        const result = await runOrcaJson(
          ['agent', 'installed', ...environmentArgs(target.environment), '--json'],
          COMMAND_TIMEOUT_MS,
        );
        const rows = Array.isArray(result.agents) ? result.agents : [];
        for (const raw of rows) {
          if (!raw || typeof raw !== 'object') continue;
          const item = raw as Record<string, unknown>;
          const id = asText(item.id);
          if (!id) continue;
          agents.push({
            id,
            name: asText(item.name) || id,
            isDefault: item.default === true,
            environment: target.environment,
          });
        }
      } catch (error) {
        if (!target.environment || !isUnreachableRemoteError(error)) {
          errors.push(`${target.name}: ${describeError(error)}`);
        }
      }
    }),
  );

  return { agents, ...(errors.length > 0 ? { error: errors.join(' · ') } : {}) };
}

/** Lists the model IDs an agent can use at launch for a workspace. */
export async function listOrcaAgentModels(
  agent: string,
  worktreeId?: string | null,
  environment?: string | null,
): Promise<{ models: OrcaAgentModel[]; error?: string }> {
  const id = agent.trim();
  if (!id) return { models: [], error: 'Agent is required.' };
  const args = ['agent', 'models', '--agent', id];
  const worktree = worktreeId?.trim();
  if (worktree) args.push('--worktree', `id:${worktree}`);
  args.push(...environmentArgs(environment), '--json');
  try {
    const result = await runOrcaJson(args, 30_000, 16 * 1024 * 1024);
    const rows = Array.isArray(result.models) ? result.models : [];
    const models: OrcaAgentModel[] = [];
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const modelId = asText(item.id);
      if (!modelId) continue;
      models.push({
        id: modelId,
        label: asText(item.label) || modelId,
        isDefault: item.isDefault === true,
        ...(asText(item.description)
          ? { description: asText(item.description) }
          : {}),
      });
    }
    return { models };
  } catch (error) {
    return { models: [], error: describeError(error) };
  }
}

/** Launches a new agent session inside an existing Orca workspace. */
export async function launchOrcaAgent(
  input: OrcaLaunchAgentInput,
): Promise<{ ok: true; sessionId: string | null; kind: string | null }> {
  const worktreeId = input.worktreeId.trim();
  const agent = input.agent.trim();
  if (!worktreeId) throw new Error('Workspace is required.');
  if (!agent) throw new Error('Agent is required.');

  const args = [
    'agent',
    'launch',
    '--agent',
    agent,
    '--worktree',
    `id:${worktreeId}`,
    '--surface',
    input.surface === 'terminal' ? 'terminal' : 'chat',
  ];
  const model = input.model?.trim();
  if (model) {
    args.push('--model', model);
  }
  const prompt = input.prompt?.trim();
  if (prompt) {
    args.push('--prompt', prompt);
  }
  args.push(...environmentArgs(input.environment), '--json');

  const result = await runOrcaJson(args, 60_000, 16 * 1024 * 1024);
  const outcome =
    result.outcome && typeof result.outcome === 'object'
      ? (result.outcome as Record<string, unknown>)
      : null;
  const sessionId =
    asText(result.orcaSessionId) ||
    asText(outcome?.orcaSessionId) ||
    asText(outcome?.sessionId) ||
    null;
  const kind = asText(outcome?.kind) || null;
  return { ok: true, sessionId, kind };
}

/** Updates the Orca workspace status. */
export async function updateOrcaWorkspace(
  input: OrcaUpdateWorkspaceInput,
): Promise<{ ok: true }> {
  const workspaceId = input.id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');
  const workspaceStatus = input.workspaceStatus?.trim();
  if (!workspaceStatus) throw new Error('Workspace status is required.');

  await runOrcaJson(
    [
      'worktree',
      'set',
      '--worktree',
      `id:${workspaceId}`,
      '--workspace-status',
      workspaceStatus,
      ...environmentArgs(input.environment),
      '--json',
    ],
    30_000,
  );
  return { ok: true };
}

/** Focuses/activates a worktree in the Orca desktop host. */
export async function activateOrcaWorkspace(
  id: string,
  environment?: string | null,
): Promise<{ ok: true }> {
  const workspaceId = id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');
  await runOrcaJson(
    [
      'worktree',
      'activate',
      '--worktree',
      `id:${workspaceId}`,
      ...environmentArgs(environment),
      '--json',
    ],
    30_000,
  );
  return { ok: true };
}

/**
 * Matches a Jira key against the fields Orca keeps for a workspace: name,
 * branch and path.
 */
export function workspacesForTicket(
  workspaces: OrcaWorkspace[],
  ticketKey: string,
): OrcaWorkspace[] {
  const needle = ticketKey.trim().toLowerCase();
  if (!needle) return [];
  return workspaces.filter((workspace) =>
    [workspace.displayName, workspace.branch, workspace.path]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(needle)),
  );
}
