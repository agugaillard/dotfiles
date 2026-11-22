import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLI = process.env.ORCA_CLI_PATH ?? process.env.ORCA_CLI_COMMAND ?? 'orca-ide';
const TIMEOUT_MS = 12_000;
const MAX_BUFFER = 8 * 1024 * 1024;

export type OrcaStatus = {
  available: boolean;
  running: boolean;
  version: string | null;
  runtimeId: string | null;
  runtimeState: string | null;
  pid: number | null;
  cli: string;
  error?: string;
};

export type OrcaAgent = {
  type: string;
  state: string;
  conversation: string;
  prompt: string;
  tool: string | null;
  updatedAt: number | null;
};

export type OrcaWorktree = {
  id: string;
  name: string;
  repo: string;
  path: string;
  branch: string;
  status: string;
  active: boolean;
  unread: boolean;
  pinned: boolean;
  archived: boolean;
  lastActivityAt: number | null;
  liveTerminals: number;
  agents: OrcaAgent[];
};

export type OrcaTerminal = {
  id: string;
  title: string;
  cwd: string;
  agent: string | null;
  worktreeId: string | null;
  active: boolean;
};

export type OrcaOverview = {
  worktrees: OrcaWorktree[];
  terminals: OrcaTerminal[];
  agents: (OrcaAgent & { worktree: string; repo: string })[];
  totals: {
    worktrees: number;
    active: number;
    agents: number;
    workingAgents: number;
    terminals: number;
  };
  errors: {
    worktrees?: string;
    terminals?: string;
  };
};

export class OrcaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrcaError';
  }
}

type Envelope<T> = {
  ok?: boolean;
  result?: T;
  error?: { message?: string } | string;
};

function friendlyError(err: unknown): string {
  const raw = err as {
    code?: string;
    message?: string;
    stdout?: string;
  };
  if (raw?.code === 'ENOENT') {
    return `No encontré el CLI de Orca (${CLI}). Configurá ORCA_CLI_PATH con la ruta a orca-ide.`;
  }
  if (raw?.code === 'ETIMEDOUT' || /timed out/i.test(raw?.message ?? '')) {
    return 'El CLI de Orca no respondió a tiempo.';
  }
  return (raw?.message ?? 'Error ejecutando el CLI de Orca').replace(/\s+/g, ' ').trim();
}

async function runOrca<T>(args: string[]): Promise<T> {
  let stdout = '';
  try {
    const result = await execFileAsync(CLI, args, {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
      env: process.env,
    });
    stdout = result.stdout;
  } catch (err) {
    const raw = err as { stdout?: string };
    stdout = raw?.stdout ?? '';
    if (!stdout.trim()) throw new OrcaError(friendlyError(err));
  }

  let payload: Envelope<T>;
  try {
    payload = JSON.parse(stdout) as Envelope<T>;
  } catch {
    throw new OrcaError(`El CLI de Orca devolvió una respuesta inválida (${args.join(' ')}).`);
  }

  if (payload.ok === false) {
    const message =
      typeof payload.error === 'string' ? payload.error : payload.error?.message;
    throw new OrcaError(message ?? `El comando orca ${args.join(' ')} falló.`);
  }
  if (!payload.result) throw new OrcaError(`El comando orca ${args.join(' ')} no devolvió datos.`);
  return payload.result;
}

export async function getOrcaStatus(): Promise<OrcaStatus> {
  const base: OrcaStatus = {
    available: false,
    running: false,
    version: null,
    runtimeId: null,
    runtimeState: null,
    pid: null,
    cli: CLI,
  };

  try {
    const data = await runOrca<{
      app?: { running?: boolean; pid?: number };
      runtime?: { state?: string; runtimeId?: string; appVersion?: string };
    }>(['status', '--json']);

    return {
      ...base,
      available: true,
      running: Boolean(data.app?.running),
      version: data.runtime?.appVersion ?? null,
      runtimeId: data.runtime?.runtimeId ?? null,
      runtimeState: data.runtime?.state ?? null,
      pid: data.app?.pid ?? null,
    };
  } catch (err) {
    return {
      ...base,
      error: err instanceof Error ? err.message : 'No pude consultar Orca',
    };
  }
}

type RawWorktreeList = {
  worktrees?: {
    id: string;
    path: string;
    branch?: string;
    displayName?: string;
    projectId?: string;
    workspaceStatus?: string;
    isArchived?: boolean;
    isUnread?: boolean;
    isPinned?: boolean;
    lastActivityAt?: number;
  }[];
};

type RawAgent = {
  agentType?: string;
  state?: string;
  conversationName?: string;
  prompt?: string;
  toolName?: string | null;
  updatedAt?: number;
};

type RawPsWorktree = {
  worktreeId: string;
  path: string;
  repo?: string;
  branch?: string;
  displayName?: string;
  status?: string;
  isActive?: boolean;
  unread?: boolean;
  isPinned?: boolean;
  isArchived?: boolean;
  lastActivityAt?: number;
  liveTerminalCount?: number;
  agents?: RawAgent[];
};

