import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ServiceCatalogItem } from './db.js';
import type { GithubPullRequestReview } from './github.js';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 4_000;

export type ServiceWorkspace = {
  serviceId: number;
  serviceName: string;
  localPath: string;
  headSha: string;
  checkoutPath: string | null;
  checkoutHead: string | null;
  checkoutBranch: string | null;
  matchesHead: boolean;
  worktree: boolean;
  note?: string;
};

type WorktreeEntry = {
  path: string;
  branch: string | null;
};

export function expandHome(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

function isDirectory(value: string): boolean {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 512 * 1024,
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

function parseWorktrees(output: string): WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = {
        path: line.slice('worktree '.length).trim(),
        branch: null,
      };
      continue;
    }
    if (!current) continue;
    if (line.startsWith('branch ')) {
      current.branch = line
        .slice('branch '.length)
        .trim()
        .replace(/^refs\/heads\//, '');
    }
  }
  if (current) entries.push(current);
  return entries;
}

/**
 * Resolves the service checkout that best matches the PR head. A PR is often
 * developed in a branch or a git worktree, so the service localPath is not
 * assumed to be the right content on its own.
 */
export async function resolveServiceWorkspace(
  service: ServiceCatalogItem | null,
  review: Pick<GithubPullRequestReview, 'headSha' | 'headRef'>,
): Promise<ServiceWorkspace | null> {
  if (!service || !service.localPath.trim()) return null;

  const localPath = expandHome(service.localPath);
  const exists = isDirectory(localPath);
  const root = exists ? await git(localPath, ['rev-parse', '--show-toplevel']) : null;
  const base = root && isDirectory(root) ? root : exists ? localPath : null;
  const basePath = base ?? localPath;

  let checkoutPath = base;
  let checkoutHead = base && root ? await git(base, ['rev-parse', 'HEAD']) : null;
  let checkoutBranch =
    base && root ? await git(base, ['rev-parse', '--abbrev-ref', 'HEAD']) : null;
  let worktree = false;
  let note: string | undefined;

  if (!exists) {
    note = 'The service local path does not exist on this machine.';
  } else if (!root) {
    note =
      'The service local path is not a git checkout; only its files can be read.';
  } else if (checkoutHead !== review.headSha) {
    const list = await git(basePath, ['worktree', 'list', '--porcelain']);
    const worktrees = list ? parseWorktrees(list) : [];
    const candidates = await Promise.all(
      worktrees.map(async (entry) => ({
        entry,
        head: isDirectory(entry.path)
          ? await git(entry.path, ['rev-parse', 'HEAD'])
          : null,
      })),
    );
    const byHead = candidates.find(
      ({ head }) => head === review.headSha,
    );
    const byBranch = candidates.find(
      ({ entry, head }) => head !== null && entry.branch === review.headRef,
    );
    const chosen = byHead ?? byBranch;
    if (chosen) {
      checkoutPath = chosen.entry.path;
      checkoutHead = chosen.head;
      checkoutBranch = chosen.entry.branch;
      worktree = path.resolve(chosen.entry.path) !== path.resolve(basePath);
      if (chosen.head !== review.headSha) {
        note = `The checkout is on ${chosen.entry.branch ?? 'a detached HEAD'} at ${chosen.head?.slice(0, 12) ?? 'an unknown commit'}, not the PR head.`;
      }
    } else {
      note = `The local checkout is on ${checkoutBranch ?? 'a detached HEAD'} at ${checkoutHead?.slice(0, 12) ?? 'an unknown commit'}, not the PR head (${review.headSha.slice(0, 12)}).`;
    }
  }

  return {
    serviceId: service.id,
    serviceName: service.name,
    localPath,
    headSha: review.headSha,
    checkoutPath,
    checkoutHead,
    checkoutBranch,
    matchesHead: checkoutHead === review.headSha,
    worktree,
    ...(note ? { note } : {}),
  };
}

export function buildWorkspacePrompt(
  workspace: ServiceWorkspace,
  options: { tools?: boolean } = {},
): string {
  const checkout = workspace.checkoutPath ?? workspace.localPath;
  const where = workspace.worktree ? 'git worktree' : 'checkout';
  const state = workspace.matchesHead
    ? 'matches the PR head'
    : 'does not match the PR head';
  const lines = [
    '## Service workspace',
    `Service: ${workspace.serviceName}`,
    `Local path: ${workspace.localPath}`,
    `Resolved ${where}: ${checkout}`,
    `Checkout state: ${state}${
      workspace.checkoutHead
        ? ` (${workspace.checkoutBranch ?? 'detached HEAD'} at ${workspace.checkoutHead.slice(0, 12)})`
        : ''
    }`,
  ];
  if (workspace.note) lines.push(`Note: ${workspace.note}`);
  lines.push(
    'The PR content may live in a branch or a git worktree. The diff in this prompt is authoritative; when the checkout does not match the PR head, its files are useful only as unchanged surrounding context.',
  );
  if (options.tools) {
    lines.push(
      `You may read files under the resolved checkout read-only. To read the exact content of a file at the PR head from the service repository, run \`git -C ${workspace.localPath} show ${workspace.headSha}:<path>\` (read-only). Never modify files or run mutating commands.`,
    );
  }
  return lines.join('\n');
}
