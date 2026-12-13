import { currentSettingsProfileId, getIntegrationAccount, listIntegrationAccounts } from './db.js';
import { markdownToWiki, wikiToMarkdown } from './jira-markup.js';

const REQUEST_TIMEOUT_MS = 15_000;

export type JiraStatus = {
  configured: boolean;
  reachable: boolean;
  name: string | null;
  email: string | null;
  accountId: string | null;
  baseUrl: string | null;
  auth: 'basic' | 'bearer' | null;
  projects: string[];
  error?: string;
};

export type JiraPullRequest = {
  id: string;
  name: string;
  url: string;
  status: string;
  repo?: string;
  number?: number;
};

export type JiraIssue = {
  key: string;
  summary: string;
  status: string;
  statusCategory: string;
  priority: string;
  type: string;
  project: string;
  assignee: string;
  reporter: string;
  updated: string;
  created: string;
  due: string | null;
  url: string;
  pullRequests?: JiraPullRequest[];
};

export type JiraOverview = {
  assigned: JiraIssue[];
  reported: JiraIssue[];
  errors: {
    assigned?: string;
    reported?: string;
  };
};

export type JiraTransitionField = {
  id: string;
  name: string;
  required: boolean;
  type: string;
  allowedValues?: { id: string; name: string }[];
};

export type JiraTransition = {
  id: string;
  name: string;
  to: { name: string; category: string };
  fields: JiraTransitionField[];
};

export type JiraTransitions = {
  key: string;
  transitions: JiraTransition[];
};

export type JiraComment = {
  id: string;
  author: string;
  body: string;
  created: string;
  updated: string;
};

export type JiraSprintOption = {
  id: string;
  name: string;
  state: string | null;
};

export type JiraUserOption = {
  id: string;
  name: string;
  email: string | null;
};

export type JiraIssueDetail = JiraIssue & {
  description: string;
  estimate: number | string | null;
  estimateKind: 'points' | 'time' | null;
  estimateField: string | null;
  sprint: JiraSprintOption | null;
  sprintField: string | null;
  assigneeId: string | null;
  assigneeField: 'accountId' | 'name';
  comments: JiraComment[];
  sprints: JiraSprintOption[];
  assignees: JiraUserOption[];
  editable: {
    estimate: boolean;
    sprint: boolean;
    assignee: boolean;
  };
};

export type JiraConfig = {
  accountId: number | null;
  accountName: string | null;
  baseUrl: string;
  token: string;
  email: string;
  auth: 'basic' | 'bearer';
  apiVersion: string;
  projects: string[];
  jqlFilter: string;
  estimateField: string;
  sprintField: string;
};

export class JiraError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
  }
}

export function resolveJiraConfig(accountId?: number | null): JiraConfig {
  if (!accountId) {
    const first = listIntegrationAccounts('jira')[0];
    if (first) return resolveJiraConfig(first.id);
    return {
      accountId: null,
      accountName: null,
      baseUrl: '',
      token: '',
      email: '',
      auth: 'bearer',
      apiVersion: '3',
      projects: [],
      jqlFilter: '',
      estimateField: '',
      sprintField: '',
    };
  }
  if (accountId) {
    const account = getIntegrationAccount(accountId);
    if (account.kind !== 'jira') {
      throw new JiraError('The selected account is not a Jira account.', 400);
    }
    const config = account.config;
    const baseUrl = String(config.baseUrl ?? '').replace(/\/+$/, '');
    const token = String(config.apiToken ?? '');
    const email = String(config.email ?? '');
    return {
      accountId: account.id,
      accountName: account.name,
      baseUrl,
      token,
      email,
      auth: resolveAuth(baseUrl, email, token, config.authMode),
      apiVersion: String(config.apiVersion ?? '3') === '2' ? '2' : '3',
      projects: Array.isArray(config.projects)
        ? config.projects
            .map((value) => String(value).trim())
            .filter((value) => Boolean(value) && value !== '*')
        : [],
      jqlFilter: '',
      estimateField: '',
      sprintField: '',
    };
  }

  return {
    accountId: null,
    accountName: null,
    baseUrl: '',
    token: '',
    email: '',
    auth: 'bearer',
    apiVersion: '3',
    projects: [],
    jqlFilter: '',
    estimateField: '',
    sprintField: '',
  };
}

/**
 * Jira Cloud uses Basic auth with email + API token. Jira Server/Data Center
 * uses either Basic with username + password, or a personal access token sent
 * as Bearer. PATs are long base64 strings, which is how we tell them apart
 * when the account has no explicit auth mode.
 */
function resolveAuth(
  baseUrl: string,
  email: string,
  token: string,
  mode: unknown,
): 'basic' | 'bearer' {
  const explicit = String(mode ?? '').toLowerCase();
  if (explicit === 'basic' || explicit === 'bearer') return explicit;

  let host = '';
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    host = '';
  }

  if (/(^|\.)atlassian\.net$/.test(host)) return email ? 'basic' : 'bearer';
  if (token.length >= 40) return 'bearer';
  return email ? 'basic' : 'bearer';
}

export function isConfigured(config: JiraConfig): boolean {
  return Boolean(config.baseUrl && config.token);
}

