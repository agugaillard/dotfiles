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

export async function getJiraTransitions(rawKey: string): Promise<JiraTransitions> {
  if (!isConfigured()) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud).',
      503,
    );
  }

  const key = issueKey(rawKey);
  const { data } = await jiraFetch<JiraTransitionsResponse>(
    `/rest/api/${apiVersion()}/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`,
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
): Promise<{ ok: true; key: string; transition: JiraTransition }> {
  if (!isConfigured()) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud).',
      503,
    );
  }

  const key = issueKey(rawKey);
  const transitionId = String(raw.transitionId ?? '').trim();
  if (!transitionId) throw new JiraError('Transition ID is required.', 400);

  const available = await getJiraTransitions(key);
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
    `/rest/api/${apiVersion()}/issue/${encodeURIComponent(key)}/transitions`,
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

function configuredField(name: string): string | null {
  return process.env[name]?.trim() || null;
}

function findEstimateField(fields: JiraFieldRaw[]): string | null {
  const configured = configuredField('JIRA_ESTIMATE_FIELD');
  if (configured === 'timetracking') return null;
  if (configured) return configured;
  const exact = fields.find((field) =>
    /^(story points?|story point estimate)$/i.test(field.name ?? ''),
  );
  if (exact?.id) return exact.id;
  return fields.find((field) => /story point/i.test(field.name ?? '') && field.id)?.id ?? null;
}

function findSprintField(fields: JiraFieldRaw[]): string | null {
  const configured = configuredField('JIRA_SPRINT_FIELD');
  if (configured) return configured;
  const exact = fields.find((field) => /^sprint$/i.test(field.name ?? ''));
  if (exact?.id) return exact.id;
  return fields.find((field) => /sprint/i.test(field.name ?? '') && field.id)?.id ?? null;
}

let fieldCache: { at: number; fields: JiraFieldRaw[] } | null = null;

async function jiraFields(): Promise<JiraFieldRaw[]> {
  if (fieldCache && Date.now() - fieldCache.at < 5 * 60_000) return fieldCache.fields;
  const { data } = await jiraFetch<JiraFieldRaw[]>(`/rest/api/${apiVersion()}/field`);
  fieldCache = { at: Date.now(), fields: data ?? [] };
  return fieldCache.fields;
}

function mapSprint(value: unknown): JiraSprintOption | null {
  if (Array.isArray(value)) {
    const options = value.map(mapSprint).filter((item): item is JiraSprintOption => item !== null);
    return options[options.length - 1] ?? null;
  }
  if (typeof value === 'number' || typeof value === 'string') {
    const id = String(value).trim();
    return id ? { id, name: `Sprint ${id}`, state: null } : null;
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

function assigneeKey(): 'accountId' | 'name' {
  return apiVersion() === '3' ? 'accountId' : 'name';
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

async function sprintsForProject(projectKey: string): Promise<JiraSprintOption[]> {
  try {
    const { data: boards } = await jiraFetch<{ values?: { id?: string | number }[] }>(
      `/rest/agile/1.0/board?projectKeyOrId=${encodeURIComponent(projectKey)}&maxResults=50`,
    );
    const results = await Promise.allSettled(
      (boards.values ?? [])
        .filter((board) => board.id !== undefined)
        .map(async (board) => {
          const { data } = await jiraFetch<{ values?: JiraSprintRaw[] }>(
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

export async function getJiraIssueDetail(rawKey: string): Promise<JiraIssueDetail> {
  if (!isConfigured()) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud).',
      503,
    );
  }

  const key = issueKey(rawKey);
  const version = apiVersion();
  const fields = await jiraFields().catch(() => []);
  const estimateField = findEstimateField(fields);
  const sprintField = findSprintField(fields);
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
  ];

  const [{ data: rawIssue }, commentsResult] = await Promise.all([
    jiraFetch<JiraRawIssue>(
      `/rest/api/${version}/issue/${encodeURIComponent(key)}?fields=${requestedFields.join(',')}`,
    ),
    jiraFetch<JiraCommentsResponse>(
      `/rest/api/${version}/issue/${encodeURIComponent(key)}/comment?maxResults=100&orderBy=-created`,
    ).catch(() => ({ data: { comments: [] } as JiraCommentsResponse })),
  ]);

  const base = mapIssue(rawIssue);
  const rawFields = (rawIssue.fields ?? {}) as Record<string, unknown>;
  const projectKey = rawIssue.fields?.project?.key ?? base.project;
  const editMeta = await jiraFetch<JiraEditMeta>(
    `/rest/api/${version}/issue/${encodeURIComponent(key)}/editmeta`,
  )
    .then((result) => result.data)
    .catch(() => null);

  let sprints = sprintField
    ? sprintOptions(editMeta?.fields?.[sprintField]?.allowedValues)
    : [];
  if (sprintField && sprints.length === 0) sprints = await sprintsForProject(projectKey);

  const currentSprint = sprintField ? mapSprint(rawFields[sprintField]) : null;
  if (currentSprint && !sprints.some((sprint) => sprint.id === currentSprint.id)) {
    sprints = [currentSprint, ...sprints];
  }

  const fieldKey = assigneeKey();
  const userQuery =
    version === '3'
      ? `issueKey=${encodeURIComponent(key)}`
      : `project=${encodeURIComponent(projectKey)}`;
  const rawUsers = await jiraFetch<JiraUserRaw[]>(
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
    body: jiraBody(comment.body),
    created: comment.created ?? '',
    updated: comment.updated ?? '',
  }));

  return {
    ...base,
    description: jiraBody(rawFields.description),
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
): Promise<JiraIssueDetail> {
  if (!isConfigured()) {
    throw new JiraError(
      'Missing Jira credentials. Configure JIRA_BASE_URL and JIRA_API_TOKEN (and JIRA_EMAIL if using Jira Cloud).',
      503,
    );
  }

  const key = issueKey(rawKey);
  const version = apiVersion();
  const fields = await jiraFields().catch(() => []);
  const estimateField = findEstimateField(fields);
  const sprintField = findSprintField(fields);
  const update: Record<string, unknown> = {};

  if (Object.prototype.hasOwnProperty.call(raw, 'assigneeId')) {
    const value = raw.assigneeId;
    const id = value === null || value === undefined ? '' : String(value).trim();
    update.assignee = id ? { [assigneeKey()]: id } : null;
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
    await jiraFetch<unknown>(`/rest/api/${version}/issue/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ fields: update }),
    });
  }

  return getJiraIssueDetail(key);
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
