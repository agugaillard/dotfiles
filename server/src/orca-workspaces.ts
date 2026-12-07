import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 10_000;

export type OrcaLinkedPr = {
  repo: string;
  number: number;
  url: string;
};

export type OrcaWorkspace = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  workspaceStatus: string;
  comment: string;
  linkedPrs: OrcaLinkedPr[];
};

export type OrcaWorkspaceSummary = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  isMainWorktree: boolean;
  workspaceStatus: string;
  comment: string;
  lastActivityAt: string | null;
  isPinned: boolean;
  linkedPrs: OrcaLinkedPr[];
};

export type OrcaInstalledAgent = {
  id: string;
  name: string;
  isDefault: boolean;
};

export type OrcaLaunchAgentInput = {
  worktreeId: string;
  agent: string;
  prompt?: string;
  surface?: 'chat' | 'terminal';
};

export type OrcaUpdateWorkspaceInput = {
  id: string;
  workspaceStatus?: string;
  comment?: string;
};

export type OrcaProject = {
  id: string;
  projectId: string;
  repoId: string;
  displayName: string;
  path: string;
  kind: string;
  hostId: string;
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
  updatedAt: string | null;
  worktreeId: string;
  worktreePath: string;
  hostId: string;
};

export type OrcaAgentEntry = {
  kind: 'message' | 'tool' | 'other';
  role: string | null;
  text: string;
  name: string;
  state: string;
};

export type OrcaAgentConversation = {
  id: string;
  state: string | null;
  limited: boolean;
  entries: OrcaAgentEntry[];
};

function orcaBin(): string {
  const configured = process.env.ORCA_BIN?.trim();
  if (configured) return configured;
  const app = '/Applications/Orca.app/Contents/Resources/bin/orca';
  return fs.existsSync(app) ? app : 'orca';
}