function authHeader(config: JiraConfig): string {
  if (config.auth === 'bearer') {
    return `Bearer ${config.token}`;
  }
  return `Basic ${Buffer.from(`${config.email}:${config.token}`).toString('base64')}`;
}

function errorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const raw = body as {
    errorMessages?: unknown;
    errors?: unknown;
    message?: unknown;
  };
  if (Array.isArray(raw.errorMessages) && raw.errorMessages.length > 0) {
    return raw.errorMessages.map(String).join('; ');
  }
  if (raw.errors && typeof raw.errors === 'object') {
    const values = Object.values(raw.errors as Record<string, unknown>).map(String);
    if (values.length > 0) return values.join('; ');
  }
  if (typeof raw.message === 'string') return raw.message;
  return undefined;
}

async function jiraFetch<T>(
  config: JiraConfig,
  path: string,
  init?: RequestInit,
): Promise<{ data: T; response: Response }> {
  const url = `${config.baseUrl}${path}`;
  const headers = new Headers(init?.headers);
  headers.set('Authorization', authHeader(config));
  headers.set('Accept', 'application/json');
  if (init?.body) headers.set('Content-Type', 'application/json; charset=utf-8');

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new JiraError(`Could not connect to Jira: ${message}`);
  }

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response
  }

  if (!response.ok) {
    const detail = errorDetail(payload);
    const html = !payload && /^\s*</.test(text);
    let message = detail ?? `${response.status} ${response.statusText}`;
    if (response.status === 401) {
      message =
        'Jira rejected the credentials. Check the email and token, and that the token is still valid.';
    } else if (response.status === 403) {
      message = 'The Jira token does not have permission for this operation.';
    } else if (response.status === 404) {
      message = 'Could not find the Jira API. Check the base URL and API version.';
    } else if (response.status === 429) {
      const retry = response.headers.get('retry-after');
      message = `Jira rate limited the requests (429).${retry ? ` Retry in ${retry}s.` : ''}`;
    }
    if (detail && !message.includes(detail)) message = `${message} (${detail})`;
    if (html && (response.status === 401 || response.status === 403)) {
      message =
        `${message} The server answered with an HTML page instead of JSON, which usually means the ` +
        `auth mode is wrong (Jira Server/DC personal access tokens must be sent as Bearer, not Basic) ` +
        `or the host is behind SSO/VPN.`;
    }
    throw new JiraError(message, response.status);
  }

  return { data: payload as T, response };
}

export async function getJiraStatus(accountId?: number | null): Promise<JiraStatus> {
  let config: JiraConfig;
  try {
    config = resolveJiraConfig(accountId);
  } catch (err) {
    return {
      configured: false,
      reachable: false,
      name: null,
      email: null,
      accountId: null,
      baseUrl: null,
      auth: null,
      projects: [],
      error: err instanceof Error ? err.message : 'Could not resolve the Jira account',
    };
  }

  const base: JiraStatus = {
    configured: isConfigured(config),
    reachable: false,
    name: null,
    email: null,
    accountId: null,
    baseUrl: config.baseUrl || null,
    auth: config.token ? config.auth : null,
    projects: config.projects,
  };

  if (!base.configured) {
    return {
      ...base,
      error:
        'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
    };
  }

  try {
    const { data } = await jiraFetch<{
      displayName?: string;
      emailAddress?: string;
      accountId?: string;
    }>(config, `/rest/api/${config.apiVersion}/myself`);
    return {
      ...base,
      reachable: true,
      name: data.displayName ?? null,
      email: data.emailAddress ?? config.email ?? null,
      accountId: data.accountId ?? null,
    };
  } catch (err) {
    return {
      ...base,
      error: err instanceof Error ? err.message : 'Could not authenticate with Jira',
    };
  }
}

type JiraRawIssue = {
  id?: string;
  key: string;
  fields?: {
    summary?: string;
    status?: {
      name?: string;
      statusCategory?: { key?: string };
    };
    priority?: { name?: string };
    issuetype?: { name?: string };
    project?: { key?: string; name?: string };
    assignee?: { displayName?: string } | null;
    reporter?: { displayName?: string } | null;
    updated?: string;
    created?: string;
    duedate?: string | null;
    [key: string]: unknown;
  };
};

type JiraSearchResponse = {
  issues?: JiraRawIssue[];
  total?: number;
  nextPageToken?: string;
  isLast?: boolean;
};

function issueUrl(config: JiraConfig, key: string): string {
  return `${config.baseUrl}/browse/${key}`;
}

function mapIssue(issue: JiraRawIssue, config: JiraConfig): JiraIssue {
  const fields = issue.fields ?? {};
  return {
    key: issue.key,
    summary: fields.summary ?? '(untitled)',
    status: fields.status?.name ?? '—',
    statusCategory: fields.status?.statusCategory?.key ?? 'new',
    priority: fields.priority?.name ?? '—',
    type: fields.issuetype?.name ?? '—',
    project: fields.project?.key ?? fields.project?.name ?? '—',
    assignee: fields.assignee?.displayName ?? '—',
    reporter: fields.reporter?.displayName ?? '—',
    updated: fields.updated ?? '',
    created: fields.created ?? '',
    due: fields.duedate ?? null,
    url: issueUrl(config, issue.key),
  };
}

