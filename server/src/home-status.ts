import {
  currentSettingsProfileId,
  getAppSettings,
  listTasks,
  type Task,
} from './db.js';
import { getGithubPullRequestStatus, type GithubPullRequest } from './github.js';
import { getJiraOverview, type JiraIssue } from './jira.js';
import { listOrcaWorkspaces, workspacesForTicket, type OrcaWorkspace } from './orca-workspaces.js';
import { runOpenCode } from './opencode.js';

export const HOME_STATES = [
  'in_progress',
  'implementation_done',
  'pr_draft',
  'pr_ready',
  'merged',
] as const;

export type HomeTicketState = (typeof HOME_STATES)[number];

export type HomeTicketAnalysis = {
  key: string;
  state: HomeTicketState;
  todos: string[];
  reason: string;
  jiraUpdate: string | null;
  analyzedAt: string;
  error?: string;
};

export type HomeAnalysis = {
  tickets: HomeTicketAnalysis[];
  orcaError?: string;
  jiraError?: string;
};

const CACHE_TTL_MS = 10 * 60 * 1000;
const ANALYSIS_TIMEOUT_MS = 120_000;
const MAX_CONCURRENCY = 3;
const MAX_PRS = 8;
const MAX_WORKSPACES = 6;
const MAX_TASKS = 5;

const cache = new Map<string, { at: number; data: HomeTicketAnalysis }>();

const STATE_SET = new Set<string>(HOME_STATES);

function parsePrUrl(url: string): { repo: string; number: number } | null {
  const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i.exec(url);
  if (!match) return null;
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function fallbackState(
  issue: JiraIssue,
  workspaces: OrcaWorkspace[],
  prs: GithubPullRequest[],
): HomeTicketState {
  if (prs.some((pr) => pr.merged || pr.state === 'MERGED')) return 'merged';
  if (prs.some((pr) => pr.isDraft)) return 'pr_draft';
  if (prs.some((pr) => pr.state === 'OPEN')) return 'pr_ready';
  if (
    workspaces.some((workspace) =>
      /completed|done|ready|merged/i.test(workspace.workspaceStatus),
    )
  ) {
    return 'implementation_done';
  }
  if (issue.statusCategory === 'done') return 'merged';
  return 'in_progress';
}

function fallbackTodos(state: HomeTicketState): string[] {
  if (state === 'merged') {
    return ['Desplegar el cambio y verificar el ambiente'];
  }
  if (state === 'pr_ready') {
    return ['Conseguir la review y mergear el PR'];
  }
  if (state === 'pr_draft') {
    return ['Marcar el PR como ready y pedir review'];
  }
  if (state === 'implementation_done') {
    return ['Abrir el PR y pedir review'];
  }
  return ['Terminar la implementación y abrir el PR'];
}

function parseAnalysis(
  text: string,
): {
  state: HomeTicketState;
  todos: string[];
  reason: string;
  jiraUpdate?: string | null;
} | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const state = raw.state;
    if (typeof state !== 'string' || !STATE_SET.has(state)) return null;
    const todos = Array.isArray(raw.todos)
      ? raw.todos
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 5)
      : [];
    const reason =
      typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 400) : '';
    const jiraUpdate =
      raw.jiraUpdate === null
        ? null
        : typeof raw.jiraUpdate === 'string'
          ? raw.jiraUpdate.trim().slice(0, 400) || null
          : undefined;
    return { state: state as HomeTicketState, todos, reason, jiraUpdate };
  } catch {
    return null;
  }
}