function describeError(error: unknown): string {
  if (error && typeof error === 'object') {
    const value = error as { code?: unknown; message?: unknown; stderr?: unknown };
    if (value.code === 'ENOENT') {
      return 'orca is not installed or not on the server PATH';
    }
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

function toWorkspace(raw: unknown): OrcaWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const path = asText(item.path);
  if (!path) return null;
  return {
    id: asText(item.id) || path,
    displayName: asText(item.displayName),
    branch: asText(item.branch).replace(/^refs\/heads\//, ''),
    path,
    workspaceStatus: asText(item.workspaceStatus),
    comment: asText(item.comment),
    linkedPrs: extractLinkedPrs(item.linkedItems),
  };
}

function toAgent(raw: unknown): OrcaAgent | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = asText(item.orcaSessionId) || asText(item.id);
  if (!id) return null;
  const updated = Number(item.updatedAt);
  const lastMessage = asText(item.lastAssistantMessage).trim();
  const worktreeId = asText(item.worktreeId);
  return {
    id,
    agent: asText(item.agent) || 'agent',
    kind: asText(item.kind) || 'chat',
    state: asText(item.state) || 'unknown',
    workspace: asText(item.workspace),
    repo: asText(item.repo),
    title: asText(item.title),
    lastMessage: lastMessage ? lastMessage.slice(0, 2_000) : null,
    updatedAt: Number.isFinite(updated) ? new Date(updated).toISOString() : null,
    worktreeId,
    worktreePath: worktreeId.split('::')[1] ?? '',
    hostId: asText(item.hostId),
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
  try {
    const { stdout } = await execFileAsync(orcaBin(), ['agent', 'list', '--json'], {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      result?: { agents?: unknown[] };
    };
    const rows = Array.isArray(parsed.result?.agents) ? parsed.result.agents : [];
    return {
      agents: rows
        .map(toAgent)
        .filter((agent): agent is OrcaAgent => agent !== null),
    };
  } catch (error) {
    return { agents: [], error: describeError(error) };
  }
}

function toAgentEntry(raw: unknown): OrcaAgentEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const kind = asText(item.kind);
  if (kind === 'message') {
    return {
      kind: 'message',
      role: asText(item.role) || null,
      text: asText(item.text),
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

export async function readOrcaAgent(
  id: string,
  limit = 100,
): Promise<{ conversation: OrcaAgentConversation; error?: string }> {
  const safeLimit = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 100;
  try {
    const { stdout } = await execFileAsync(
      orcaBin(),
      ['agent', 'read', id, '--json', '--limit', String(safeLimit)],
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
      },
    };
  } catch (error) {
    return {
      conversation: { id, state: null, limited: false, entries: [] },
      error: describeError(error),
    };
  }
}

export async function sendOrcaAgent(
  id: string,
  text: string,
): Promise<{ sent: boolean; requestId: string | null; error?: string }> {
  try {
    const { stdout } = await execFileAsync(
      orcaBin(),
      ['agent', 'send', id, text, '--json'],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      ok?: boolean;
      result?: Record<string, unknown>;
    };
    return {
      sent: parsed.ok !== false,
      requestId: asText(parsed.result?.requestId) || null,
    };
  } catch (error) {
    return { sent: false, requestId: null, error: describeError(error) };
  }
}

/**
 * Lists the Orca-managed workspaces/worktrees on this host. Orca is optional:
 * callers get an error string and no rows when the CLI is unavailable.
 */
export async function listOrcaWorkspaces(): Promise<{
  workspaces: OrcaWorkspace[];
  error?: string;
}> {
  try {
    const { stdout } = await execFileAsync(orcaBin(), ['worktree', 'list', '--json'], {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      result?: { worktrees?: unknown[] };
    };
    const rows = Array.isArray(parsed.result?.worktrees) ? parsed.result.worktrees : [];
    return {
      workspaces: rows
        .map(toWorkspace)
        .filter((workspace): workspace is OrcaWorkspace => workspace !== null),
    };
  } catch (error) {
    return { workspaces: [], error: describeError(error) };
  }
}

function toProjectSetup(
  raw: unknown,
): Omit<OrcaProject, 'workspaces'> | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const repoId = asText(item.repoId);
  const projectId = asText(item.projectId);
  const path = asText(item.path);
  if (!repoId || !projectId || !path) return null;
  return {
    id: asText(item.id) || repoId,
    projectId,
    repoId,
    displayName: asText(item.displayName) || asText(item.projectId) || repoId,
    path,
    kind: asText(item.kind) || 'git',
    hostId: asText(item.hostId) || 'local',
    setupState: asText(item.setupState) || 'ready',
  };
}

function toWorkspaceSummary(raw: unknown): OrcaWorkspaceSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = asText(item.id);
  const path = asText(item.path);
  if (!id || !path) return null;
  const lastActivity = Number(item.lastActivityAt);
  return {
    id,
    displayName: asText(item.displayName) || asText(item.branch) || 'workspace',
    branch: asText(item.branch).replace(/^refs\/heads\//, ''),
    path,
    isMainWorktree: item.isMainWorktree === true,
    workspaceStatus: asText(item.workspaceStatus),
    comment: asText(item.comment),
    lastActivityAt:
      Number.isFinite(lastActivity) && lastActivity > 0
        ? new Date(lastActivity).toISOString()
        : null,
    isPinned: item.isPinned === true,
    linkedPrs: extractLinkedPrs(item.linkedItems),
  };
}

/**
 * Lists Orca projects with their workspaces on this host. Project setups and
 * worktrees are read independently so a failure in one still returns data.
 */
export async function listOrcaProjects(): Promise<{
  projects: OrcaProject[];
  error?: string;
}> {
  let setups: Omit<OrcaProject, 'workspaces'>[] = [];
  let workspaces: OrcaWorkspaceSummary[] = [];
  let error: string | undefined;

  try {
    const result = await runOrcaJson(['project', 'setups', '--json']);
    const rows = Array.isArray(result.setups) ? result.setups : [];
    setups = rows
      .map(toProjectSetup)
      .filter((project): project is Omit<OrcaProject, 'workspaces'> => project !== null);
  } catch (err) {
    error = describeError(err);
  }

  try {
    const result = await runOrcaJson(['worktree', 'list', '--json']);
    const rows = Array.isArray(result.worktrees) ? result.worktrees : [];
    workspaces = rows
      .map(toWorkspaceSummary)
      .filter((workspace): workspace is OrcaWorkspaceSummary => workspace !== null);
  } catch (err) {
    if (!error) error = describeError(err);
  }

  const projects = setups
    .map((project) => ({
      ...project,
      workspaces: workspaces
        .filter(
          (workspace) =>
            workspace.id.startsWith(`${project.repoId}::`) ||
            workspace.id.startsWith(`${project.projectId}::`),
        )
        .sort(
          (a, b) =>
            Number(b.isMainWorktree) - Number(a.isMainWorktree) ||
            a.displayName.localeCompare(b.displayName),
        ),
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  return { projects, ...(error ? { error } : {}) };
}

/** Lists branch refs for a project, local branches first. */
export async function listOrcaRefs(
  repoId: string,
  query = '',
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
  args.push('--json');

  const result = await runOrcaJson(args, 120_000, 32 * 1024 * 1024);
  const worktree = result.worktree as Record<string, unknown> | undefined;
  return { ok: true, id: asText(worktree?.id) || null };
}

/** Removes an Orca workspace. The main checkout is refused by Orca itself. */
export async function deleteOrcaWorkspace(id: string): Promise<{ ok: true }> {
  const workspaceId = id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');
  await runOrcaJson(
    ['worktree', 'rm', '--worktree', `id:${workspaceId}`, '--force', '--json'],
    120_000,
  );
  return { ok: true };
}

/** Lists installed agent CLIs available for launching inside Orca workspaces. */
export async function listInstalledOrcaAgents(): Promise<{
  agents: OrcaInstalledAgent[];
  error?: string;
}> {
  try {
    const result = await runOrcaJson(['agent', 'installed', '--json'], COMMAND_TIMEOUT_MS);
    const rows = Array.isArray(result.agents) ? result.agents : [];
    const agents: OrcaInstalledAgent[] = [];
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const id = asText(item.id);
      if (!id) continue;
      agents.push({
        id,
        name: asText(item.name) || id,
        isDefault: item.default === true,
      });
    }
    return { agents };
  } catch (error) {
    return { agents: [], error: describeError(error) };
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
  const prompt = input.prompt?.trim();
  if (prompt) {
    args.push('--prompt', prompt);
  }
  args.push('--json');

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

/** Updates status and/or comment metadata on an Orca workspace. */
export async function updateOrcaWorkspace(
  input: OrcaUpdateWorkspaceInput,
): Promise<{ ok: true }> {
  const workspaceId = input.id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');

  const args = ['worktree', 'set', '--worktree', `id:${workspaceId}`];
  let hasChanges = false;
  if (typeof input.workspaceStatus === 'string' && input.workspaceStatus.trim()) {
    args.push('--workspace-status', input.workspaceStatus.trim());
    hasChanges = true;
  }
  if (typeof input.comment === 'string') {
    args.push('--comment', input.comment);
    hasChanges = true;
  }
  if (!hasChanges) {
    throw new Error('At least one field is required.');
  }
  args.push('--json');
  await runOrcaJson(args, 30_000);
  return { ok: true };
}

/** Focuses/activates a worktree in the Orca desktop host. */
export async function activateOrcaWorkspace(id: string): Promise<{ ok: true }> {
  const workspaceId = id.trim();
  if (!workspaceId) throw new Error('Workspace is required.');
  await runOrcaJson(['worktree', 'activate', '--worktree', `id:${workspaceId}`, '--json'], 30_000);
  return { ok: true };
}

/**
 * Matches a Jira key against the fields Orca keeps for a workspace: name,
 * branch, path, comment and its linked pull requests.
 */
export function workspacesForTicket(
  workspaces: OrcaWorkspace[],
  ticketKey: string,
): OrcaWorkspace[] {
  const needle = ticketKey.trim().toLowerCase();
  if (!needle) return [];
  return workspaces.filter((workspace) =>
    [workspace.displayName, workspace.branch, workspace.path, workspace.comment]
      .filter(Boolean)
      .some((value) => value.toLowerCase().includes(needle)),
  );
}
