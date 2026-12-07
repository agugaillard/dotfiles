import { execFile } from 'node:child_process';
import fs from 'node:fs';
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

function parsePrUrl(url: string): { repo: string; number: number } | null {
  const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(url);
  if (!match) return null;
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function toWorkspace(raw: unknown): OrcaWorkspace | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const path = asText(item.path);
  if (!path) return null;
  const linkedPrs: OrcaLinkedPr[] = [];
  if (Array.isArray(item.linkedItems)) {
    for (const linked of item.linkedItems) {
      if (!linked || typeof linked !== 'object') continue;
      const entry = linked as Record<string, unknown>;
      if (entry.provider !== 'github' || entry.type !== 'pr') continue;
      const url = asText(entry.url);
      const parsed = parsePrUrl(url);
      if (!parsed) continue;
      linkedPrs.push({ ...parsed, url });
    }
  }
  return {
    id: asText(item.id) || path,
    displayName: asText(item.displayName),
    branch: asText(item.branch).replace(/^refs\/heads\//, ''),
    path,
    workspaceStatus: asText(item.workspaceStatus),
    comment: asText(item.comment),
    linkedPrs,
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