function jqlFor(
  kind: 'assigned' | 'reported',
  config: JiraConfig,
  scope: 'open' | 'closed' = 'open',
): string {
  const projectFilter =
    config.projects.length > 0 ? ` AND project IN (${config.projects.join(', ')})` : '';
  const extra = config.jqlFilter.trim();
  const extraFilter = extra ? ` AND (${extra})` : '';
  const who = kind === 'assigned' ? 'assignee' : 'reporter';
  const statusFilter =
    scope === 'closed' ? 'statusCategory = Done' : 'statusCategory != Done';
  return `${who} = currentUser() AND ${statusFilter}${projectFilter}${extraFilter} ORDER BY updated DESC`;
}

function parsePrRepoNumber(url: string): { repo: string; number: number } | null {
  const gh = /github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(url);
  if (gh) return { repo: `${gh[1]}/${gh[2]}`, number: Number(gh[3]) };
  const gl = /gitlab\.[^/\s]+\/(.+?)\/-\/merge_requests\/(\d+)/i.exec(url);
  if (gl) return { repo: gl[1], number: Number(gl[2]) };
  const bb = /bitbucket\.[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull-requests\/(\d+)/i.exec(url);
  if (bb) return { repo: bb[1], number: Number(bb[2]) };
  return null;
}

function normalizeDevPrStatus(status: string | undefined): string {
  const upper = String(status ?? '').trim().toUpperCase();
  if (upper === 'MERGED') return 'MERGED';
  if (upper === 'DECLINED' || upper === 'CLOSED') return 'CLOSED';
  if (upper === 'OPEN') return 'OPEN';
  return upper || 'OPEN';
}

function parseDevSummaryPrApps(raw: unknown): string[] {
  if (!raw) return [];
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const apps: string[] = [];

  const jsonMatch = /json=(\{.*\})\s*\}?\s*$/.exec(text);
  const candidateJson = jsonMatch ? jsonMatch[1] : text.trim().startsWith('{') ? text : null;
  if (candidateJson) {
    try {
      const parsed = JSON.parse(candidateJson) as {
        cachedValue?: {
          summary?: {
            pullrequest?: {
              overall?: { count?: number };
              byInstanceType?: Record<string, { count?: number }>;
            };
          };
        };
      };
      const pr = parsed?.cachedValue?.summary?.pullrequest;
      if (pr?.byInstanceType && typeof pr.byInstanceType === 'object') {
        for (const [appType, info] of Object.entries(pr.byInstanceType)) {
          if ((info?.count ?? 0) > 0) apps.push(appType);
        }
      }
      if (apps.length > 0) return apps;
      if ((pr?.overall?.count ?? 0) > 0) return ['GitHub'];
    } catch {
      // fall through to regex check
    }
  }

  const countMatch =
    /pullrequest=[^}]*stateCount=(\d+)/i.exec(text) ??
    /"pullrequest"[\s\S]*?"count"\s*:\s*(\d+)/i.exec(text);
  if (countMatch && Number(countMatch[1]) > 0) {
    return ['GitHub'];
  }
  return [];
}

function mergeJiraPullRequests(lists: JiraPullRequest[][]): JiraPullRequest[] {
  const byUrl = new Map<string, JiraPullRequest>();
  for (const list of lists) {
    for (const pr of list) {
      const key = pr.url.trim().replace(/\/+$/, '').toLowerCase();
      if (!key) continue;
      if (!byUrl.has(key)) byUrl.set(key, pr);
    }
  }
  return [...byUrl.values()];
}

type JiraDevStatusResponse = {
  detail?: {
    pullRequests?: {
      id?: string;
      name?: string;
      url?: string;
      status?: string;
      repositoryName?: string;
    }[];
  }[];
};

async function fetchJiraDevPullRequests(
  issueId: string | undefined,
  appTypes: string[],
  config: JiraConfig,
): Promise<JiraPullRequest[]> {
  if (!issueId) return [];
  const targets = appTypes.length > 0 ? appTypes : ['GitHub'];
  const collected: JiraPullRequest[] = [];
  for (const appType of targets) {
    try {
      const { data } = await jiraFetch<JiraDevStatusResponse>(
        config,
        `/rest/dev-status/latest/issue/detail?issueId=${encodeURIComponent(issueId)}&applicationType=${encodeURIComponent(appType)}&dataType=pullrequest`,
      );
      for (const detail of data?.detail ?? []) {
        for (const pr of detail.pullRequests ?? []) {
          if (!pr.url) continue;
          const parsed = parsePrRepoNumber(pr.url);
          collected.push({
            id: pr.id ?? (parsed ? `#${parsed.number}` : pr.url),
            name: pr.name ?? pr.id ?? pr.url,
            url: pr.url,
            status: normalizeDevPrStatus(pr.status),
            ...(parsed
              ? { repo: parsed.repo, number: parsed.number }
              : pr.repositoryName
                ? { repo: pr.repositoryName }
                : {}),
          });
        }
      }
    } catch {
      // dev-status is optional depending on Jira permissions/apps
    }
  }
  return mergeJiraPullRequests([collected]);
}

