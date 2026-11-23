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
};

export type JiraOverview = {
  assigned: JiraIssue[];
  reported: JiraIssue[];
  errors: {
    assigned?: string;
    reported?: string;
  };
};

export class JiraError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
  }
}

function baseUrl(): string {
  return (process.env.JIRA_BASE_URL ?? '').replace(/\/+$/, '');
}

function token(): string {
  return process.env.JIRA_API_TOKEN ?? process.env.JIRA_TOKEN ?? '';
}

function email(): string {
  return process.env.JIRA_EMAIL ?? '';
}

function apiVersion(): string {
  return (process.env.JIRA_API_VERSION ?? '3').replace(/[^0-9]/g, '') || '3';
}

export function isConfigured(): boolean {
  return Boolean(baseUrl() && token());
}

function configuredProjects(): string[] {
  return (process.env.JIRA_PROJECTS ?? '')
    .split(',')
    .map((project) => project.trim())
    .filter(Boolean);
}

function authHeader(): string {
  const mail = email();
  if (mail) {
    return `Basic ${Buffer.from(`${mail}:${token()}`).toString('base64')}`;
  }
  return `Bearer ${token()}`;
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
  path: string,
  init?: RequestInit,
): Promise<{ data: T; response: Response }> {
  const url = `${baseUrl()}${path}`;
  const headers = new Headers(init?.headers);
  headers.set('Authorization', authHeader());
  headers.set('Accept', 'application/json');
  if (init?.body) headers.set('Content-Type', 'application/json');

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
    let message = errorDetail(payload) ?? `${response.status} ${response.statusText}`;
    if (response.status === 401) {
      message =
        'Jira rejected the credentials. Check JIRA_EMAIL / JIRA_API_TOKEN and that the token is still valid.';
    } else if (response.status === 403) {
      message = 'The Jira token does not have permission for this operation.';
    } else if (response.status === 404) {
      message = 'Could not find the Jira API. Check JIRA_BASE_URL and JIRA_API_VERSION.';
    } else if (response.status === 429) {
      const retry = response.headers.get('retry-after');
      message = `Jira rate limited the requests (429).${retry ? ` Retry in ${retry}s.` : ''}`;
    }
    throw new JiraError(message, response.status);
  }

  return { data: payload as T, response };
}

export async function getJiraStatus(): Promise<JiraStatus> {
  const base: JiraStatus = {
    configured: isConfigured(),
    reachable: false,
    name: null,
    email: null,
    accountId: null,
    baseUrl: baseUrl() || null,
    auth: email() ? 'basic' : token() ? 'bearer' : null,
    projects: configuredProjects(),
  };

  if (!base.configured) {
    return {
      ...base,
      error:
        'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud).',
    };
  }

  try {
    const { data } = await jiraFetch<{
      displayName?: string;
      emailAddress?: string;
      accountId?: string;
    }>(`/rest/api/${apiVersion()}/myself`);
    return {
      ...base,
      reachable: true,
      name: data.displayName ?? null,
      email: data.emailAddress ?? email() ?? null,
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
  };
};

type JiraSearchResponse = {
  issues?: JiraRawIssue[];
  total?: number;
  nextPageToken?: string;
  isLast?: boolean;
};

function issueUrl(key: string): string {
  return `${baseUrl()}/browse/${key}`;
}

function mapIssue(issue: JiraRawIssue): JiraIssue {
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
    url: issueUrl(issue.key),
  };
}

function jqlFor(kind: 'assigned' | 'reported'): string {
  const projects = configuredProjects();
  const projectFilter = projects.length > 0 ? ` AND project IN (${projects.join(', ')})` : '';
  const extra = (process.env.JIRA_JQL_FILTER ?? '').trim();
  const extraFilter = extra ? ` AND (${extra})` : '';
  const who = kind === 'assigned' ? 'assignee' : 'reporter';
  return `${who} = currentUser() AND statusCategory != Done${projectFilter}${extraFilter} ORDER BY updated DESC`;
}

async function searchIssues(kind: 'assigned' | 'reported'): Promise<JiraIssue[]> {
  const body = JSON.stringify({
    jql: jqlFor(kind),
    maxResults: 50,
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
    ],
  });

  const version = apiVersion();
  const candidates =
    version === '3'
      ? [`/rest/api/3/search/jql`, `/rest/api/3/search`]
      : [`/rest/api/${version}/search`];

  let lastError: unknown;
  for (const path of candidates) {
    try {
      const { data } = await jiraFetch<JiraSearchResponse>(path, { method: 'POST', body });
      return (data.issues ?? []).map(mapIssue);
    } catch (err) {
      lastError = err;
      if (err instanceof JiraError && (err.status === 404 || err.status === 410)) continue;
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new JiraError('Could not search Jira issues');
}

export async function getJiraOverview(): Promise<JiraOverview> {
  if (!isConfigured()) {
    return {
      assigned: [],
      reported: [],
      errors: {
        assigned: 'JIRA_BASE_URL and JIRA_API_TOKEN are missing.',
        reported: 'JIRA_BASE_URL and JIRA_API_TOKEN are missing.',
      },
    };
  }

  const [assigned, reported] = await Promise.allSettled([
    searchIssues('assigned'),
    searchIssues('reported'),
  ]);

  return {
    assigned: assigned.status === 'fulfilled' ? assigned.value : [],
    reported: reported.status === 'fulfilled' ? reported.value : [],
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