function fallbackJiraUpdate(
  issue: JiraIssue,
  state: HomeTicketState,
  workspaces: OrcaWorkspace[],
): string | null {
  const status = issue.status.toLowerCase();
  const reviewLike = /review|qa|test|verify/i.test(status);
  const deployLike = /deploy|release|staging|prod/i.test(status);

  if (state === 'merged' && !deployLike && issue.statusCategory !== 'done') {
    return 'Mover el ticket a Ready to Deploy o Done: el PR ya está mergeado.';
  }
  if ((state === 'pr_ready' || state === 'pr_draft') && !reviewLike) {
    return 'Mover el ticket a Code Review: ya hay un PR abierto.';
  }
  if (workspaces.length > 0 && issue.statusCategory === 'new') {
    return 'Mover el ticket a In Progress: ya hay un workspace trabajando en él.';
  }
  if (state === 'implementation_done' && issue.statusCategory === 'new') {
    return 'Mover el ticket a In Progress: la implementación ya está terminada.';
  }
  return null;
}

function describePr(pr: GithubPullRequest): string[] {
  return [
    `- ${pr.repo}#${pr.number}: ${pr.title}`,
    `  State: ${pr.state}; draft: ${pr.isDraft}; merged: ${pr.merged}; review: ${
      pr.reviewDecision ?? 'none'
    }; checks: ${pr.checks ?? 'none'}; updated: ${pr.updatedAt}`,
  ];
}

function buildContext(
  issue: JiraIssue,
  workspaces: OrcaWorkspace[],
  prs: GithubPullRequest[],
  tasks: Task[],
  orcaError: string | undefined,
): string {
  const lines: string[] = [
    '## Jira ticket',
    `Key: ${issue.key}`,
    `Summary: ${issue.summary}`,
    `Status: ${issue.status} (${issue.statusCategory})`,
    `Type: ${issue.type}`,
    `Priority: ${issue.priority}`,
    `Project: ${issue.project}`,
    `Updated: ${issue.updated}`,
  ];
  if (issue.due) lines.push(`Due: ${issue.due}`);
  lines.push(`URL: ${issue.url}`, '', '## Orca workspaces');

  if (workspaces.length === 0) {
    lines.push('No Orca workspace or worktree matched this ticket.');
  } else {
    for (const workspace of workspaces.slice(0, MAX_WORKSPACES)) {
      lines.push(`- ${workspace.displayName || workspace.path}`);
      lines.push(`  Path: ${workspace.path}`);
      lines.push(`  Branch: ${workspace.branch || '(detached)'}`);
      lines.push(`  Workspace status: ${workspace.workspaceStatus || 'unknown'}`);
      if (workspace.comment) lines.push(`  Comment: ${workspace.comment}`);
      if (workspace.linkedPrs.length > 0) {
        lines.push(
          `  Linked PRs: ${workspace.linkedPrs.map((pr) => pr.url).join(', ')}`,
        );
      }
    }
  }

  lines.push('', '## GitHub pull requests');
  lines.push(
    'Pull requests may exist without an associated Jira ticket. Use them as evidence when they come from the ticket workspaces or tasks, even if their title does not mention the Jira key.',
  );
  if (prs.length === 0) {
    lines.push('No linked pull requests found.');
  } else {
    for (const pr of prs.slice(0, MAX_PRS)) lines.push(...describePr(pr));
  }

  lines.push('', '## Dashboard tasks');
  if (tasks.length === 0) {
    lines.push('No dashboard tasks reference this ticket.');
  } else {
    for (const task of tasks.slice(0, MAX_TASKS)) {
      const prsText = task.prs.length > 0 ? ` · PRs: ${task.prs.join(', ')}` : '';
      lines.push(`- ${task.title}${prsText}`);
    }
  }

  if (orcaError) lines.push('', `Orca lookup error: ${orcaError}`);
  return lines.join('\n');
}