type JiraRemoteLinkRaw = {
  id?: number | string;
  object?: {
    url?: string;
    title?: string;
    status?: { resolved?: boolean };
  };
};

async function fetchJiraRemotePrLinks(
  key: string,
  config: JiraConfig,
): Promise<JiraPullRequest[]> {
  try {
    const { data } = await jiraFetch<JiraRemoteLinkRaw[]>(
      config,
      `/rest/api/${config.apiVersion}/issue/${encodeURIComponent(key)}/remotelink`,
    );
    const result: JiraPullRequest[] = [];
    for (const item of data ?? []) {
      const url = item.object?.url;
      if (!url) continue;
      const parsed = parsePrRepoNumber(url);
      if (!parsed) continue;
      result.push({
        id: `#${parsed.number}`,
        name: item.object?.title ?? `${parsed.repo}#${parsed.number}`,
        url,
        status: item.object?.status?.resolved ? 'MERGED' : 'OPEN',
        repo: parsed.repo,
        number: parsed.number,
      });
    }
    return mergeJiraPullRequests([result]);
  } catch {
    return [];
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}

async function searchIssues(
  kind: 'assigned' | 'reported',
  config: JiraConfig,
  scope: 'open' | 'closed' = 'open',
  devField: string | null = null,
): Promise<JiraIssue[]> {
  const body = JSON.stringify({
    jql: jqlFor(kind, config, scope),
    maxResults: scope === 'closed' ? 30 : 50,
    fields: [
      'summary',
      'status',
      'priority',
      'issuetype',
      'project',
      'assignee',
      'reporter',
      'updated',
      'created',
      'duedate',
      ...(devField ? [devField] : []),
    ],
  });

  const version = config.apiVersion;
  const candidates =
    version === '3'
      ? [`/rest/api/3/search/jql`, `/rest/api/3/search`]
      : [`/rest/api/${version}/search`];

  let lastError: unknown;
  for (const path of candidates) {
    try {
      const { data } = await jiraFetch<JiraSearchResponse>(config, path, {
        method: 'POST',
        body,
      });
      const rawIssues = data.issues ?? [];
      const issues = rawIssues.map((issue) => mapIssue(issue, config));
      if (devField) {
        const targets = rawIssues
          .map((raw, index) => ({
            index,
            id: raw.id,
            apps: parseDevSummaryPrApps(raw.fields?.[devField]),
          }))
          .filter((item) => item.id && item.apps.length > 0);
        if (targets.length > 0) {
          await mapWithConcurrency(targets, 6, async (item) => {
            const prs = await fetchJiraDevPullRequests(item.id, item.apps, config);
            if (prs.length > 0) {
              issues[item.index] = { ...issues[item.index], pullRequests: prs };
            }
          });
        }
      }
      return issues;
    } catch (err) {
      lastError = err;
      if (err instanceof JiraError && (err.status === 404 || err.status === 410)) continue;
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new JiraError('Could not search Jira issues');
}

type JiraRawTransition = {
  id?: string;
  name?: string;
  to?: { name?: string; statusCategory?: { key?: string } };
  fields?: Record<
    string,
    {
      required?: boolean;
      name?: string;
      schema?: { type?: string };
      allowedValues?: { id?: string; name?: string; value?: string }[];
    }
  >;
};

type JiraTransitionsResponse = {
  transitions?: JiraRawTransition[];
};

function issueKey(raw: string): string {
  const key = raw.trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)) {
    throw new JiraError('Invalid Jira issue key.', 400);
  }
  return key;
}

function transitionFields(raw: JiraRawTransition): JiraTransitionField[] {
  return Object.entries(raw.fields ?? {})
    .filter(([, field]) => field?.required)
    .map(([id, field]) => {
      const allowedValues = (field.allowedValues ?? [])
        .map((value) => ({
          id: String(value.id ?? value.name ?? value.value ?? ''),
          name: String(value.name ?? value.value ?? value.id ?? ''),
        }))
        .filter((value) => value.id);
      return {
        id,
        name: field.name ?? id,
        required: true,
        type: field.schema?.type ?? 'string',
        ...(allowedValues.length > 0 ? { allowedValues } : {}),
      };
    });
}

export async function getJiraTransitions(
  rawKey: string,
  accountId?: number | null,
): Promise<JiraTransitions> {
  const config = resolveJiraConfig(accountId);
  if (!isConfigured(config)) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
      503,
    );
  }

  const key = issueKey(rawKey);
  const { data } = await jiraFetch<JiraTransitionsResponse>(
    config,
    `/rest/api/${config.apiVersion}/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`,
  );

  return {
    key,
    transitions: (data.transitions ?? [])
      .map((transition, index) => {
        const id = String(transition.id ?? '').trim();
        if (!id) return null;
        return {
          id,
          name: transition.name ?? `Transition ${index + 1}`,
          to: {
            name: transition.to?.name ?? '—',
            category: transition.to?.statusCategory?.key ?? 'new',
          },
          fields: transitionFields(transition),
        };
      })
      .filter((transition): transition is JiraTransition => transition !== null),
  };
}

