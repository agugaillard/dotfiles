import { getAppSettings, getHomeAnalysis, listTasks, saveHomeAnalysis, type Task } from './db.js';
import { createHash } from 'node:crypto';
import { getGithubOverview, getGithubPullRequestHead, getGithubPullRequestStatus, type GithubPullRequest } from './github.js';
import { getJiraOverview, type JiraIssue } from './jira.js';
import { listOrcaWorkspaces, workspacesForTicket, type OrcaWorkspace } from './orca-workspaces.js';
import { deleteOpenCodeSession, runOpenCode } from './opencode.js';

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

export type HomePullRequestAnalysis = {
  repo: string;
  number: number;
  title: string;
  url: string;
  state: HomeTicketState;
  todos: string[];
  reason: string;
  jiraUpdate: string | null;
  analyzedAt: string;
  error?: string;
};

export type HomeAnalysis = {
  tickets: HomeTicketAnalysis[];
  pullRequests: HomePullRequestAnalysis[];
  orcaError?: string;
  jiraError?: string;
};

const ANALYSIS_TIMEOUT_MS = 120_000;
const MAX_CONCURRENCY = 3;
const MAX_PRS = 8;
const MAX_WORKSPACES = 6;
const MAX_TASKS = 5;


const STATE_SET = new Set<string>(HOME_STATES);
const ANALYSIS_VERSION = '2';

function fingerprintOf(prompt: string, model: string, context: string): string {
  return createHash('sha256')
    .update(`${ANALYSIS_VERSION}\n${prompt}\n${model}\n${context}`)
    .digest('hex');
}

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
    return ['Hacer deploy en el ambiente y verificar'];
  }
  if (state === 'pr_ready') {
    return ['Validar el PR y mergearlo'];
  }
  if (state === 'pr_draft') {
    return ['Validar el PR y pedir review'];
  }
  if (state === 'implementation_done') {
    return ['Validar la implementación y abrir el PR'];
  }
  return ['Implementar el cambio y abrir el PR'];
}

function normalizeTodo(text: string): string {
  let value = text.trim().replace(/[.。]\s*$/, '');
  value = value.replace(/^Desplegar(?:\s+en)?\s+/i, 'Hacer deploy en ');
  value = value.replace(
    /^Resolver (?:los )?comentarios de\s+/i,
    'Responder comentarios de ',
  );
  value = value.replace(
    /^Revisar (?:el )?PR(?: de .*?)? y mergearlo$/i,
    'Pedir review y mergear el PR',
  );
  const keyChange = /^(?:Cambiar|Mover) [A-Z][A-Z0-9]+-\d+ (?:de .*? )?a (.+)$/i.exec(
    value,
  );
  if (keyChange) return `Cambiar estado ticket a ${keyChange[1]}`;
  const statusChange =
    /^(?:Cambiar|Mover) (?:el )?(?:estado (?:del )?)?ticket(?: de .*?)? a (.+)$/i.exec(
      value,
    );
  if (statusChange) return `Cambiar estado ticket a ${statusChange[1]}`;
  if (/asociar|vincular/i.test(value) && /ticket/i.test(value)) {
    const number = /#(\d+)/.exec(value)?.[1];
    if (number) return `Crear ticket y asociar el PR #${number}`;
  }
  return value;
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
          .map((item) => normalizeTodo(item))
          .filter(Boolean)
          .slice(0, 5)
      : [];
    const reason =
      typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 400) : '';
    const jiraUpdate =
      raw.jiraUpdate === null
        ? null
        : typeof raw.jiraUpdate === 'string'
          ? normalizeTodo(raw.jiraUpdate.trim()).slice(0, 400) || null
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
    return 'Cambiar estado ticket a Ready to Deploy';
  }
  if ((state === 'pr_ready' || state === 'pr_draft') && !reviewLike) {
    return 'Cambiar estado ticket a Code Review';
  }
  if (workspaces.length > 0 && issue.statusCategory === 'new') {
    return 'Cambiar estado ticket a In Progress';
  }
  if (state === 'implementation_done' && issue.statusCategory === 'new') {
    return 'Cambiar estado ticket a In Progress';
  }
  return null;
}

const JIRA_KEY_PATTERN_G = /\b[A-Z][A-Z0-9]+-\d+\b/g;

function jiraKeysIn(text: string): string[] {
  return [...text.matchAll(JIRA_KEY_PATTERN_G)].map((match) => match[0]);
}

