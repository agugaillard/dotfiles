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