export async function transitionJiraIssue(
  rawKey: string,
  raw: Record<string, unknown>,
  accountId?: number | null,
): Promise<{ ok: true; key: string; transition: JiraTransition }> {
  const config = resolveJiraConfig(accountId);
  if (!isConfigured(config)) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
      503,
    );
  }

  const key = issueKey(rawKey);
  const transitionId = String(raw.transitionId ?? '').trim();
  if (!transitionId) throw new JiraError('Transition ID is required.', 400);

  const available = await getJiraTransitions(key, accountId);
  const transition = available.transitions.find((item) => item.id === transitionId);
  if (!transition) {
    throw new JiraError('That transition is not available for this issue.', 409);
  }

  const fields =
    raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields)
      ? (raw.fields as Record<string, unknown>)
      : {};
  const body = JSON.stringify({
    transition: { id: transitionId },
    ...(Object.keys(fields).length > 0 ? { fields } : {}),
  });

  await jiraFetch<unknown>(
    config,
    `/rest/api/${config.apiVersion}/issue/${encodeURIComponent(key)}/transitions`,
    { method: 'POST', body },
  );

  return { ok: true, key, transition };
}


type JiraUserRaw = {
  accountId?: string;
  name?: string;
  key?: string;
  displayName?: string;
  emailAddress?: string;
};

type JiraFieldRaw = {
  id?: string;
  name?: string;
  schema?: { type?: string; items?: string; system?: string; custom?: string };
};

type JiraEditMetaField = {
  name?: string;
  required?: boolean;
  operations?: string[];
  schema?: { type?: string; items?: string; system?: string; custom?: string };
  allowedValues?: unknown[];
};

type JiraEditMeta = {
  fields?: Record<string, JiraEditMetaField>;
};

type JiraSprintRaw = {
  id?: string | number;
  name?: string;
  state?: string;
};

type JiraCommentsResponse = {
  comments?: {
    id?: string;
    author?: JiraUserRaw;
    body?: unknown;
    created?: string;
    updated?: string;
  }[];
};

type AdfNode = {
  type?: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
};

function adfText(node: AdfNode | string | null | undefined): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const children = (node.content ?? []).map(adfText).join('');

  if (node.type === 'text') {
    let text = node.text ?? '';
    for (const mark of node.marks ?? []) {
      if (mark.type === 'strong') text = `**${text}**`;
      else if (mark.type === 'em') text = `_${text}_`;
      else if (mark.type === 'code') text = `\`${text}\``;
      else if (mark.type === 'strike') text = `~~${text}~~`;
      else if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
        text = `[${text}](${mark.attrs.href})`;
      }
    }
    return text;
  }

  switch (node.type) {
    case 'hardBreak':
      return '\n';
    case 'paragraph':
      return `${children}\n\n`;
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return `${'#'.repeat(level)} ${children}\n\n`;
    }
    case 'bulletList':
      return `${(node.content ?? []).map((item) => `- ${adfText(item).trim()}\n`).join('')}\n`;
    case 'orderedList':
      return `${(node.content ?? [])
        .map((item, index) => `${index + 1}. ${adfText(item).trim()}\n`)
        .join('')}\n`;
    case 'listItem':
      return `${children}\n`;
    case 'codeBlock':
      return `\`\`\`${String(node.attrs?.language ?? '')}\n${children.trimEnd()}\n\`\`\`\n\n`;
    case 'blockquote':
      return `${children
        .split('\n')
        .filter(Boolean)
        .map((line) => `> ${line}`)
        .join('\n')}\n\n`;
    case 'rule':
      return '---\n\n';
    case 'mention':
      return `@${String(node.attrs?.text ?? node.attrs?.displayName ?? '')}`;
    case 'inlineCard':
      return String(node.attrs?.url ?? children ?? '');
    default:
      return children;
  }
}