function describePr(pr: GithubPullRequest, ticketKey: string): string[] {
  const keys = jiraKeysIn(pr.title);
  const relation = keys.includes(ticketKey)
    ? `this ticket (${ticketKey})`
    : keys.length > 0
      ? `other ticket (${keys.join(', ')})`
      : 'none';
  return [
    `- ${pr.repo}#${pr.number}: ${pr.title}`,
    `  State: ${pr.state}; draft: ${pr.isDraft}; merged: ${pr.merged}; review: ${
      pr.reviewDecision ?? 'none'
    }; checks: ${pr.checks ?? 'none'}; updated: ${pr.updatedAt}`,
    `  Jira reference: ${relation}`,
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

  const orderedWorkspaces = [...workspaces].sort(
    (a, b) => a.path.localeCompare(b.path) || a.displayName.localeCompare(b.displayName),
  );
  const orderedPrs = [...prs].sort((a, b) => a.url.localeCompare(b.url));
  const orderedTasks = [...tasks].sort(
    (a, b) => a.title.localeCompare(b.title) || a.id - b.id,
  );

  if (orderedWorkspaces.length === 0) {
    lines.push('No Orca workspace or worktree matched this ticket.');
  } else {
    for (const workspace of orderedWorkspaces.slice(0, MAX_WORKSPACES)) {
      lines.push(`- ${workspace.displayName || workspace.path}`);
      lines.push(`  Path: ${workspace.path}`);
      lines.push(`  Branch: ${workspace.branch || '(detached)'}`);
      lines.push(`  Workspace status: ${workspace.workspaceStatus || 'unknown'}`);
      if (workspace.comment) lines.push(`  Comment: ${workspace.comment}`);
      if (workspace.linkedPrs.length > 0) {
        lines.push(
          `  Linked PRs: ${[...workspace.linkedPrs]
            .sort((a, b) => a.url.localeCompare(b.url))
            .map((pr) => pr.url)
            .join(', ')}`,
        );
      }
    }
  }

  lines.push('', '## GitHub pull requests');
  lines.push(
    'Pull requests may exist without an associated Jira ticket. Use them as evidence when they come from the ticket workspaces or tasks, even if their title does not mention the Jira key.',
    'Only a PR whose Jira reference is this ticket counts as the ticket PR. Ignore PRs for other tickets when deciding the state and jiraUpdate, even if a workspace links them.',
  );
  if (orderedPrs.length === 0) {
    lines.push('No linked pull requests found.');
  } else {
    for (const pr of orderedPrs.slice(0, MAX_PRS)) {
      lines.push(...describePr(pr, issue.key));
    }
  }

  lines.push('', '## Dashboard tasks');
  if (orderedTasks.length === 0) {
    lines.push('No dashboard tasks reference this ticket.');
  } else {
    for (const task of orderedTasks.slice(0, MAX_TASKS)) {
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
  githubAccountId: number | null | undefined,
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
    .sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number)
    .slice(0, MAX_PRS);
  const prResults = await Promise.allSettled(
    parsedPrs.map((pr) => {
      const [owner, name] = pr.repo.split('/');
      return getGithubPullRequestStatus(owner, name, pr.number, githubAccountId);
    }),
  );
  const prs = prResults
    .filter(
      (result): result is PromiseFulfilledResult<GithubPullRequest> =>
        result.status === 'fulfilled',
    )
    .map((result) => result.value);

  const relevantPrs = prs.filter((pr) => {
    const keys = jiraKeysIn(pr.title);
    return keys.length === 0 || keys.includes(issue.key);
  });
  const ticketPrs = relevantPrs.filter((pr) =>
    jiraKeysIn(pr.title).includes(issue.key),
  );
  const statePrs = ticketPrs.length > 0 ? ticketPrs : relevantPrs;
  const fallback = fallbackState(issue, workspaces, statePrs);
  const context = buildContext(issue, workspaces, prs, tasks, orcaError);
  const fingerprint = fingerprintOf(prompt, model, context);
  const stored = getHomeAnalysis('ticket', issue.key, fingerprint);
  if (stored && STATE_SET.has(stored.state)) {
    return {
      key: issue.key,
      state: stored.state as HomeTicketState,
      todos: stored.todos,
      reason: stored.reason,
      jiraUpdate: stored.jiraUpdate,
      analyzedAt: stored.analyzedAt,
    };
  }

  const run = await runOpenCode({
    prompt: `${prompt}\n\n# Context\n${context}`,
    ...(model ? { model } : {}),
    title: `xj · Home · ${issue.key}`,
    timeoutMs: ANALYSIS_TIMEOUT_MS,
  });
  if (run.sessionId) await deleteOpenCodeSession(run.sessionId);
  const parsed = run.error ? null : parseAnalysis(run.text);
  const analysis: HomeTicketAnalysis = {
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
  if (!run.error) {
    saveHomeAnalysis({
      kind: 'ticket',
      key: issue.key,
      fingerprint,
      state: analysis.state,
      todos: analysis.todos,
      reason: analysis.reason,
      jiraUpdate: analysis.jiraUpdate,
      analyzedAt: analysis.analyzedAt,
    });
  }
  return analysis;
}

const JIRA_KEY_PATTERN = /\b[A-Z][A-Z0-9]+-\d+\b/;

function normalizeUrl(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

function prFallbackState(pr: GithubPullRequest): HomeTicketState {
  if (pr.merged || pr.state === 'MERGED') return 'merged';
  if (pr.isDraft) return 'pr_draft';
  return 'pr_ready';
}

function prFallbackTodos(state: HomeTicketState): string[] {
  if (state === 'merged') {
    return ['Hacer deploy en el ambiente y verificar'];
  }
  if (state === 'pr_draft') {
    return ['Validar el PR y pedir review'];
  }
  return ['Pedir review y mergear el PR'];
}

function buildPrContext(
  pr: GithubPullRequest,
  headRef: string | null,
  workspaces: OrcaWorkspace[],
): string {
  const lines: string[] = [
    '## Jira ticket',
    'No Jira ticket is associated with this pull request.',
    '',
    '## Pull request',
    `Repository: ${pr.repo}`,
    `Number: ${pr.number}`,
    `Title: ${pr.title}`,
    `URL: ${pr.url}`,
    `Branch: ${headRef ?? 'unknown'}`,
    `State: ${pr.state}; draft: ${pr.isDraft}; merged: ${pr.merged}; review: ${
      pr.reviewDecision ?? 'none'
    }; checks: ${pr.checks ?? 'none'}; updated: ${pr.updatedAt}`,
    '',
    '## Orca workspaces',
  ];
  const orderedWorkspaces = [...workspaces].sort(
    (a, b) => a.path.localeCompare(b.path) || a.displayName.localeCompare(b.displayName),
  );
  if (orderedWorkspaces.length === 0) {
    lines.push('No Orca workspace links this pull request.');
  } else {
    for (const workspace of orderedWorkspaces.slice(0, MAX_WORKSPACES)) {
      lines.push(`- ${workspace.displayName || workspace.path}`);
      lines.push(`  Path: ${workspace.path}`);
      lines.push(`  Branch: ${workspace.branch || '(detached)'}`);
      lines.push(`  Workspace status: ${workspace.workspaceStatus || 'unknown'}`);
      if (workspace.comment) lines.push(`  Comment: ${workspace.comment}`);
    }
  }
  return lines.join('\n');
}

async function analyzePullRequest(
  pr: GithubPullRequest,
  workspaces: OrcaWorkspace[],
  githubAccountId: number | null | undefined,
  prompt: string,
  model: string,
): Promise<HomePullRequestAnalysis> {
  const [owner, name] = pr.repo.split('/');
  let headRef: string | null = null;
  try {
    const head = await getGithubPullRequestHead(owner, name, pr.number, githubAccountId);
    headRef = head.headRef;
  } catch {
    // the PR state is enough to fall back
  }
  const fallback = prFallbackState(pr);
  const linkedWorkspaces = workspaces.filter((workspace) =>
    workspace.linkedPrs.some(
      (linked) => normalizeUrl(linked.url) === normalizeUrl(pr.url),
    ),
  );
  const context = buildPrContext(pr, headRef, linkedWorkspaces);
  const key = `${pr.repo}#${pr.number}`;
  const fingerprint = fingerprintOf(prompt, model, context);
  const stored = getHomeAnalysis('pr', key, fingerprint);
  if (stored && STATE_SET.has(stored.state)) {
    return {
      repo: pr.repo,
      number: pr.number,
      title: pr.title,
      url: pr.url,
      state: stored.state as HomeTicketState,
      todos: stored.todos,
      reason: stored.reason,
      jiraUpdate: stored.jiraUpdate,
      analyzedAt: stored.analyzedAt,
    };
  }

  const run = await runOpenCode({
    prompt: `${prompt}\n\n# Context\n${context}`,
    ...(model ? { model } : {}),
    title: `xj · Home PR · ${pr.repo}#${pr.number}`,
    timeoutMs: ANALYSIS_TIMEOUT_MS,
  });
  if (run.sessionId) await deleteOpenCodeSession(run.sessionId);
  const parsed = run.error ? null : parseAnalysis(run.text);
  const state = parsed?.state ?? fallback;
  const analysis: HomePullRequestAnalysis = {
    repo: pr.repo,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state,
    todos: parsed?.todos ?? prFallbackTodos(state),
    reason:
      parsed?.reason ??
      (run.error
        ? 'No se pudo analizar con OpenCode; se usó el estado del PR.'
        : ''),
    jiraUpdate:
      parsed?.jiraUpdate ?? `Crear ticket y asociar el PR #${pr.number}`,
    analyzedAt: new Date().toISOString(),
    ...(run.error ? { error: run.error } : {}),
  };
  if (!run.error) {
    saveHomeAnalysis({
      kind: 'pr',
      key,
      fingerprint,
      state: analysis.state,
      todos: analysis.todos,
      reason: analysis.reason,
      jiraUpdate: analysis.jiraUpdate,
      analyzedAt: analysis.analyzedAt,
    });
  }
  return analysis;
}

async function analyzeUnlinkedPullRequests(options: {
  prs: GithubPullRequest[];
  workspaces: OrcaWorkspace[];
  tasks: Task[];
  issues: JiraIssue[];
  githubAccountId: number | null | undefined;
  prompt: string;
  model: string;
}): Promise<HomePullRequestAnalysis[]> {
  const linked = new Set<string>();
  for (const task of options.tasks) {
    if (task.jiraTickets.length === 0) continue;
    for (const url of task.prs) linked.add(normalizeUrl(url));
  }
  for (const issue of options.issues) {
    for (const workspace of workspacesForTicket(options.workspaces, issue.key)) {
      for (const pr of workspace.linkedPrs) linked.add(normalizeUrl(pr.url));
    }
  }
  for (const workspace of options.workspaces) {
    if (
      JIRA_KEY_PATTERN.test(
        `${workspace.displayName} ${workspace.branch} ${workspace.path} ${workspace.comment}`,
      )
    ) {
      for (const pr of workspace.linkedPrs) linked.add(normalizeUrl(pr.url));
    }
  }

  const candidates = options.prs
    .filter((pr) => pr.state === 'OPEN')
    .filter((pr) => !linked.has(normalizeUrl(pr.url)))
    .filter((pr) => !JIRA_KEY_PATTERN.test(pr.title))
    .sort((a, b) => a.url.localeCompare(b.url))
    .slice(0, MAX_PRS);

  const byUrl = new Map<string, HomePullRequestAnalysis>();
  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= candidates.length) return;
      const pr = candidates[index];
      const data = await analyzePullRequest(
        pr,
        options.workspaces,
        options.githubAccountId,
        options.prompt,
        options.model,
      );
      byUrl.set(normalizeUrl(pr.url), data);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, candidates.length) }, worker),
  );
  return candidates
    .map((pr) => byUrl.get(normalizeUrl(pr.url)))
    .filter((pr): pr is HomePullRequestAnalysis => pr !== undefined);
}