type RawWorktreePs = {
  worktrees?: RawPsWorktree[];
};

type RawTerminalList = {
  terminals?: {
    handle?: string;
    id?: string;
    title?: string;
    cwd?: string;
    agentIdentity?: string | null;
    agentType?: string | null;
    worktreeId?: string;
    isActive?: boolean;
  }[];
};

function branchName(value: string | undefined): string {
  if (!value) return '—';
  return value.replace(/^refs\/heads\//, '');
}

function mapAgents(
  worktree: string,
  repo: string,
  agents: RawAgent[] | undefined,
): (OrcaAgent & { worktree: string; repo: string })[] {
  return (agents ?? []).map((agent) => ({
    type: agent.agentType ?? 'agent',
    state: agent.state ?? 'unknown',
    conversation: agent.conversationName ?? agent.prompt ?? '—',
    prompt: agent.prompt ?? '',
    tool: agent.toolName ?? null,
    updatedAt: agent.updatedAt ?? null,
    worktree,
    repo,
  }));
}

export async function getOrcaOverview(): Promise<OrcaOverview> {
  const [listResult, psResult, terminalResult] = await Promise.allSettled([
    runOrca<RawWorktreeList>(['worktree', 'list', '--json']),
    runOrca<RawWorktreePs>(['worktree', 'ps', '--json']),
    runOrca<RawTerminalList>(['terminal', 'list', '--json']),
  ]);

  const list = listResult.status === 'fulfilled' ? listResult.value : null;
  const ps = psResult.status === 'fulfilled' ? psResult.value : null;
  const terminalsRaw = terminalResult.status === 'fulfilled' ? terminalResult.value : null;

  const psByPath = new Map((ps?.worktrees ?? []).map((item) => [item.path, item]));
  const entries = [
    ...(list?.worktrees ?? []),
    ...(ps?.worktrees ?? []).map((item) => ({
      id: item.worktreeId,
      path: item.path,
      branch: item.branch,
      displayName: item.displayName,
      projectId: undefined as string | undefined,
      workspaceStatus: item.status,
      isArchived: item.isArchived,
      isUnread: item.unread,
      isPinned: item.isPinned,
      lastActivityAt: item.lastActivityAt,
    })),
  ];
  const seen = new Set<string>();

  const worktrees: OrcaWorktree[] = [];
  for (const entry of entries) {
    const path = entry.path;
    if (seen.has(path)) continue;
    seen.add(path);
    const live = psByPath.get(path);
    const id = live?.worktreeId ?? entry.id;
    const repo =
      live?.repo ??
      entry.projectId?.split(':').pop() ??
      path.split('/').filter(Boolean).pop() ??
      '—';
    const name =
      live?.displayName ?? entry.displayName ?? branchName(live?.branch ?? entry.branch);
    const agents = mapAgents(name, repo, live?.agents ?? []);
    worktrees.push({
      id,
      name,
      repo,
      path,
      branch: branchName(live?.branch ?? entry.branch),
      status: live?.status ?? entry.workspaceStatus ?? 'unknown',
      active: Boolean(live?.isActive),
      unread: Boolean(live?.unread ?? entry.isUnread),
      pinned: Boolean(live?.isPinned ?? entry.isPinned),
      archived: Boolean(live?.isArchived ?? entry.isArchived),
      lastActivityAt: live?.lastActivityAt ?? entry.lastActivityAt ?? null,
      liveTerminals: live?.liveTerminalCount ?? 0,
      agents: agents.map(({ worktree: _worktree, repo: _repo, ...agent }) => agent),
    });
  }

  worktrees.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0),
  );

  const agents = worktrees.flatMap((worktree) =>
    worktree.agents.map((agent) => ({
      ...agent,
      worktree: worktree.name,
      repo: worktree.repo,
    })),
  );

  const terminals: OrcaTerminal[] = (terminalsRaw?.terminals ?? []).map((terminal) => ({
    id: terminal.handle ?? terminal.id ?? '—',
    title: terminal.title ?? 'Terminal',
    cwd: terminal.cwd ?? '—',
    agent: terminal.agentIdentity ?? terminal.agentType ?? null,
    worktreeId: terminal.worktreeId ?? null,
    active: Boolean(terminal.isActive),
  }));

  const worktreeError =
    listResult.status === 'rejected' && psResult.status === 'rejected'
      ? friendlyError(listResult.reason)
      : undefined;
  const terminalError =
    terminalResult.status === 'rejected' ? friendlyError(terminalResult.reason) : undefined;

  return {
    worktrees,
    terminals,
    agents,
    totals: {
      worktrees: worktrees.length,
      active: worktrees.filter((item) => item.active).length,
      agents: agents.length,
      workingAgents: agents.filter((agent) => agent.state === 'working').length,
      terminals: terminals.length,
    },
    errors: {
      ...(worktreeError ? { worktrees: worktreeError } : {}),
      ...(terminalError ? { terminals: terminalError } : {}),
    },
  };
}
