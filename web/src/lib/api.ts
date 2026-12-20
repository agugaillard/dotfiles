import {
  ADMIN_PROFILE_ID,
  activeProfileId,
  readAdminWriteProfileId,
} from './profile';

export type XjCliStatus = {
  installed: boolean;
  path: string;
  directory: string;
  inPath: boolean;
  sourceAvailable: boolean;
};

export type SettingsProfile = {
  id: number;
  name: string;
  color: string | null;
  isWork: boolean;
  isAdmin?: boolean;
};

export type NotificationScope = 'global' | 'profile';
export type NotificationTone = 'info' | 'warn' | 'danger' | 'ok';

export type NotificationItem = {
  id: string;
  scope: NotificationScope;
  source: { en: string; es: string };
  tone: NotificationTone;
  icon: string;
  title: { en: string; es: string };
  body: { en: string; es: string };
  href: string;
  createdAt: string;
  read: boolean;
};

export type Health = {
  ok: boolean;
  name: string;
  uptimeSeconds: number;
  node: string;
};

export type Stats = {
  host: string;
  platform: string;
  cpus: number;
  load1: number;
  loadPercent: number;
  memory: { total: number; free: number; usedPercent: number };
  disk: { total: number; free: number; usedPercent: number } | null;
  uptimeSeconds: number;
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-XJ-Profile', String(activeProfileId));
  const method = (init?.method ?? 'GET').toUpperCase();
  if (
    activeProfileId === ADMIN_PROFILE_ID &&
    method !== 'GET' &&
    method !== 'HEAD'
  ) {
    headers.set('X-XJ-Write-Profile', String(readAdminWriteProfileId()));
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let body: unknown = null;
  if (text.trim()) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      const html = text.trimStart().startsWith('<');
      throw new Error(
        html
          ? `The API returned HTML instead of JSON (HTTP ${res.status}). Restart the backend so it serves the latest routes.`
          : `Could not parse the API response (HTTP ${res.status}).`,
      );
    }
  }
  if (!res.ok) {
    const detail =
      body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
        ? String((body as { error: string }).error)
        : `${res.status} ${res.statusText}`;
    throw new Error(detail);
  }
  return body as T;
}

async function getJson<T>(url: string): Promise<T> {
  return requestJson<T>(url);
}