/**
 * Computes the "what is left" analysis for the open assigned Jira tickets.
 * Uses the configurable Home prompt plus the Orca worktrees and GitHub PRs
 * linked to each ticket. Results are persisted per evidence fingerprint, so
 * the same inputs always render the same analysis.
 */
export async function analyzeHome(options: {
  ticket?: string;
  accountId?: number | null;
  githubAccountId?: number | null;
}): Promise<HomeAnalysis> {
  const overview = await getJiraOverview(options.accountId);
  const jiraError = overview.errors.assigned;
  const issues = options.ticket
    ? overview.assigned.filter((issue) => issue.key === options.ticket)
    : overview.assigned;

  const settings = getAppSettings();
  const prompt = settings.opencodeHomePrompt;
  const model = settings.opencodeModel;
  const [orca, tasks, github] = await Promise.all([
    listOrcaWorkspaces(),
    Promise.resolve(listTasks()),
    getGithubOverview(options.githubAccountId).catch(() => null),
  ]);

  const byKey = new Map<string, HomeTicketAnalysis>();
  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= issues.length) return;
      const issue = issues[index];
      const data = await analyzeTicket(
        issue,
        orca.workspaces,
        tasks,
        orca.error,
        options.githubAccountId,
        prompt,
        model,
      );
      byKey.set(issue.key, data);
    }
  };

  if (issues.length > 0) {
    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENCY, issues.length) }, worker),
    );
  }

  const pullRequests = await analyzeUnlinkedPullRequests({
    prs: github?.pullRequests ?? [],
    workspaces: orca.workspaces,
    tasks,
    issues: overview.assigned,
    githubAccountId: options.githubAccountId,
    prompt,
    model,
  });

  return {
    tickets: issues
      .map((issue) => byKey.get(issue.key))
      .filter((ticket): ticket is HomeTicketAnalysis => ticket !== undefined),
    pullRequests,
    ...(orca.error ? { orcaError: orca.error } : {}),
    ...(jiraError ? { jiraError } : {}),
  };
}