function jiraBody(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  return adfText(value as AdfNode)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Jira Cloud (API v3) expects rich text as ADF, while Server/DC (v2) takes
 * wiki markup strings. Build a minimal ADF document from plain text.
 */
function textToAdf(text: string): unknown {
  const content = text.split(/\r?\n/).map((line) => ({
    type: 'paragraph',
    content: line.trim() ? [{ type: 'text', text: line }] : [],
  }));
  return { type: 'doc', version: 1, content };
}

function bodyFor(config: JiraConfig, text: string): unknown {
  return config.apiVersion === '3' ? textToAdf(text) : text;
}

function findEstimateField(fields: JiraFieldRaw[], config: JiraConfig): string | null {
  const configured = config.estimateField.trim();
  if (configured === 'timetracking') return null;
  if (configured) return configured;
  const exact = fields.find((field) =>
    /^(story points?|story point estimate)$/i.test(field.name ?? ''),
  );
  if (exact?.id) return exact.id;
  return fields.find((field) => /story point/i.test(field.name ?? '') && field.id)?.id ?? null;
}

function findSprintField(fields: JiraFieldRaw[], config: JiraConfig): string | null {
  const configured = config.sprintField.trim();
  if (configured) return configured;
  const exact = fields.find((field) => /^sprint$/i.test(field.name ?? ''));
  if (exact?.id) return exact.id;
  return fields.find((field) => /sprint/i.test(field.name ?? '') && field.id)?.id ?? null;
}

function findDevSummaryField(fields: JiraFieldRaw[]): string | null {
  const byCustom = fields.find(
    (field) =>
      field.schema?.custom ===
        'com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf' &&
      field.id,
  );
  if (byCustom?.id) return byCustom.id;
  const byName = fields.find((field) => /^development$/i.test(field.name ?? '') && field.id);
  return byName?.id ?? null;
}

const fieldCache = new Map<string, { at: number; fields: JiraFieldRaw[] }>();

async function jiraFields(config: JiraConfig): Promise<JiraFieldRaw[]> {
  const cacheKey = JSON.stringify([currentSettingsProfileId(), config.accountId, config.baseUrl]);
  const cached = fieldCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.fields;
  const { data } = await jiraFetch<JiraFieldRaw[]>(
    config,
    `/rest/api/${config.apiVersion}/field`,
  );
  fieldCache.set(cacheKey, { at: Date.now(), fields: data ?? [] });
  return data ?? [];
}

function sprintFromString(value: string): JiraSprintOption | null {
  // Jira Server/DC serialises greenhopper sprints as
  // "com.atlassian.greenhopper.service.sprint.Sprint@1a2b[id=12,name=Sprint 4,state=ACTIVE,...]".
  const id = /(?:^|[[,])id=(\d+)/.exec(value)?.[1];
  if (!id) {
    const plain = value.trim();
    return /^\d+$/.test(plain) ? { id: plain, name: `Sprint ${plain}`, state: null } : null;
  }
  const name = /(?:^|[[,])name=([^,\]]+)/.exec(value)?.[1]?.trim();
  const state = /(?:^|[[,])state=([A-Za-z]+)/.exec(value)?.[1] ?? null;
  return { id, name: name || `Sprint ${id}`, state };
}

function mapSprint(value: unknown): JiraSprintOption | null {
  if (Array.isArray(value)) {
    const options = value.map(mapSprint).filter((item): item is JiraSprintOption => item !== null);
    return options[options.length - 1] ?? null;
  }
  if (typeof value === 'string') return sprintFromString(value);
  if (typeof value === 'number') {
    return { id: String(value), name: `Sprint ${value}`, state: null };
  }
  if (!value || typeof value !== 'object') return null;
  const raw = value as JiraSprintRaw;
  if (raw.id === undefined || raw.id === null) return null;
  return {
    id: String(raw.id),
    name: raw.name ?? `Sprint ${raw.id}`,
    state: raw.state ?? null,
  };
}

function sprintOptions(values: unknown[] | undefined): JiraSprintOption[] {
  const result: JiraSprintOption[] = [];
  const seen = new Set<string>();
  for (const value of values ?? []) {
    const sprint = mapSprint(value);
    if (!sprint || seen.has(sprint.id)) continue;
    seen.add(sprint.id);
    result.push(sprint);
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

function assigneeKey(config: JiraConfig): 'accountId' | 'name' {
  return config.apiVersion === '3' ? 'accountId' : 'name';
}

function userOption(raw: JiraUserRaw, field: 'accountId' | 'name'): JiraUserOption | null {
  const id = field === 'accountId' ? raw.accountId : raw.name ?? raw.key;
  if (!id) return null;
  return {
    id,
    name: raw.displayName ?? raw.name ?? raw.accountId ?? id,
    email: raw.emailAddress ?? null,
  };
}

async function sprintsForProject(
  projectKey: string,
  config: JiraConfig,
): Promise<JiraSprintOption[]> {
  try {
    const { data: boards } = await jiraFetch<{ values?: { id?: string | number }[] }>(
      config,
      `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectKey)}&maxResults=50`,
    );
    const results = await Promise.allSettled(
      (boards.values ?? [])
        .filter((board) => board.id !== undefined)
        .map(async (board) => {
          const { data } = await jiraFetch<{ values?: JiraSprintRaw[] }>(
            config,
            `/rest/agile/1.0/board/${board.id}/sprint?state=active,future&maxResults=50`,
          );
          return sprintOptions(data.values);
        }),
    );
    const merged: JiraSprintOption[] = [];
    const seen = new Set<string>();
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      for (const sprint of result.value) {
        if (seen.has(sprint.id)) continue;
        seen.add(sprint.id);
        merged.push(sprint);
      }
    }
    return merged.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function getJiraIssueDetail(
  rawKey: string,
  accountId?: number | null,
): Promise<JiraIssueDetail> {
  const config = resolveJiraConfig(accountId);
  if (!isConfigured(config)) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
      503,
    );
  }

  const key = issueKey(rawKey);
  const version = config.apiVersion;
  const fields = await jiraFields(config).catch(() => []);
  const estimateField = findEstimateField(fields, config);
  const sprintField = findSprintField(fields, config);
  const devField = findDevSummaryField(fields);
  const requestedFields = [
    'summary',
    'status',
    'priority',
    'issuetype',
    'project',
    'assignee',
    'reporter',
    'updated',
    'created',
    'duedate',
    'description',
    'labels',
    'components',
    'timetracking',
    ...(estimateField ? [estimateField] : []),
    ...(sprintField ? [sprintField] : []),
    ...(devField ? [devField] : []),
  ];

  const [{ data: rawIssue }, commentsResult, remotePrLinks] = await Promise.all([
    jiraFetch<JiraRawIssue>(
      config,
      `/rest/api/${version}/issue/${encodeURIComponent(key)}?fields=${requestedFields.join(',')}`,
    ),
    jiraFetch<JiraCommentsResponse>(
      config,
      `/rest/api/${version}/issue/${encodeURIComponent(key)}/comment?maxResults=100&orderBy=-created`,
    ).catch(() => ({ data: { comments: [] } as JiraCommentsResponse })),
    fetchJiraRemotePrLinks(key, config),
  ]);

  const devApps = devField ? parseDevSummaryPrApps(rawIssue.fields?.[devField]) : [];
  const devPrs =
    rawIssue.id && (devApps.length > 0 || !devField)
      ? await fetchJiraDevPullRequests(rawIssue.id, devApps, config)
      : [];
  const pullRequests = mergeJiraPullRequests([devPrs, remotePrLinks]);

  const base = mapIssue(rawIssue, config);
  const rawFields = (rawIssue.fields ?? {}) as Record<string, unknown>;
  const projectKey = rawIssue.fields?.project?.key ?? base.project;
  const editMeta = await jiraFetch<JiraEditMeta>(
    config,
    `/rest/api/${version}/issue/${encodeURIComponent(key)}/editmeta`,
  )
    .then((result) => result.data)
    .catch(() => null);

  let sprints = sprintField
    ? sprintOptions(editMeta?.fields?.[sprintField]?.allowedValues)
    : [];
  if (sprintField && sprints.length === 0) {
    sprints = await sprintsForProject(projectKey, config);
  }

  const currentSprint = sprintField ? mapSprint(rawFields[sprintField]) : null;
  if (currentSprint && !sprints.some((sprint) => sprint.id === currentSprint.id)) {
    sprints = [currentSprint, ...sprints];
  }

  const fieldKey = assigneeKey(config);
  const userQuery =
    version === '3'
      ? `issueKey=${encodeURIComponent(key)}`
      : `project=${encodeURIComponent(projectKey)}`;
  const rawUsers = await jiraFetch<JiraUserRaw[]>(
    config,
    `/rest/api/${version}/user/assignable/search?${userQuery}&maxResults=100`,
  )
    .then((result) => result.data)
    .catch(() => []);
  const assignees = rawUsers
    .map((user) => userOption(user, fieldKey))
    .filter((user): user is JiraUserOption => user !== null);

  const rawAssignee = rawFields.assignee as JiraUserRaw | null | undefined;
  const currentAssignee = rawAssignee ? userOption(rawAssignee, fieldKey) : null;
  if (currentAssignee && !assignees.some((user) => user.id === currentAssignee.id)) {
    assignees.unshift(currentAssignee);
  }

  const timetracking = rawFields.timetracking as
    | { originalEstimate?: string; remainingEstimate?: string }
    | undefined;
  let estimateKind: 'points' | 'time' | null = null;
  let estimate: number | string | null = null;
  if (estimateField) {
    estimateKind = 'points';
    const value = rawFields[estimateField];
    if (typeof value === 'number') estimate = value;
    else if (value !== null && value !== undefined && value !== '') {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) estimate = parsed;
    }
  } else if (timetracking || editMeta?.fields?.timetracking) {
    estimateKind = 'time';
    estimate = timetracking?.originalEstimate ?? timetracking?.remainingEstimate ?? null;
  }

  const comments = (commentsResult.data.comments ?? []).map((comment) => ({
    id: String(comment.id ?? ''),
    author: comment.author?.displayName ?? '—',
    body: wikiToMarkdown(jiraBody(comment.body)),
    created: comment.created ?? '',
    updated: comment.updated ?? '',
  }));

  return {
    ...base,
    ...(pullRequests.length > 0 ? { pullRequests } : {}),
    description: wikiToMarkdown(jiraBody(rawFields.description)),
    estimate,
    estimateKind,
    estimateField,
    sprint: currentSprint,
    sprintField,
    assigneeId: currentAssignee?.id ?? null,
    assigneeField: fieldKey,
    comments,
    sprints,
    assignees,
    editable: {
      estimate: Boolean(
        estimateField ? editMeta?.fields?.[estimateField] : editMeta?.fields?.timetracking,
      ),
      sprint: Boolean(sprintField && editMeta?.fields?.[sprintField]),
      assignee: Boolean(editMeta?.fields?.assignee),
    },
  };
}

export async function updateJiraIssue(
  rawKey: string,
  raw: Record<string, unknown>,
  accountId?: number | null,
): Promise<JiraIssueDetail> {
  const config = resolveJiraConfig(accountId);
  if (!isConfigured(config)) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
      503,
    );
  }

  const key = issueKey(rawKey);
  const version = config.apiVersion;
  const fields = await jiraFields(config).catch(() => []);
  const estimateField = findEstimateField(fields, config);
  const sprintField = findSprintField(fields, config);
  const update: Record<string, unknown> = {};

  if (Object.prototype.hasOwnProperty.call(raw, 'assigneeId')) {
    const value = raw.assigneeId;
    const id = value === null || value === undefined ? '' : String(value).trim();
    update.assignee = id ? { [assigneeKey(config)]: id } : null;
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'estimate')) {
    const value = raw.estimate;
    if (estimateField) {
      if (value === null || value === undefined || value === '') {
        update[estimateField] = null;
      } else {
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) {
          throw new JiraError('Estimate must be a number.', 400);
        }
        update[estimateField] = parsed;
      }
    } else {
      update.timetracking = {
        originalEstimate:
          value === null || value === undefined || value === '' ? null : String(value),
      };
    }
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'description')) {
    const value = raw.description;
    const text = value === null || value === undefined ? '' : String(value);
    update.description = bodyFor(config, version === '3' ? text : markdownToWiki(text));
  }

  if (Object.prototype.hasOwnProperty.call(raw, 'sprintId')) {
    if (!sprintField) {
      throw new JiraError('This Jira instance has no editable sprint field.', 400);
    }
    const value = raw.sprintId;
    const id = value === null || value === undefined ? '' : String(value).trim();
    if (!id) {
      update[sprintField] = null;
    } else {
      const parsed = Number(id);
      if (!Number.isFinite(parsed)) {
        throw new JiraError('Invalid sprint ID.', 400);
      }
      update[sprintField] = parsed;
    }
  }

  if (Object.keys(update).length > 0) {
    await jiraFetch<unknown>(
      config,
      `/rest/api/${version}/issue/${encodeURIComponent(key)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ fields: update }),
      },
    );
  }

  return getJiraIssueDetail(key, accountId);
}

export async function addJiraComment(
  rawKey: string,
  rawBody: unknown,
  accountId?: number | null,
): Promise<JiraComment> {
  const config = resolveJiraConfig(accountId);
  if (!isConfigured(config)) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud), or add a Jira account in Settings.',
      503,
    );
  }

  const text = String(rawBody ?? '').trim();
  if (!text) throw new JiraError('The comment cannot be empty.', 400);

  const key = issueKey(rawKey);
  const { data } = await jiraFetch<{
    id?: string;
    author?: JiraUserRaw;
    body?: unknown;
    created?: string;
    updated?: string;
  }>(config, `/rest/api/${config.apiVersion}/issue/${encodeURIComponent(key)}/comment`, {
    method: 'POST',
    body: JSON.stringify({
      body: bodyFor(config, config.apiVersion === '3' ? text : markdownToWiki(text)),
    }),
  });

  return {
    id: String(data.id ?? ''),
    author: data.author?.displayName ?? '—',
    body: wikiToMarkdown(jiraBody(data.body) || text),
    created: data.created ?? '',
    updated: data.updated ?? '',
  };
}

function mergeIssues(primary: JiraIssue[], secondary: JiraIssue[]): JiraIssue[] {
  if (secondary.length === 0) return primary;
  const seen = new Set(primary.map((issue) => issue.key));
  const merged = [...primary];
  for (const issue of secondary) {
    if (seen.has(issue.key)) continue;
    seen.add(issue.key);
    merged.push(issue);
  }
  return merged;
}

export async function getJiraOverview(
  accountId?: number | null,
  options?: { includeClosed?: boolean },
): Promise<JiraOverview> {
  let config: JiraConfig;
  try {
    config = resolveJiraConfig(accountId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not resolve the Jira account';
    return { assigned: [], reported: [], errors: { assigned: message, reported: message } };
  }
  if (!isConfigured(config)) {
    return {
      assigned: [],
      reported: [],
      errors: {
        assigned: 'JIRA_BASE_URL and JIRA_API_TOKEN are missing.',
        reported: 'JIRA_BASE_URL and JIRA_API_TOKEN are missing.',
      },
    };
  }

  const includeClosed = Boolean(options?.includeClosed);
  const fields = await jiraFields(config).catch(() => []);
  const devField = findDevSummaryField(fields);
  const [assigned, reported, assignedClosed, reportedClosed] = await Promise.allSettled([
    searchIssues('assigned', config, 'open', devField),
    searchIssues('reported', config, 'open', devField),
    includeClosed ? searchIssues('assigned', config, 'closed', devField) : Promise.resolve([]),
    includeClosed ? searchIssues('reported', config, 'closed', devField) : Promise.resolve([]),
  ]);

  const openAssigned = assigned.status === 'fulfilled' ? assigned.value : [];
  const doneAssigned = assignedClosed.status === 'fulfilled' ? assignedClosed.value : [];
  const openReported = reported.status === 'fulfilled' ? reported.value : [];
  const doneReported = reportedClosed.status === 'fulfilled' ? reportedClosed.value : [];

  return {
    assigned: mergeIssues(openAssigned, doneAssigned),
    reported: mergeIssues(openReported, doneReported),
    errors: {
      ...(assigned.status === 'rejected'
        ? { assigned: assigned.reason instanceof Error ? assigned.reason.message : String(assigned.reason) }
        : {}),
      ...(reported.status === 'rejected'
        ? { reported: reported.reason instanceof Error ? reported.reason.message : String(reported.reason) }
        : {}),
    },
  };
}