function sendJson<T>(
  url: string,
  method: 'POST' | 'PATCH' | 'PUT',
  body: unknown,
): Promise<T> {
  return requestJson<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

function repoPath(repo: string): string {
  const [owner, name] = repo.split('/');
  return `${encodeURIComponent(owner ?? '')}/${encodeURIComponent(name ?? '')}`;
}

function reviewPath(repo: string, number: number): string {
  return `/api/github/reviews/${repoPath(repo)}/${number}`;
}

/** PR label without the organization, e.g. "ia-api#205". */
export function pullRequestLabel(repo: string, number: number): string {
  return `${repo.split('/').pop() ?? repo}#${number}`;
}

export type KubeContext = { name: string; cluster: string; namespace?: string };

export type KubeStatus = {
  configured: boolean;
  reachable: boolean;
  context: string | null;
  cluster: string | null;
  server: string | null;
  version: string | null;
  contexts: KubeContext[];
  awsProfile?: string | null;
  awsRegion?: string | null;
  refreshMode: 'aws-eks' | 'custom' | 'none';
  error?: string;
};

export type PodContainer = {
  name: string;
  image: string;
  ready: boolean;
  restarts: number;
  state: string;
};

export type Pod = {
  name: string;
  namespace: string;
  phase: string;
  status: string;
  ready: string;
  restarts: number;
  node: string | null;
  ageSeconds: number;
  containers: PodContainer[];
};

export type Deployment = {
  name: string;
  namespace: string;
  ready: string;
  readyCount: number;
  replicas: number;
  updated: number;
  available: number;
  ageSeconds: number;
  images: string[];
};

export type AuthenticatorKey = {
  id: number;
  issuer: string;
  account: string;
  secret: string;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  digits: number;
  period: number;
  createdAt: string;
};

export type AppSettings = {
  terminalEnabled: 'auto' | 'true' | 'false';
  tasksEnabled: boolean;
  tableEnabled: boolean;
  awsRegion: string;
  awsProfileFilters: string;
  k8sConfigPath: string;
  k8sContext: string;
  opencodePort: number;
  opencodeModel: string;
  opencodeGuidePrompt: string;
  opencodeAiPrompt: string;
  opencodeBasicPrompt: string;
  opencodeHomePrompt: string;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
  orcaRecentChatsLimit: number;
  sidebarHiddenItems: string;
};

export type OpenCodeModels = {
  models: string[];
  error?: string;
};

export type OpenCodeChatResult = {
  sessionId: string | null;
  text: string;
  error?: string;
};

export type IntegrationKind = 'github' | 'jira' | 'k8s';

export type IntegrationAccount = {
  id: number;
  kind: IntegrationKind;
  name: string;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type KubeTunnel = {
  id: string;
  accountId: number | null;
  context: string;
  namespace: string;
  kind: 'pod' | 'service' | 'deployment';
  target: string;
  remotePort: number;
  localPort: number;
  status: 'starting' | 'running' | 'error';
  clients: number;
  startedAt: string;
  lastError?: string;
};

export type KubeLogRecording = {
  id: string;
  accountId: number | null;
  context: string;
  namespace: string;
  pod: string;
  container: string;
  filePath: string;
  status: 'recording' | 'stopped' | 'error';
  startedAt: string;
  stoppedAt: string | null;
  bytes: number;
  lastError?: string;
};

export type KubeEvent = {
  name: string;
  namespace: string;
  type: string;
  reason: string;
  message: string;
  object: string;
  ageSeconds: number;
};

export type KubeSecret = {
  name: string;
  namespace: string;
  type: string;
  keys: string[];
  ageSeconds: number;
};

export type KubeSecretDetail = KubeSecret & {
  data: { key: string; value: string }[];
};

export type AwsStatus = {
  configured: boolean;
  reachable: boolean;
  profile: string | null;
  account: string | null;
  arn: string | null;
  userId: string | null;
  region: string;
  regions: string[];
  profiles: string[];
  error?: string;
};

export type AwsInstance = {
  id: string;
  name: string | null;
  type: string;
  state: string;
  az: string;
  privateIp: string | null;
  publicIp: string | null;
  launchTime: string | null;
};

export type AwsBucket = { name: string; createdAt: string | null };

export type AwsLambda = {
  name: string;
  runtime: string;
  memorySize: number;
  timeout: number;
  codeSize: number;
  lastModified: string | null;
};

export type AwsAlarm = {
  name: string;
  state: string;
  metric: string;
  namespace: string;
  threshold: number | null;
  comparison: string;
  updatedAt: string | null;
};

export type AwsSection<T> = { items: T[]; error?: string };

export type AwsResources = {
  profile: string | null;
  region: string;
  ec2: AwsSection<AwsInstance>;
  s3: AwsSection<AwsBucket>;
  lambda: AwsSection<AwsLambda>;
  alarms: AwsSection<AwsAlarm>;
};

export type GithubRate = { remaining: number; limit: number; resetAt: string | null };

export type GithubStatus = {
  configured: boolean;
  reachable: boolean;
  login: string | null;
  name: string | null;
  avatarUrl: string | null;
  scopes: string[];
  repos: string[];
  rate: GithubRate | null;
  error?: string;
};

export type GithubPullRequest = {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  author: string;
  headRefName?: string | null;
  isDraft: boolean;
  reviewDecision: string | null;
  approvedBy: string[];
  checks: string | null;
  state: string;
  merged: boolean;
  updatedAt: string;
};

export type GithubRun = {
  id: number;
  name: string;
  title: string;
  repo: string;
  branch: string;
  event: string;
  status: string;
  conclusion: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
};

export type GithubOverview = {
  repos: string[];
  pullRequests: GithubPullRequest[];
  counts: { review: number; mine: number };
  runs: GithubRun[];
  rate: GithubRate | null;
  errors: { pullRequests?: string; runs?: string };
};

export type GithubPullRequestFile = {
  filename: string;
  previousFilename: string | null;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch: string | null;
  blobUrl: string | null;
};

export type GithubReviewWorkspace = {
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

export type GithubPullRequestReview = {
  repo: string;
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  state: string;
  draft: boolean;
  createdAt: string;
  updatedAt: string;
  baseRef: string;
  headRef: string;
  baseSha: string;
  headSha: string;
  commits: number;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: GithubPullRequestFile[];
  truncated: boolean;
  workspace?: GithubReviewWorkspace | null;
};

export type GithubReviewDocumentKind = 'guide' | 'ai';

export type GithubReviewDocument = {
  id: number;
  repo: string;
  prNumber: number;
  kind: GithubReviewDocumentKind;
  headSha: string;
  content: string;
  createdAt: string;
  updatedAt: string;
};

export type GithubReviewJob = {
  status: 'running' | 'done' | 'error';
  startedAt: string;
  finishedAt?: string;
  error?: string;
};

export type GithubReviewHiddenHunk = {
  file: string;
  hunk: number;
  reason: string;
};

export type GithubReviewHidden = {
  files: string[];
  hunks: GithubReviewHiddenHunk[];
};

export type GithubReviewBasic = {
  id: number;
  repo: string;
  prNumber: number;
  summary: string;
  hidden: GithubReviewHidden;
  headSha: string;
  createdAt: string;
  updatedAt: string;
};

export type GithubReviewComment = {
  id: number;
  repo: string;
  prNumber: number;
  body: string;
  answer: string;
  filePath: string;
  lineNumber: number | null;
  side: 'new' | 'old' | null;
  lineText: string;
  diffHunk: string;
  createdAt: string;
  answeredAt: string | null;
};

export type GithubReviewCommentInput = {
  body: string;
  filePath?: string;
  lineNumber?: number;
  side?: 'new' | 'old';
  lineText?: string;
  diffHunk?: string;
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

export type JiraOverview = {
  assigned: JiraIssue[];
  reported: JiraIssue[];
  errors: { assigned?: string; reported?: string };
};

export type HomeTicketState =
  | 'in_progress'
  | 'implementation_done'
  | 'pr_draft'
  | 'pr_ready'
  | 'merged';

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
  editable: { estimate: boolean; sprint: boolean; assignee: boolean };
};

export type HttpHeader = { key: string; value: string };

export type HttpEnvVariable = {
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
};

export type HttpEnvironment = {
  id: number;
  name: string;
  variables: HttpEnvVariable[];
  createdAt: string;
  updatedAt: string;
};

export type RedisConnection = {
  id: number;
  name: string;
  host: string;
  port: number;
  db: number;
  username: string | null;
  tls: boolean;
  readOnly: boolean;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};

export type RedisConnectionInput = {
  name: string;
  host: string;
  port?: number;
  db?: number;
  username?: string;
  password?: string;
  tls?: boolean;
  readOnly?: boolean;
};

export type RedisCommandResult = {
  command: string;
  args: string[];
  result: unknown;
  elapsedMs: number;
  mutated: boolean;
};

export type RedisServerInfo = {
  connectionId: number;
  label: string;
  target: string;
  db: number;
  version: string | null;
  mode: string | null;
  uptimeSeconds: number | null;
  connectedClients: number | null;
  usedMemory: number | null;
  usedMemoryHuman: string | null;
  dbSize: number;
  keyspace: Record<string, string>;
  latencyMs: number;
};

export type RedisKeySummary = {
  key: string;
  type: string;
  ttl: number;
};

export type RedisScanResult = {
  cursor: string;
  keys: RedisKeySummary[];
  elapsedMs: number;
};

export type RedisKeyDetail = {
  key: string;
  type: string;
  ttl: number;
  memoryBytes: number | null;
  length: number | null;
  truncated: boolean;
  value:
    | string
    | string[]
    | { field: string; value: string }[]
    | { member: string; score: string }[]
    | { id: string; fields: { key: string; value: string }[] }[];
};

export type ServiceCommand = {
  label: string;
  command: string;
};

export type ServiceCatalogItem = {
  id: number;
  name: string;
  description: string;
  environment: string;
  owner: string;
  repoUrl: string;
  localPath: string;
  prodUrl: string;
  stagingUrl: string;
  docsUrl: string;
  logsUrl: string;
  metricsUrl: string;
  alertsUrl: string;
  commands: ServiceCommand[];
  tags: string[];
  notes: string;
  dashboards: TaskDashboard[];
  createdAt: string;
  updatedAt: string;
};

export type ServiceCatalogInput = {
  name: string;
  description?: string;
  environment?: string;
  owner?: string;
  repoUrl?: string;
  localPath?: string;
  prodUrl?: string;
  stagingUrl?: string;
  docsUrl?: string;
  logsUrl?: string;
  metricsUrl?: string;
  alertsUrl?: string;
  commands?: ServiceCommand[];
  tags?: string[];
  notes?: string;
  dashboards?: TaskDashboard[];
};

export type GlobalSearchIndex = {
  notes: ScratchpadNote[];
  httpRequests: SavedHttpRequestSummary[];
  sqlQueries: SavedSqlQuerySummary[];
  services: {
    id: number;
    name: string;
    description: string;
    owner: string;
    tags: string[];
    localPath: string;
    prodUrl: string;
    repoUrl: string;
  }[];
  sqlConnections: { id: number; name: string; driver: DbDriver }[];
  redisConnections: { id: number; name: string; host: string; port: number; db: number }[];
};

export type DockerPort = {
  privatePort: number;
  publicPort: number | null;
  type: string;
  hostIp: string | null;
};

export type DockerMount = {
  type: string;
  name: string;
  source: string;
  destination: string;
  readWrite: boolean;
};

export type DockerContainer = {
  id: string;
  name: string;
  image: string;
  command: string;
  state: string;
  status: string;
  health: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  ports: DockerPort[];
  composeProject: string | null;
  composeService: string | null;
  composeWorkingDir: string | null;
  composeConfigFiles: string[];
  labels: Record<string, string>;
  env: string[];
  mounts: DockerMount[];
  networks: string[];
};

export type DockerImage = {
  id: string;
  repository: string;
  tag: string;
  digest: string | null;
  size: string;
  createdAt: string;
  createdSince: string;
  containers: number;
};

export type DockerVolume = {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  labels: Record<string, string>;
  containers: number;
};

export type DockerStats = {
  cpuPercent: number | null;
  memoryUsage: string | null;
  memoryPercent: number | null;
  netIO: string | null;
  blockIO: string | null;
  pids: number | null;
};

export type DockerComposeService = {
  name: string;
  containers: number;
  running: number;
  state: 'running' | 'partial' | 'stopped';
};

export type DockerComposeProject = {
  name: string;
  workingDir: string | null;
  configFiles: string[];
  services: DockerComposeService[];
  containers: number;
  running: number;
  state: 'running' | 'partial' | 'stopped';
};

export type DockerStatus = {
  available: boolean;
  running: boolean;
  version: string | null;
  composeVersion: string | null;
  context: string | null;
  host: string | null;
  rootDir: string | null;
  containers: number;
  runningContainers: number;
  images: number;
  volumes: number;
  error?: string;
};

export type DockerBulkAction = 'pruneContainers' | 'pruneImages' | 'pruneVolumes';

export type DockerBulkResult = {
  ok: true;
  action: DockerBulkAction;
  count: number;
  output?: string;
};

export type DockerOverview = {
  containers: DockerContainer[];
  projects: DockerComposeProject[];
  images: DockerImage[];
  volumes: DockerVolume[];
  stats: Record<string, DockerStats>;
  totals: {
    containers: number;
    running: number;
    paused: number;
    stopped: number;
    unhealthy: number;
    projects: number;
    images: number;
    volumes: number;
  };
  errors: { stats?: string; images?: string; volumes?: string };
};

export type HttpFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedHttpRequestSummary = {
  id: number;
  name: string;
  method: string;
  url: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedHttpRequest = SavedHttpRequestSummary & {
  headers: HttpHeader[];
  body: string;
  createdAt: string;
};

export type HttpSendResult = {
  status: number;
  statusText: string;
  url: string;
  finalUrl: string;
  headers: HttpHeader[];
  body: string;
  contentType: string;
  size: number;
  truncated: boolean;
  durationMs: number;
};

export type DbDriver = 'postgres' | 'mysql' | 'sqlite';

export type DbConnection = {
  id: number;
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  ssl: boolean;
  filePath: string | null;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};

export type DbConnectionInput = {
  name: string;
  driver: DbDriver;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  ssl?: boolean;
  filePath?: string;
};

export type StorageInfo = {
  databasePath: string;
  connections: number;
  redisConnections?: number;
  services?: number;
  httpEnvironments?: number;
};

export type TerminalStatus = {
  enabled: boolean;
  shell: string;
  cwd: string;
  host: string;
  loopback: boolean;
  maxSessions: number;
  idleMinutes: number;
  activeSessions: number;
};

export type SqliteColumn = { name: string; type: string };

export type SqliteTable = {
  name: string;
  type: string;
  rows: number | null;
  columns: SqliteColumn[];
  primaryKey: string[];
};

export type SqlSchema = {
  kind: 'sqlite' | 'postgres' | 'mysql';
  label: string;
  path: string | null;
  readOnly: true;
  tables: SqliteTable[];
};

export type SqliteConfigInfo = {
  path: string;
  readOnly: boolean;
  tables: SqliteTable[];
};

export type SqliteQueryResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  elapsedMs: number;
};

export type SqlQueryFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedSqlQuerySummary = {
  id: number;
  name: string;
  connectionKey: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedSqlQuery = SavedSqlQuerySummary & {
  query: string;
  createdAt: string;
};

export type TaskBlockKind =
  | 'sql'
  | 'aws'
  | 'http'
  | 'snippet'
  | 'markdown';

export type TaskBlock = {
  id: string;
  kind: TaskBlockKind;
  title: string;
  language?: string;
  query?: string;
  content?: string;
  method?: string;
  url?: string;
  status?: string;
  columns?: string[];
  rows?: string[][];
  width?: number;
  height?: number;
  col?: number;
  row?: number;
  rowsSpan?: number;
  connectionId?: number;
  requestBody?: string;
};

export type TaskDashboard = {
  id: string;
  name: string;
  blocks: TaskBlock[];
};

export type Task = {
  id: number;
  title: string;
  description: string;
  serviceId: number | null;
  dashboards: TaskDashboard[];
  jiraTickets: string[];
  prs: string[];
  createdAt: string;
  updatedAt: string;
};

export type TaskInput = {
  title?: string;
  description?: string;
  serviceId?: number | null;
  blocks?: TaskBlock[];
  dashboards?: TaskDashboard[];
  jiraTickets?: string[];
  prs?: string[];
};

export type AutomationKind = 'prompt' | 'command' | 'http';
export type AutomationSchedulePreset =
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'monthly'
  | 'custom';
export type AutomationWeekday =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun';

export type AutomationSchedule = {
  preset: AutomationSchedulePreset;
  time: string;
  weekday: AutomationWeekday;
  dayOfMonth: number;
  cron: string;
};

export type Automation = {
  id: number;
  name: string;
  description: string;
  kind: AutomationKind;
  target: string;
  schedule: AutomationSchedule;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AutomationInput = {
  name: string;
  description: string;
  kind: AutomationKind;
  target: string;
  schedule: AutomationSchedule;
  enabled: boolean;
};

export type AutomationRun = {
  id: number;
  automationId: number;
  trigger: 'manual' | 'schedule';
  status: 'running' | 'ok' | 'error';
  output: string;
  error: string | null;
  metadata: unknown;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
};

export type AutomationRunResult = {
  automation: Automation;
  run: AutomationRun;
};

export type CronGeneration = {
  cron: string;
  explanation: string;
};

export type SkillSource = 'agents' | 'claude' | 'codex' | 'gemini';

export type SkillRootInfo = {
  source: SkillSource;
  label: string;
  dir: string;
  displayDir: string;
  exists: boolean;
};

export type SkillSourceRef = {
  source: SkillSource;
  path: string;
  displayPath: string;
  isSymlink: boolean;
};

export type SkillSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  primarySource: SkillSource;
  sources: SkillSourceRef[];
  filePath: string;
  displayFilePath: string;
  realFilePath: string;
  displayRealFilePath: string;
  isExternalSymlink: boolean;
  createdByApp: boolean;
  updatedAt: string;
  sizeBytes: number;
  extraFiles: string[];
};

export type SkillFile = {
  path: string;
  content: string;
};

export type SkillDetail = SkillSummary & {
  content: string;
  body: string;
  files: SkillFile[];
};

export type SkillListResponse = {
  roots: SkillRootInfo[];
  skills: SkillSummary[];
};

export type SkillCreateInput = {
  name: string;
  slug?: string;
  description?: string;
  content: string;
  source?: SkillSource;
  symlinkTo?: SkillSource[];
  files?: SkillFile[];
};

export type SkillUpdateInput = {
  content: string;
  symlinkTo?: SkillSource[];
  files?: SkillFile[];
};

export type SkillImportInput = {
  path: string;
  slug?: string;
  source?: SkillSource;
  symlinkTo?: SkillSource[];
  link?: boolean;
};

export type SkillBrowseEntry = {
  name: string;
  path: string;
  displayPath: string;
  hasSkillMd: boolean;
};

export type SkillBrowseResult = {
  path: string;
  displayPath: string;
  parent: string | null;
  hasSkillMd: boolean;
  entries: SkillBrowseEntry[];
};

export type TaskTerminal = {
  cwd: string | null;
  window: string;
  serviceName: string;
  worktree: boolean;
  note?: string;
};

export type TaskRunResult =
  | {
      kind: 'snippet';
      ok: boolean;
      code: number | null;
      stdout: string;
      stderr: string;
      timedOut?: boolean;
    }
  | {
      kind: 'sql';
      ok: true;
      columns: string[];
      rows: Record<string, unknown>[];
      truncated: boolean;
      elapsedMs: number;
    }
  | ({ kind: 'http' } & HttpSendResult);

export type ScratchpadFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNote = {
  id: number;
  title: string;
  preview: string;
  language: string;
  folderId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNoteDetail = ScratchpadNote & {
  content: string;
};

export type StatusGithubAccount = {
  id: number;
  name: string;
  login: string | null;
  displayName: string | null;
  reachable: boolean;
  error?: string;
};

export type StatusJiraAccount = {
  id: number;
  name: string;
  user: string | null;
  email: string | null;
  baseUrl: string | null;
  reachable: boolean;
  error?: string;
};

export type KubeLoadedAccountSummary = {
  id: number | null;
  name: string;
  configPath: string;
  currentContext: string | null;
  contexts: string[];
  loaded: boolean;
  error?: string;
};

export type SamlStatus = {
  available: boolean;
  accounts: string[];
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
  model: string | null;
  updatedAt: string | null;
  worktreeId?: string;
  worktreePath: string;
  hostId: string;
  hostName: string;
  environment: string | null;
};

export type OrcaAgentsPayload = {
  agents: OrcaAgent[];
  error?: string;
};

export type OrcaAgentEntry = {
  kind:
    | 'message'
    | 'tool'
    | 'interrupted'
    | 'other'
    | 'question'
    | 'approval';
  role: string | null;
  text: string;
  name: string;
  state: string;
  interrupted?: boolean;
  images?: string[];
  itemId?: string;
  revision?: number;
  question?: OrcaAgentQuestion;
  approval?: OrcaAgentApproval;
};

export type OrcaAgentPromptOption = {
  id: string;
  label: string;
  description?: string;
  intent?: string;
};

export type OrcaAgentQuestionPrompt = {
  id: string;
  question: string;
  header: string;
  multiSelect: boolean;
  options: OrcaAgentPromptOption[];
  freeTextQuestionId?: string;
  skippable?: boolean;
};

export type OrcaAgentQuestionAnswer = {
  questionId: string;
  optionIds: string[];
  other?: string;
};

export type OrcaAgentPromptResolution = {
  state: string;
  selectedOptionId: string | null;
  resolvedAt: number | null;
  answers: OrcaAgentQuestionAnswer[];
};

export type OrcaAgentQuestion = {
  question: string;
  options: OrcaAgentPromptOption[];
  questions: OrcaAgentQuestionPrompt[];
  resolution: OrcaAgentPromptResolution;
};

export type OrcaAgentApproval = {
  title: string;
  displayName?: string;
  toolName?: string;
  description?: string;
  detail?: string;
  options: OrcaAgentPromptOption[];
  resolution: OrcaAgentPromptResolution;
};

export type OrcaAgentDiffFile = {
  path: string;
  added: number;
  removed: number;
  edits: number;
};

export type OrcaAgentDiffStats = {
  files: OrcaAgentDiffFile[];
  added: number;
  removed: number;
  truncated: boolean;
};

export type OrcaAgentRunningCommand = {
  id: string;
  label: string;
  source: 'tool' | 'background';
  state: string;
};

export type OrcaPromptResponseInput = {
  kind: 'question' | 'approval';
  itemId: string;
  expectedRevision: number;
  optionId?: string;
  answers?: OrcaAgentQuestionAnswer[];
  feedback?: string;
  environment?: string | null;
};

export type OrcaQueuedMessage = {
  messageId: string;
  text: string;
  kind: string;
  state: string | null;
};

export type OrcaAgentRuntimeStatus = {
  working: boolean;
  fence: number | null;
  queuedMessages: OrcaQueuedMessage[];
  queuePaused: boolean;
};

export type OrcaAgentConversation = {
  id: string;
  state: string | null;
  limited: boolean;
  entries: OrcaAgentEntry[];
  diffStats?: OrcaAgentDiffStats | null;
  runningCommands?: OrcaAgentRunningCommand[];
  runtime?: OrcaAgentRuntimeStatus | null;
};

export type OrcaAgentConversationPayload = {
  conversation: OrcaAgentConversation;
  error?: string;
};

export type OrcaAgentRuntimePayload = {
  runtime: OrcaAgentRuntimeStatus | null;
  error?: string;
};

export type OrcaAgentRenameResult = {
  renamed: boolean;
  name: string | null;
  error?: string;
};

export type OrcaAgentSkillReference = {
  name: string;
  path: string;
};

export type OrcaAgentSendResult = {
  sent: boolean;
  requestId: string | null;
  delivery: string | null;
  error?: string;
};

export type OrcaAgentStopResult = {
  stopped: boolean;
  error?: string;
};

export type OrcaAgentCloseResult = {
  closed: boolean;
  error?: string;
};

export type OrcaQueueActionResult = {
  ok: boolean;
  error?: string;
};

export type OrcaLinkedPr = {
  repo: string;
  number: number;
  url: string;
};

export type OrcaWorkspaceSummary = {
  id: string;
  displayName: string;
  branch: string;
  path: string;
  isMainWorktree: boolean;
  workspaceStatus: string;
  lastActivityAt?: string | null;
  isPinned?: boolean;
  linkedPrs?: OrcaLinkedPr[];
  repoId: string;
  projectId: string;
  hostId: string;
  hostName: string;
  environment: string | null;
};

export type OrcaInstalledAgent = {
  id: string;
  name: string;
  isDefault: boolean;
  environment: string | null;
};

export type OrcaInstalledAgentsPayload = {
  agents: OrcaInstalledAgent[];
  error?: string;
};

export type OrcaAgentModel = {
  id: string;
  label: string;
  isDefault: boolean;
  description?: string;
};

export type OrcaAgentModelsPayload = {
  models: OrcaAgentModel[];
  error?: string;
};

export type OrcaLaunchAgentInput = {
  worktreeId: string;
  agent: string;
  model?: string;
  prompt?: string;
  surface?: 'chat' | 'terminal';
  environment?: string | null;
};

export type OrcaLaunchAgentResult = {
  ok: boolean;
  sessionId: string | null;
  kind: string | null;
};

export type OrcaUpdateWorkspaceInput = {
  id: string;
  workspaceStatus?: string;
  environment?: string | null;
};

export type OrcaProject = {
  id: string;
  projectId: string;
  repoId: string;
  displayName: string;
  path: string;
  kind: string;
  hostId: string;
  hostName: string;
  environment: string | null;
  setupState: string;
  workspaces: OrcaWorkspaceSummary[];
};

export type OrcaProjectsPayload = {
  projects: OrcaProject[];
  error?: string;
};

export type OrcaRefsPayload = {
  refs: string[];
  truncated: boolean;
  error?: string;
};

export type OrcaCreateProjectInput =
  | { mode: 'new'; name: string; parentPath: string }
  | { mode: 'existing'; path: string };

export type OrcaCreateProjectResult = {
  ok: boolean;
  path: string;
};

export type OrcaCreateWorkspaceInput = {
  repoId: string;
  name: string;
  baseBranch?: string;
  environment?: string | null;
};

export type OrcaCreateWorkspaceResult = {
  ok: boolean;
  id: string | null;
};

export type AppStatusPayload = {
  github: StatusGithubAccount[];
  jira: StatusJiraAccount[];
  saml: SamlStatus;
  k8s: {
    accounts: KubeLoadedAccountSummary[];
    activeTunnels: number;
  };
  aws: {
    activeProfile: string | null;
    activeRegion: string;
    hasEnvCredentials: boolean;
    profiles: { name: string; region: string | null }[];
  };
  updatedAt: string;
};

export const api = {
  health: () => getJson<Health>('/api/health'),
  stats: () => getJson<Stats>('/api/stats'),
  notifications: {
    list: () => getJson<NotificationItem[]>('/api/notifications'),
    setRead: (id: string, read: boolean) =>
      sendJson<{ ok: boolean }>(
        `/api/notifications/${encodeURIComponent(id)}`,
        'PATCH',
        { read },
      ),
    dismiss: (id: string) =>
      requestJson<{ ok: boolean }>(
        `/api/notifications/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      ),
    readAll: () =>
      sendJson<{ ok: boolean }>('/api/notifications/read-all', 'POST', {}),
    reset: () =>
      sendJson<{ ok: boolean }>('/api/notifications/reset', 'POST', {}),
  },
  opencode: {
    models: () => getJson<OpenCodeModels>('/api/opencode/models'),
    chat: (input: {
      message: string;
      sessionId?: string | null;
      context?: string;
    }) => sendJson<OpenCodeChatResult>('/api/opencode/chat', 'POST', input),
    deleteSession: (sessionId: string) =>
      requestJson<{ ok: boolean }>(
        `/api/opencode/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' },
      ),
  },
  appStatus: (refresh = false) =>
    getJson<AppStatusPayload>(`/api/app/status${refresh ? '?refresh=1' : ''}`),
  agents: {
    list: () => getJson<OrcaAgentsPayload>('/api/agents'),
    runtime: (id: string, environment?: string | null) =>
      getJson<OrcaAgentRuntimePayload>(
        `/api/agents/${encodeURIComponent(id)}/runtime${query({
          environment: environment ?? undefined,
        })}`,
      ),
    rename: (id: string, title: string, environment?: string | null) =>
      sendJson<OrcaAgentRenameResult>(
        `/api/agents/${encodeURIComponent(id)}/title`,
        'PATCH',
        { title, ...(environment ? { environment } : {}) },
      ),
    visualUrl: (id: string, file: string, environment?: string | null) =>
      `/api/agents/${encodeURIComponent(id)}/visuals/${encodeURIComponent(
        file,
      )}${query({ environment: environment ?? undefined })}`,
    attachmentUrl: (id: string, path: string, environment?: string | null) =>
      `/api/agents/${encodeURIComponent(id)}/attachments${query({
        path,
        environment: environment ?? undefined,
      })}`,
    messages: (id: string, limit = 100, environment?: string | null) =>
      getJson<OrcaAgentConversationPayload>(
        `/api/agents/${encodeURIComponent(id)}/messages${query({
          limit,
          environment: environment ?? undefined,
        })}`,
      ),
    respondPrompt: (id: string, input: OrcaPromptResponseInput) =>
      sendJson<{ ok: boolean; error?: string }>(
        `/api/agents/${encodeURIComponent(id)}/prompts/respond`,
        'POST',
        input,
      ),
    send: (
      id: string,
      text: string,
      environment?: string | null,
      skills?: OrcaAgentSkillReference[],
    ) =>
      sendJson<OrcaAgentSendResult>(
        `/api/agents/${encodeURIComponent(id)}/messages`,
        'POST',
        {
          text,
          ...(environment ? { environment } : {}),
          ...(skills && skills.length > 0 ? { skills } : {}),
        },
      ),
    stop: (id: string, environment?: string | null) =>
      sendJson<OrcaAgentStopResult>(
        `/api/agents/${encodeURIComponent(id)}/stop`,
        'POST',
        { environment: environment ?? undefined },
      ),
    close: (id: string, environment?: string | null) =>
      sendJson<OrcaAgentCloseResult>(
        `/api/agents/${encodeURIComponent(id)}/close`,
        'POST',
        { environment: environment ?? undefined },
      ),
    sendQueued: (
      id: string,
      messageId: string,
      environment?: string | null,
    ) =>
      sendJson<OrcaQueueActionResult>(
        `/api/agents/${encodeURIComponent(id)}/queue/${encodeURIComponent(messageId)}/send`,
        'POST',
        { environment: environment ?? undefined },
      ),
    updateQueued: (
      id: string,
      messageId: string,
      text: string,
      environment?: string | null,
    ) =>
      sendJson<OrcaQueueActionResult>(
        `/api/agents/${encodeURIComponent(id)}/queue/${encodeURIComponent(messageId)}`,
        'PATCH',
        { text, environment: environment ?? undefined },
      ),
    deleteQueued: (
      id: string,
      messageId: string,
      environment?: string | null,
    ) =>
      requestJson<OrcaQueueActionResult>(
        `/api/agents/${encodeURIComponent(id)}/queue/${encodeURIComponent(messageId)}${
          environment ? `?environment=${encodeURIComponent(environment)}` : ''
        }`,
        { method: 'DELETE' },
      ),
    resumeQueue: (id: string, environment?: string | null) =>
      sendJson<OrcaQueueActionResult>(
        `/api/agents/${encodeURIComponent(id)}/queue/resume`,
        'POST',
        { environment: environment ?? undefined },
      ),
  },
  orca: {
    projects: () => getJson<OrcaProjectsPayload>('/api/orca/projects'),
    refs: (repoId: string, search = '', environment?: string | null) =>
      getJson<OrcaRefsPayload>(
        `/api/orca/refs${query({
          repoId,
          query: search,
          environment: environment ?? undefined,
        })}`,
      ),
    createProject: (input: OrcaCreateProjectInput) =>
      sendJson<OrcaCreateProjectResult>('/api/orca/projects', 'POST', input),
    createWorkspace: (input: OrcaCreateWorkspaceInput) =>
      sendJson<OrcaCreateWorkspaceResult>('/api/orca/workspaces', 'POST', input),
    deleteWorkspace: (id: string, environment?: string | null) =>
      sendJson<{ ok: boolean }>('/api/orca/workspaces/delete', 'POST', {
        id,
        ...(environment ? { environment } : {}),
      }),
    updateWorkspace: (input: OrcaUpdateWorkspaceInput) =>
      sendJson<{ ok: boolean }>('/api/orca/workspaces/update', 'POST', input),
    activateWorkspace: (id: string, environment?: string | null) =>
      sendJson<{ ok: boolean }>('/api/orca/workspaces/activate', 'POST', {
        id,
        ...(environment ? { environment } : {}),
      }),
    installedAgents: () =>
      getJson<OrcaInstalledAgentsPayload>('/api/orca/agents/installed'),
    agentModels: (
      agent: string,
      worktreeId: string,
      environment?: string | null,
    ) =>
      getJson<OrcaAgentModelsPayload>(
        `/api/orca/agents/models${query({
          agent,
          worktreeId,
          environment: environment ?? undefined,
        })}`,
      ),
    launchAgent: (input: OrcaLaunchAgentInput) =>
      sendJson<OrcaLaunchAgentResult>('/api/orca/agents/launch', 'POST', input),
  },
  saml: {
    accounts: () => getJson<SamlStatus>('/api/saml/accounts'),
    login: (account: string, mfaToken?: string) =>
      sendJson<{ ok: boolean; mfaRequired: boolean; output: string }>(
        '/api/saml/login',
        'POST',
        { account, mfaToken },
      ),
  },
  k8s: {
    status: (context?: string, account?: number) =>
      getJson<KubeStatus>(`/api/k8s/status${query({ context, account })}`),
    pods: (context?: string, namespace?: string, account?: number) =>
      getJson<Pod[]>(`/api/k8s/pods${query({ context, namespace, account })}`),
    refreshKubeconfig: (account?: number, context?: string) =>
      sendJson<{ ok: boolean; command: string; output: string }>(
        `/api/k8s/kubeconfig${query({ account, context })}`,
        'POST',
        {},
      ),
    namespaces: (context?: string, account?: number) =>
      getJson<string[]>(`/api/k8s/namespaces${query({ context, account })}`),
    deployments: (context?: string, namespace?: string, account?: number) =>
      getJson<Deployment[]>(
        `/api/k8s/deployments${query({ context, namespace, account })}`,
      ),
    events: (context?: string, namespace?: string, account?: number) =>
      getJson<KubeEvent[]>(`/api/k8s/events${query({ context, namespace, account })}`),
    secrets: (context?: string, namespace?: string, account?: number) =>
      getJson<KubeSecret[]>(
        `/api/k8s/secrets${query({ context, namespace, account })}`,
      ),
    secret: (
      namespace: string,
      name: string,
      context?: string,
      account?: number,
    ) =>
      getJson<KubeSecretDetail>(
        `/api/k8s/secrets/${encodeURIComponent(namespace)}/${encodeURIComponent(
          name,
        )}${query({ context, account })}`,
      ),
    manifest: (namespace: string, name: string, context?: string, account?: number) =>
      getJson<{ yaml: string }>(
        `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/manifest${query({ context, account })}`,
      ),
    logs: (
      context: string | undefined,
      namespace: string,
      pod: string,
      container?: string,
      tailLines = 200,
      account?: number,
    ) =>
      getJson<{ logs: string }>(
        `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}/logs${query({
          context,
          container,
          tailLines,
          account,
        })}`,
      ),
    tunnels: {
      list: () => getJson<KubeTunnel[]>('/api/k8s/tunnels'),
      start: (input: {
        context?: string;
        namespace: string;
        kind: 'pod' | 'service' | 'deployment';
        target: string;
        remotePort: number;
        localPort: number;
        account?: number;
      }) => sendJson<KubeTunnel>('/api/k8s/tunnels', 'POST', input),
      stop: (id: string) =>
        requestJson<{ ok: true; id: string }>(
          `/api/k8s/tunnels/${encodeURIComponent(id)}`,
          { method: 'DELETE' },
        ),
    },
    recordings: {
      list: () => getJson<KubeLogRecording[]>('/api/k8s/recordings'),
      start: (input: {
        context?: string;
        namespace: string;
        pod: string;
        container: string;
        filePath?: string;
        tailLines?: number;
        account?: number;
      }) => sendJson<KubeLogRecording>('/api/k8s/recordings', 'POST', input),
      stop: (id: string) =>
        requestJson<{ ok: true; recording: KubeLogRecording }>(
          `/api/k8s/recordings/${encodeURIComponent(id)}`,
          { method: 'DELETE' },
        ),
    },
  },
  aws: {
    status: (profile?: string, region?: string) =>
      getJson<AwsStatus>(`/api/aws/status${query({ profile, region })}`),
    resources: (profile?: string, region?: string) =>
      getJson<AwsResources>(`/api/aws/resources${query({ profile, region })}`),
  },
  github: {
    status: (account?: number) =>
      getJson<GithubStatus>(`/api/github/status${query({ account })}`),
    overview: (account?: number) =>
      getJson<GithubOverview>(`/api/github/overview${query({ account })}`),
    searchPrsByKeys: (keys: string[], account?: number) =>
      getJson<Record<string, GithubPullRequest[]>>(
        `/api/github/search-prs${query({
          keys: keys.join(','),
          account,
        })}`,
      ),
    review: (repo: string, number: number, account?: number) =>
      getJson<GithubPullRequestReview>(
        `${reviewPath(repo, number)}${query({ account })}`,
      ),
    pullStatus: (repo: string, number: number, account?: number) =>
      getJson<GithubPullRequest>(
        `/api/github/pulls/${repoPath(repo)}/${number}/status${query({ account })}`,
      ),
    deleteReview: (repo: string, number: number, account?: number) =>
      requestJson<{ ok: true }>(
        `${reviewPath(repo, number)}${query({ account })}`,
        { method: 'DELETE' },
      ),
    reviewDocument: (
      repo: string,
      number: number,
      kind: GithubReviewDocumentKind,
      account?: number,
    ) =>
      getJson<{ document: GithubReviewDocument | null; job: GithubReviewJob | null }>(
        `${reviewPath(repo, number)}/documents/${kind}${query({ account })}`,
      ),
    generateReviewDocument: (
      repo: string,
      number: number,
      kind: GithubReviewDocumentKind,
      account?: number,
    ) =>
      sendJson<{ job: GithubReviewJob }>(
        `${reviewPath(repo, number)}/documents/${kind}/generate${query({ account })}`,
        'POST',
        {},
      ),
    reviewBasic: (repo: string, number: number, account?: number) =>
      getJson<{ basic: GithubReviewBasic | null; job: GithubReviewJob | null }>(
        `${reviewPath(repo, number)}/basic${query({ account })}`,
      ),
    generateReviewBasic: (repo: string, number: number, account?: number) =>
      sendJson<{ job: GithubReviewJob }>(
        `${reviewPath(repo, number)}/basic/generate${query({ account })}`,
        'POST',
        {},
      ),
    reviewComments: (repo: string, number: number, account?: number) =>
      getJson<{ comments: GithubReviewComment[] }>(
        `${reviewPath(repo, number)}/comments${query({ account })}`,
      ),
    addReviewComment: (
      repo: string,
      number: number,
      input: GithubReviewCommentInput,
      account?: number,
    ) =>
      sendJson<{ comment: GithubReviewComment }>(
        `${reviewPath(repo, number)}/comments${query({ account })}`,
        'POST',
        input,
      ),
    deleteReviewComment: (id: number) =>
      requestJson<{ ok: true }>(`/api/github/reviews/comments/${id}`, {
        method: 'DELETE',
      }),
    askReviewAi: (
      repo: string,
      number: number,
      tab: 'guide' | 'ai' | 'basic',
      account?: number,
    ) =>
      sendJson<{ comments: GithubReviewComment[]; error?: string }>(
        `${reviewPath(repo, number)}/comments/ask${query({ account })}`,
        'POST',
        { tab },
      ),
  },
  home: {
    analyze: (
      input: { ticket?: string } = {},
      accounts: { jira?: number; github?: number } = {},
    ) =>
      sendJson<HomeAnalysis>(
        `/api/home/analyze${query({
          jira: accounts.jira,
          github: accounts.github,
        })}`,
        'POST',
        input,
      ),
  },
  jira: {
    status: (account?: number) =>
      getJson<JiraStatus>(`/api/jira/status${query({ account })}`),
    overview: (account?: number, options?: { includeClosed?: boolean }) =>
      getJson<JiraOverview>(
        `/api/jira/overview${query({
          account,
          includeClosed: options?.includeClosed ? '1' : undefined,
        })}`,
      ),
    detail: (key: string, account?: number) =>
      getJson<JiraIssueDetail>(
        `/api/jira/issues/${encodeURIComponent(key)}${query({ account })}`,
      ),
    update: (
      key: string,
      input: {
        estimate?: number | string | null;
        sprintId?: string | null;
        assigneeId?: string | null;
        description?: string | null;
      },
      account?: number,
    ) =>
      sendJson<JiraIssueDetail>(
        `/api/jira/issues/${encodeURIComponent(key)}${query({ account })}`,
        'PATCH',
        input,
      ),
    comment: (key: string, body: string, account?: number) =>
      sendJson<JiraComment>(
        `/api/jira/issues/${encodeURIComponent(key)}/comments${query({ account })}`,
        'POST',
        { body },
      ),
    transitions: (key: string, account?: number) =>
      getJson<JiraTransitions>(
        `/api/jira/issues/${encodeURIComponent(key)}/transitions${query({ account })}`,
      ),
    transition: (
      key: string,
      transitionId: string,
      fields?: Record<string, unknown>,
      account?: number,
    ) =>
      sendJson<{ ok: true; key: string; transition: JiraTransition }>(
        `/api/jira/issues/${encodeURIComponent(key)}/transitions${query({ account })}`,
        'POST',
        { transitionId, fields },
      ),
  },
  http: {
    send: (input: {
      method: string;
      url: string;
      headers: HttpHeader[];
      body: string;
      environmentId?: number | null;
    }) => sendJson<HttpSendResult>('/api/http/send', 'POST', input),
    environments: {
      list: () => getJson<HttpEnvironment[]>('/api/http/environments'),
      create: (input: { name: string; variables: HttpEnvVariable[] }) =>
        sendJson<HttpEnvironment>('/api/http/environments', 'POST', input),
      update: (id: number, input: { name: string; variables: HttpEnvVariable[] }) =>
        sendJson<HttpEnvironment>(`/api/http/environments/${id}`, 'PUT', input),
      export: (id: number) =>
        getJson<{
          version: 1;
          exportedAt: string;
          profile: { name: string; color: string | null; isWork: boolean };
          tables: Record<string, Record<string, unknown>[]>;
        }>(`/api/settings/profiles/${id}/export`),
      import: (payload: unknown) =>
        sendJson<SettingsProfile>('/api/settings/profiles/import', 'POST', payload),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/http/environments/${id}`, { method: 'DELETE' }),
    },
    requests: {
      list: () => getJson<SavedHttpRequestSummary[]>('/api/http/requests'),
      get: (id: number) => getJson<SavedHttpRequest>(`/api/http/requests/${id}`),
      create: (input: {
        name: string;
        method: string;
        url: string;
        headers: HttpHeader[];
        body: string;
        folderId: number | null;
      }) => sendJson<SavedHttpRequest>('/api/http/requests', 'POST', input),
      update: (
        id: number,
        input: {
          name: string;
          method: string;
          url: string;
          headers: HttpHeader[];
          body: string;
          folderId: number | null;
        },
      ) => sendJson<SavedHttpRequest>(`/api/http/requests/${id}`, 'PUT', input),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/http/requests/${id}`, { method: 'DELETE' }),
      duplicate: (id: number) =>
        sendJson<SavedHttpRequest>(`/api/http/requests/${id}/duplicate`, 'POST', {}),
    },
    folders: {
      list: () => getJson<HttpFolder[]>('/api/http/folders'),
      create: (name: string, parentId: number | null) =>
        sendJson<HttpFolder>('/api/http/folders', 'POST', { name, parentId }),
      update: (id: number, name: string) =>
        sendJson<HttpFolder>(`/api/http/folders/${id}`, 'PUT', { name }),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/http/folders/${id}`, { method: 'DELETE' }),
      duplicate: (id: number) =>
        sendJson<HttpFolder>(`/api/http/folders/${id}/duplicate`, 'POST', {}),
    },
  },
  authenticator: {
    keys: {
      list: () => getJson<AuthenticatorKey[]>('/api/authenticator/keys'),
      import: (keys: unknown[]) =>
        sendJson<{ keys: AuthenticatorKey[] }>(
          '/api/authenticator/keys/import',
          'POST',
          { keys },
        ),
      remove: (id: number) =>
        requestJson<{ ok: true }>(
          `/api/authenticator/keys/${encodeURIComponent(String(id))}`,
          { method: 'DELETE' },
        ),
    },
  },
  settings: {
    profiles: {
      list: () => getJson<SettingsProfile[]>('/api/settings/profiles'),
      create: (name: string, isWork = false) =>
        sendJson<SettingsProfile>('/api/settings/profiles', 'POST', {
          name,
          isWork,
        }),
      export: (id: number) =>
        getJson<{
          version: 1;
          exportedAt: string;
          profile: { name: string; color: string | null };
          tables: Record<string, Record<string, unknown>[]>;
        }>(`/api/settings/profiles/${id}/export`),
      import: (payload: unknown) =>
        sendJson<SettingsProfile>('/api/settings/profiles/import', 'POST', payload),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/settings/profiles/${id}`, { method: 'DELETE' }),
      update: (
        id: number,
        input: { name?: string; color?: string | null; isWork?: boolean },
      ) =>
        sendJson<SettingsProfile>(`/api/settings/profiles/${id}`, 'PUT', input),
    },
    storage: () => getJson<StorageInfo>('/api/settings'),
    app: {
      get: () => getJson<AppSettings>('/api/settings/app'),
      update: (input: Partial<AppSettings>) =>
        sendJson<AppSettings>('/api/settings/app', 'PATCH', input),
    },
    xjCli: {
      status: () => getJson<XjCliStatus>('/api/settings/xj-cli'),
      install: () => sendJson<XjCliStatus>('/api/settings/xj-cli/install', 'POST', {}),
      uninstall: () =>
        requestJson<XjCliStatus>('/api/settings/xj-cli', { method: 'DELETE' }),
    },
    accounts: {
      list: (kind?: IntegrationKind) =>
        getJson<IntegrationAccount[]>(`/api/settings/accounts${query({ kind })}`),
      get: (id: number) => getJson<IntegrationAccount>(`/api/settings/accounts/${id}`),
      create: (input: {
        kind: IntegrationKind;
        name: string;
        config: Record<string, unknown>;
      }) => sendJson<IntegrationAccount>('/api/settings/accounts', 'POST', input),
      update: (
        id: number,
        input: { name?: string; config?: Record<string, unknown> },
      ) => sendJson<IntegrationAccount>(`/api/settings/accounts/${id}`, 'PATCH', input),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/settings/accounts/${id}`, { method: 'DELETE' }),
    },
    connections: {
      list: () => getJson<DbConnection[]>('/api/settings/connections'),
      create: (input: DbConnectionInput) =>
        sendJson<DbConnection>('/api/settings/connections', 'POST', input),
      update: (id: number, input: DbConnectionInput) =>
        sendJson<DbConnection>(`/api/settings/connections/${id}`, 'PATCH', input),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/settings/connections/${id}`, { method: 'DELETE' }),
    },
    redis: {
      list: () => getJson<RedisConnection[]>('/api/settings/redis'),
      create: (input: RedisConnectionInput) =>
        sendJson<RedisConnection>('/api/settings/redis', 'POST', input),
      update: (id: number, input: RedisConnectionInput) =>
        sendJson<RedisConnection>(`/api/settings/redis/${id}`, 'PATCH', input),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/settings/redis/${id}`, { method: 'DELETE' }),
    },
  },
  redis: {
    info: (id: number) => getJson<RedisServerInfo>(`/api/redis/connections/${id}/info`),
    keys: (id: number, pattern = '*', cursor = '0', count = 100) =>
      getJson<RedisScanResult>(
        `/api/redis/connections/${id}/keys${query({ pattern, cursor, count })}`,
      ),
    key: (id: number, key: string) =>
      getJson<RedisKeyDetail>(`/api/redis/connections/${id}/key${query({ key })}`),
    command: (id: number, command: string) =>
      sendJson<RedisCommandResult>(`/api/redis/connections/${id}/command`, 'POST', { command }),
  },
  services: {
    list: () => getJson<ServiceCatalogItem[]>('/api/services'),
    get: (id: number) => getJson<ServiceCatalogItem>(`/api/services/${id}`),
    create: (input: ServiceCatalogInput) =>
      sendJson<ServiceCatalogItem>('/api/services', 'POST', input),
    update: (id: number, input: ServiceCatalogInput) =>
      sendJson<ServiceCatalogItem>(`/api/services/${id}`, 'PUT', input),
    runBlock: (id: number, blockId: string) =>
      sendJson<TaskRunResult>(
        `/api/services/${id}/blocks/${encodeURIComponent(blockId)}/run`,
        'POST',
        {},
      ),
    remove: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/services/${id}`, { method: 'DELETE' }),
  },
  docker: {
    status: () => getJson<DockerStatus>('/api/docker/status'),
    overview: () => getJson<DockerOverview>('/api/docker/overview'),
    logs: (id: string, tail = 200) =>
      getJson<{ id: string; tail: number; logs: string }>(
        `/api/docker/containers/${encodeURIComponent(id)}/logs${query({ tail })}`,
      ),
    action: (id: string, action: 'start' | 'stop' | 'restart') =>
      sendJson<{ ok: true; id: string; action: string }>(
        `/api/docker/containers/${encodeURIComponent(id)}/action`,
        'POST',
        { action },
      ),
    removeContainer: (id: string, force = false) =>
      requestJson<{ ok: true; id: string; action: string }>(
        `/api/docker/containers/${encodeURIComponent(id)}${query({ force: force ? 'true' : undefined })}`,
        { method: 'DELETE' },
      ),
    removeImage: (id: string, force = false) =>
      requestJson<{ ok: true; id: string; action: string }>(
        `/api/docker/images/${encodeURIComponent(id)}${query({ force: force ? 'true' : undefined })}`,
        { method: 'DELETE' },
      ),
    removeVolume: (name: string, force = false) =>
      requestJson<{ ok: true; id: string; action: string }>(
        `/api/docker/volumes/${encodeURIComponent(name)}${query({ force: force ? 'true' : undefined })}`,
        { method: 'DELETE' },
      ),
    bulk: (action: DockerBulkAction) =>
      sendJson<DockerBulkResult>('/api/docker/bulk', 'POST', { action }),
    composeAction: (
      project: string,
      action: 'start' | 'stop' | 'restart' | 'up' | 'down',
      service?: string,
    ) =>
      sendJson<{ ok: true; project: string; service: string | null; action: string }>(
        `/api/docker/compose/${encodeURIComponent(project)}/action`,
        'POST',
        { action, service },
      ),
  },
  search: () => getJson<GlobalSearchIndex>('/api/search'),
  terminal: {
    status: () => getJson<TerminalStatus>('/api/terminal/status'),
  },
  sql: {
    generate: (connection: string, prompt: string) =>
      sendJson<{ sql: string; explanation: string }>('/api/sql/generate', 'POST', {
        connection,
        prompt,
      }),
    config: () => getJson<SqliteConfigInfo>('/api/sql/config'),
    query: (sql: string, limit: number) =>
      sendJson<SqliteQueryResult>('/api/sql/config/query', 'POST', { sql, limit }),
    connectionSchema: (id: number) => getJson<SqlSchema>(`/api/sql/connections/${id}/schema`),
    connectionQuery: (id: number, sql: string, limit: number) =>
      sendJson<SqliteQueryResult>(`/api/sql/connections/${id}/query`, 'POST', { sql, limit }),
    updateConfigRow: (
      table: string,
      key: Record<string, unknown>,
      changes: Record<string, unknown>,
    ) =>
      sendJson<{ updated: number }>('/api/sql/config/rows', 'POST', {
        table,
        key,
        changes,
      }),
    deleteConfigRow: (table: string, key: Record<string, unknown>) =>
      sendJson<{ deleted: number }>('/api/sql/config/rows/delete', 'POST', { table, key }),
    deleteRow: (id: number, table: string, key: Record<string, unknown>) =>
      sendJson<{ deleted: number }>(`/api/sql/connections/${id}/rows/delete`, 'POST', {
        table,
        key,
      }),
    updateRow: (
      id: number,
      table: string,
      key: Record<string, unknown>,
      changes: Record<string, unknown>,
    ) =>
      sendJson<{ updated: number }>(`/api/sql/connections/${id}/rows`, 'POST', {
        table,
        key,
        changes,
      }),
    queries: {
      list: () => getJson<SavedSqlQuerySummary[]>('/api/sql/queries'),
      get: (id: number) => getJson<SavedSqlQuery>(`/api/sql/queries/${id}`),
      create: (input: {
        name: string;
        query: string;
        connectionKey: string;
        folderId: number | null;
      }) => sendJson<SavedSqlQuery>('/api/sql/queries', 'POST', input),
      update: (
        id: number,
        input: { name: string; query: string; connectionKey: string; folderId: number | null },
      ) => sendJson<SavedSqlQuery>(`/api/sql/queries/${id}`, 'PUT', input),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/sql/queries/${id}`, { method: 'DELETE' }),
      duplicate: (id: number) =>
        sendJson<SavedSqlQuery>(`/api/sql/queries/${id}/duplicate`, 'POST', {}),
    },
    folders: {
      list: () => getJson<SqlQueryFolder[]>('/api/sql/folders'),
      create: (name: string, parentId: number | null) =>
        sendJson<SqlQueryFolder>('/api/sql/folders', 'POST', { name, parentId }),
      update: (id: number, name: string) =>
        sendJson<SqlQueryFolder>(`/api/sql/folders/${id}`, 'PUT', { name }),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/sql/folders/${id}`, { method: 'DELETE' }),
      duplicate: (id: number) =>
        sendJson<SqlQueryFolder>(`/api/sql/folders/${id}/duplicate`, 'POST', {}),
    },
  },
  tasks: {
    list: () => getJson<Task[]>('/api/tasks'),
    create: (input: TaskInput) => sendJson<Task>('/api/tasks', 'POST', input),
    update: (id: number, input: TaskInput) =>
      sendJson<Task>(`/api/tasks/${id}`, 'PATCH', input),
    terminal: (id: number, account?: number) =>
      getJson<TaskTerminal>(`/api/tasks/${id}/terminal${query({ account })}`),
    runBlock: (taskId: number, blockId: string) =>
      sendJson<TaskRunResult>(
        `/api/tasks/${taskId}/blocks/${encodeURIComponent(blockId)}/run`,
        'POST',
        {},
      ),
    delete: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),
  },
  automations: {
    list: () => getJson<Automation[]>('/api/automations'),
    create: (input: AutomationInput) =>
      sendJson<Automation>('/api/automations', 'POST', input),
    update: (id: number, input: Partial<AutomationInput>) =>
      sendJson<Automation>(`/api/automations/${id}`, 'PATCH', input),
    remove: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/automations/${id}`, {
        method: 'DELETE',
      }),
    run: (id: number) =>
      sendJson<AutomationRunResult>(`/api/automations/${id}/run`, 'POST', {}),
    runs: (id: number) =>
      getJson<AutomationRun[]>(`/api/automations/${id}/runs`),
    updateRun: (id: number, runId: number, metadata: unknown) =>
      sendJson<AutomationRun>(
        `/api/automations/${id}/runs/${runId}`,
        'PATCH',
        { metadata },
      ),
    generateCron: (prompt: string) =>
      sendJson<CronGeneration>('/api/automations/cron', 'POST', { prompt }),
  },
  skills: {
    list: () => getJson<SkillListResponse>('/api/skills'),
    get: (id: string) =>
      getJson<SkillDetail>(`/api/skills/${encodeURIComponent(id)}`),
    create: (input: SkillCreateInput) =>
      sendJson<SkillDetail>('/api/skills', 'POST', input),
    import: (input: SkillImportInput) =>
      sendJson<SkillDetail>('/api/skills/import', 'POST', input),
    browse: (path = '') =>
      getJson<SkillBrowseResult>(`/api/skills/browse?path=${encodeURIComponent(path)}`),
    update: (id: string, input: SkillUpdateInput) =>
      sendJson<SkillDetail>(`/api/skills/${encodeURIComponent(id)}`, 'PUT', input),
    remove: (id: string) =>
      requestJson<{ ok: boolean; keptExternalTarget: boolean }>(
        `/api/skills/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      ),
  },
  scratchpad: {
    list: () => getJson<ScratchpadNote[]>('/api/scratchpad/notes'),
    get: (id: number) => getJson<ScratchpadNoteDetail>(`/api/scratchpad/notes/${id}`),
    create: (
      title = '',
      content = '',
      folderId: number | null = null,
      language = 'markdown',
    ) =>
      sendJson<ScratchpadNoteDetail>('/api/scratchpad/notes', 'POST', {
        title,
        content,
        folderId,
        language,
      }),
    update: (
      id: number,
      title: string,
      content: string,
      folderId: number | null,
      language: string,
    ) =>
      sendJson<ScratchpadNoteDetail>(`/api/scratchpad/notes/${id}`, 'PUT', {
        title,
        content,
        folderId,
        language,
      }),
    remove: (id: number) =>
      requestJson<{ ok: boolean }>(`/api/scratchpad/notes/${id}`, { method: 'DELETE' }),
    folders: {
      list: () => getJson<ScratchpadFolder[]>('/api/scratchpad/folders'),
      create: (name: string, parentId: number | null) =>
        sendJson<ScratchpadFolder>('/api/scratchpad/folders', 'POST', { name, parentId }),
      update: (id: number, name: string) =>
        sendJson<ScratchpadFolder>(`/api/scratchpad/folders/${id}`, 'PUT', { name }),
      remove: (id: number) =>
        requestJson<{ ok: boolean }>(`/api/scratchpad/folders/${id}`, { method: 'DELETE' }),
    },
  },
};

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

export function modelLabel(model: string | null | undefined): string {
  if (!model) return '';
  const base = model.split('#')[0] ?? model;
  const parts = base.split('/');
  return parts.length > 1 ? parts.slice(1).join('/') : base;
}

export function formatAge(seconds: number): string {
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)}d`;
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
  return `${seconds}s`;
}