async function analyzeTicket(
  issue: JiraIssue,
  allWorkspaces: OrcaWorkspace[],
  allTasks: Task[],
  orcaError: string | undefined,
  accountId: number | null | undefined,
  prompt: string,
  model: string,
): Promise<HomeTicketAnalysis> {
  const workspaces = workspacesForTicket(allWorkspaces, issue.key);
  const tasks = allTasks.filter((task) => task.jiraTickets.includes(issue.key));

  const prUrls = new Set<string>();
  for (const workspace of workspaces) {
    for (const pr of workspace.linkedPrs) prUrls.add(pr.url);
  }
  for (const task of tasks) {
    for (const url of task.prs) prUrls.add(url);
  }
  const parsedPrs = [...prUrls]
    .map(parsePrUrl)
    .filter((pr): pr is { repo: string; number: number } => pr !== null)
    .slice(0, MAX_PRS);
  const prResults = await Promise.allSettled(
    parsedPrs.map((pr) => {
      const [owner, name] = pr.repo.split('/');
      return getGithubPullRequestStatus(owner, name, pr.number, accountId);
    }),
  );
  const prs = prResults
    .filter(
      (result): result is PromiseFulfilledResult<GithubPullRequest> =>
        result.status === 'fulfilled',
    )
    .map((result) => result.value);

  const fallback = fallbackState(issue, workspaces, prs);
  const context = buildContext(issue, workspaces, prs, tasks, orcaError);
  const run = await runOpenCode({
    prompt: `${prompt}\n\n# Context\n${context}`,
    ...(model ? { model } : {}),
    title: `xj · Home · ${issue.key}`,
    timeoutMs: ANALYSIS_TIMEOUT_MS,
  });
  const parsed = run.error ? null : parseAnalysis(run.text);

  return {
    key: issue.key,
    state: parsed?.state ?? fallback,
    todos: parsed?.todos ?? fallbackTodos(fallback),
    reason:
      parsed?.reason ??
      (run.error
        ? 'No se pudo analizar con OpenCode; se usó el estado de Orca y GitHub.'
        : ''),
    jiraUpdate:
      parsed && parsed.jiraUpdate !== undefined
        ? parsed.jiraUpdate
        : fallbackJiraUpdate(issue, parsed?.state ?? fallback, workspaces),
    analyzedAt: new Date().toISOString(),
    ...(run.error ? { error: run.error } : {}),
  };
}

/**
 * Computes the "what is left" analysis for the open assigned Jira tickets.
 * Uses the configurable Home prompt plus the Orca worktrees and GitHub PRs
 * linked to each ticket. Results are cached for 10 minutes unless forced.
 */
export async function analyzeHome(options: {
  force?: boolean;
  ticket?: string;
  accountId?: number | null;
}): Promise<HomeAnalysis> {
  const overview = await getJiraOverview(options.accountId);
  const jiraError = overview.errors.assigned;
  const issues = options.ticket
    ? overview.assigned.filter((issue) => issue.key === options.ticket)
    : overview.assigned;

  if (issues.length === 0) {
    return { tickets: [], ...(jiraError ? { jiraError } : {}) };
  }

  const settings = getAppSettings();
  const prompt = settings.opencodeHomePrompt;
  const model = settings.opencodeModel;
  const profile = currentSettingsProfileId();
  const [orca, tasks] = await Promise.all([
    listOrcaWorkspaces(),
    Promise.resolve(listTasks()),
  ]);

  const byKey = new Map<string, HomeTicketAnalysis>();
  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= issues.length) return;
      const issue = issues[index];
      const cacheKey = `${profile}:${options.accountId ?? 'default'}:${issue.key}`;
      const cached = cache.get(cacheKey);
      if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
        byKey.set(issue.key, cached.data);
        continue;
      }
      const data = await analyzeTicket(
        issue,
        orca.workspaces,
        tasks,
        orca.error,
        options.accountId,
        prompt,
        model,
      );
      cache.set(cacheKey, { at: Date.now(), data });
      byKey.set(issue.key, data);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, issues.length) }, worker),
  );

  return {
    tickets: issues
      .map((issue) => byKey.get(issue.key))
      .filter((ticket): ticket is HomeTicketAnalysis => ticket !== undefined),
    ...(orca.error ? { orcaError: orca.error } : {}),
    ...(jiraError ? { jiraError } : {}),
  };
}
