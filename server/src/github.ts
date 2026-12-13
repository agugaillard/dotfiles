import { getIntegrationAccount, listGithubReviewTrackedPrs, listIntegrationAccounts } from './db.js';

const DEFAULT_API = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 15_000;

export type GithubRate = {
  remaining: number;
  limit: number;
  resetAt: string | null;
};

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
  errors: {
    pullRequests?: string;
    runs?: string;
  };
};

export class GithubError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'GithubError';
    this.status = status;
  }
}

export type GithubConfig = {
  accountId: number | null;
  accountName: string | null;
  token: string;
  repos: string[];
  apiUrl: string;
  graphqlUrl: string;
};

export function resolveGithubConfig(accountId?: number | null): GithubConfig {
  if (!accountId) {
    const first = listIntegrationAccounts('github')[0];
    if (first) return resolveGithubConfig(first.id);
    return {
      accountId: null,
      accountName: null,
      token: '',
      repos: [],
      apiUrl: DEFAULT_API,
      graphqlUrl: `${DEFAULT_API}/graphql`,
    };
  }
  if (accountId) {
    const account = getIntegrationAccount(accountId);
    if (account.kind !== 'github') {
      throw new GithubError('The selected account is not a GitHub account.', 400);
    }
    const config = account.config;
    return {
      accountId: account.id,
      accountName: account.name,
      token: String(config.token ?? ''),
      repos: Array.isArray(config.repos)
        ? config.repos.map(String).filter(Boolean)
        : [],
      apiUrl: String(config.apiUrl ?? DEFAULT_API).replace(/\/+$/, ''),
      graphqlUrl: String(
        config.graphqlUrl ?? `${String(config.apiUrl ?? DEFAULT_API).replace(/\/+$/, '')}/graphql`,
      ),
    };
  }

  return {
    accountId: null,
    accountName: null,
    token: '',
    repos: [],
    apiUrl: DEFAULT_API,
    graphqlUrl: `${DEFAULT_API}/graphql`,
  };
}

export function configuredRepos(config: GithubConfig): string[] {
  return config.repos;
}

function friendlyError(err: unknown): GithubError {
  if (err instanceof GithubError) return err;
  const raw = err as { name?: string; message?: string };
  if (raw?.name === 'TimeoutError' || raw?.name === 'AbortError') {
    return new GithubError(`GitHub did not respond within ${REQUEST_TIMEOUT_MS / 1000}s`);
  }
  return new GithubError(raw?.message ?? 'Unknown error communicating with GitHub');
}

function rateFromHeaders(headers: Headers): GithubRate | null {
  const limit = Number(headers.get('x-ratelimit-limit') ?? 0);
  const remaining = Number(headers.get('x-ratelimit-remaining') ?? 0);
  const reset = Number(headers.get('x-ratelimit-reset') ?? 0);
  if (!limit) return null;
  return {
    remaining,
    limit,
    resetAt: reset ? new Date(reset * 1000).toISOString() : null,
  };
}

async function githubFetch<T>(
  config: GithubConfig,
  path: string,
  init?: RequestInit,
): Promise<{ data: T; headers: Headers }> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${config.token}`);
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('User-Agent', 'xj-dashboard');

  let response: Response;
  try {
    response = await fetch(`${config.apiUrl}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw friendlyError(err);
  }

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { message?: string };
      if (body.message) detail = body.message;
    } catch {
      // response without JSON
    }

    if (response.status === 401) {
      detail = 'Invalid, expired, or unauthorized GitHub token. Check GITHUB_TOKEN.';
    } else if (
      (response.status === 403 || response.status === 429) &&
      response.headers.get('x-ratelimit-remaining') === '0'
    ) {
      const reset = Number(response.headers.get('x-ratelimit-reset') ?? 0);
      const when = reset ? new Date(reset * 1000).toLocaleTimeString('en-US') : 'later';
      detail = `GitHub rate limit exhausted. Resets at ${when}.`;
    }

    throw new GithubError(detail, response.status);
  }

  return { data: (await response.json()) as T, headers: response.headers };
}

async function githubGraphql<T>(
  config: GithubConfig,
  query: string,
  variables: Record<string, unknown>,
): Promise<{ data: T; headers: Headers }> {
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${config.token}`);
  headers.set('Content-Type', 'application/json');
  headers.set('User-Agent', 'xj-dashboard');

  let response: Response;
  try {
    response = await fetch(config.graphqlUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw friendlyError(err);
  }

  const payload = (await response.json().catch(() => null)) as {
    data?: T;
    errors?: { message?: string }[];
  } | null;

  if (!response.ok || !payload?.data) {
    const detail =
      payload?.errors?.map((item) => item.message).filter(Boolean).join('; ') ||
      `${response.status} ${response.statusText}`;
    if (response.status === 401) {
      throw new GithubError('Invalid, expired, or unauthorized GitHub token.', 401);
    }
    throw new GithubError(detail, response.status);
  }

  if (payload.errors?.length) {
    throw new GithubError(payload.errors.map((item) => item.message).join('; '));
  }

  return { data: payload.data, headers: response.headers };
}

export async function getGithubStatus(accountId?: number | null): Promise<GithubStatus> {
  let config: GithubConfig;
  try {
    config = resolveGithubConfig(accountId);
  } catch (err) {
    return {
      configured: false,
      reachable: false,
      login: null,
      name: null,
      avatarUrl: null,
      scopes: [],
      repos: [],
      rate: null,
      error: err instanceof Error ? err.message : 'Could not resolve the GitHub account',
    };
  }
  const base: GithubStatus = {
    configured: config.token.length > 0,
    reachable: false,
    login: null,
    name: null,
    avatarUrl: null,
    scopes: [],
    repos: config.repos,
    rate: null,
  };

  if (!base.configured) {
    return {
      ...base,
      error:
        'No GitHub token. Create a read-only fine-grained token and set GITHUB_TOKEN in .env.',
    };
  }

  try {
    const [user, rate] = await Promise.all([
      githubFetch<{ login: string; name: string | null; avatar_url: string | null }>(
        config,
        '/user',
      ),
      githubFetch<unknown>(config, '/rate_limit').catch(() => null),
    ]);

    const scopes = (user.headers.get('x-oauth-scopes') ?? '')
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean);

    let parsedRate: GithubRate | null = null;
    if (rate) {
      const resources = (rate.data as { resources?: { core?: { limit: number; remaining: number; reset: number } } })
        .resources;
      const core = resources?.core;
      if (core) {
        parsedRate = {
          remaining: core.remaining,
          limit: core.limit,
          resetAt: core.reset ? new Date(core.reset * 1000).toISOString() : null,
        };
      }
    }

    return {
      ...base,
      reachable: true,
      login: user.data.login,
      name: user.data.name,
      avatarUrl: user.data.avatar_url,
      scopes,
      rate: parsedRate ?? rateFromHeaders(user.headers),
    };
  } catch (err) {
    return { ...base, error: friendlyError(err).message };
  }
}

type GqlPullRequest = {
  number: number;
  title: string;
  url: string;
  headRefName?: string | null;
  isDraft: boolean;
  reviewDecision: string | null;
  state: string;
  merged: boolean;
  updatedAt: string;
  repository: { nameWithOwner: string };
  author: { login: string } | null;
  latestOpinionatedReviews: {
    nodes: { state: string; author: { login: string } | null }[];
  } | null;
  commits: {
    nodes: { commit: { statusCheckRollup: { state: string } | null } }[];
  };
};

type PullRequestsQuery = {
  rateLimit: { remaining: number; limit: number; resetAt: string } | null;
  mine: { nodes: (GqlPullRequest | null)[] };
  review: { nodes: (GqlPullRequest | null)[] };
};

const PR_FRAGMENT = `
  fragment PrFields on PullRequest {
    number
    title
    url
    headRefName
    isDraft
    reviewDecision
    state
    merged
    updatedAt
    repository { nameWithOwner }
    author { login }
    latestOpinionatedReviews(first: 10) {
      nodes { state author { login } }
    }
    commits(last: 1) {
      nodes { commit { statusCheckRollup { state } } }
    }
  }
`;

const PULL_REQUESTS_QUERY = `
  query DashboardPullRequests($mineQuery: String!, $reviewQuery: String!) {
    rateLimit { remaining limit resetAt }
    mine: search(query: $mineQuery, type: ISSUE, first: 50) {
      nodes { ... on PullRequest { ...PrFields } }
    }
    review: search(query: $reviewQuery, type: ISSUE, first: 50) {
      nodes { ... on PullRequest { ...PrFields } }
    }
  }
  ${PR_FRAGMENT}
`;

function toPullRequest(pr: GqlPullRequest): GithubPullRequest {
  const approvedBy = [
    ...new Set(
      (pr.latestOpinionatedReviews?.nodes ?? [])
        .filter((review) => review.state === 'APPROVED')
        .map((review) => review.author?.login)
        .filter((login): login is string => Boolean(login)),
    ),
  ];
  return {
    id: `${pr.repository.nameWithOwner}#${pr.number}`,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    repo: pr.repository.nameWithOwner,
    author: pr.author?.login ?? '—',
    ...(pr.headRefName ? { headRefName: pr.headRefName } : {}),
    isDraft: pr.isDraft,
    reviewDecision: pr.reviewDecision,
    approvedBy,
    checks: pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? null,
    state: pr.merged ? 'MERGED' : pr.state,
    merged: pr.merged,
    updatedAt: pr.updatedAt,
  };
}

async function fetchPullRequests(
  config: GithubConfig,
): Promise<{
  items: GithubPullRequest[];
  counts: { review: number; mine: number };
  rate: GithubRate | null;
}> {
  const repos = new Set(configuredRepos(config).map((repo) => repo.toLowerCase()));
  const qualifiers = [
    'is:open is:pr archived:false',
    ...Array.from(repos, (repo) => `repo:${repo}`),
  ].join(' ');
  const { data } = await githubGraphql<PullRequestsQuery>(config, PULL_REQUESTS_QUERY, {
    mineQuery: `${qualifiers} author:@me`,
    reviewQuery: `${qualifiers} review-requested:@me`,
  });
  const merged = new Map<string, GithubPullRequest>();
  let mineCount = 0;

  for (const pr of data.review.nodes ?? []) {
    if (!pr) continue;
    merged.set(`${pr.repository.nameWithOwner}#${pr.number}`, toPullRequest(pr));
  }
  for (const pr of data.mine.nodes ?? []) {
    if (!pr) continue;
    const key = `${pr.repository.nameWithOwner}#${pr.number}`;
    if (!merged.has(key)) {
      merged.set(key, toPullRequest(pr));
      mineCount += 1;
    }
  }

  return {
    counts: { review: merged.size - mineCount, mine: mineCount },
    items: [...merged.values()]
      .filter((pr) => repos.size === 0 || repos.has(pr.repo.toLowerCase()))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    rate: data.rateLimit
      ? {
          remaining: data.rateLimit.remaining,
          limit: data.rateLimit.limit,
          resetAt: data.rateLimit.resetAt,
        }
      : null,
  };
}

type RestPullRequestSummary = {
  number: number;
  title: string;
  html_url: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged_at: string | null;
  updated_at: string;
  user: { login: string } | null;
};

const trackedCache = new Map<
  string,
  { pr: GithubPullRequest; checkedAt: number }
>();
const TRACKED_CACHE_MS = 5 * 60 * 1000;
const MAX_TRACKED_PRS = 100;

function trackedKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

async function fetchTrackedPullRequest(
  config: GithubConfig,
  repo: string,
  number: number,
): Promise<GithubPullRequest | null> {
  const key = `${config.accountId ?? 'default'}:${trackedKey(repo, number)}`;
  const cached = trackedCache.get(key);
  const now = Date.now();
  if (cached && cached.pr.state !== 'OPEN' && now - cached.checkedAt < TRACKED_CACHE_MS) {
    return cached.pr;
  }

  try {
    const { data } = await githubFetch<RestPullRequestSummary>(
      config,
      `/repos/${repo}/pulls/${number}`,
    );
    const pr: GithubPullRequest = {
      id: `${repo}#${number}`,
      number: data.number,
      title: data.title,
      url: data.html_url,
      repo,
      author: data.user?.login ?? '—',
      isDraft: data.draft,
      reviewDecision: null,
      approvedBy: [],
      checks: null,
      state: data.merged_at ? 'MERGED' : data.state.toUpperCase(),
      merged: Boolean(data.merged_at),
      updatedAt: data.updated_at,
    };
    trackedCache.set(key, { pr, checkedAt: now });
    return pr;
  } catch {
    return cached?.pr ?? null;
  }
}

/**
 * Closed and merged PRs that still have Basic, Guided or AI data. Open PRs are
 * already returned by the search query, so they are excluded here.
 */
async function fetchTrackedPullRequests(
  config: GithubConfig,
  openIds: Set<string>,
): Promise<GithubPullRequest[]> {
  const tracked = listGithubReviewTrackedPrs()
    .filter((item) => !openIds.has(trackedKey(item.repo, item.prNumber)))
    .slice(0, MAX_TRACKED_PRS);
  const results = await Promise.allSettled(
    tracked.map((item) =>
      fetchTrackedPullRequest(config, item.repo, item.prNumber),
    ),
  );
  return results
    .filter(
      (result): result is PromiseFulfilledResult<GithubPullRequest> =>
        result.status === 'fulfilled' && result.value !== null,
    )
    .map((result) => result.value)
    .filter((pr) => pr.state !== 'OPEN');
}

type RestRun = {
  id: number;
  name: string | null;
  display_title: string | null;
  head_branch: string | null;
  event: string | null;
  status: string | null;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
};

async function fetchRuns(
  config: GithubConfig,
): Promise<{ repos: string[]; items: GithubRun[]; error?: string }> {
  const repos = configuredRepos(config);
  if (repos.length === 0) {
    return {
      repos: [],
      items: [],
      error:
        'No repositories configured for this GitHub account. Add repositories in Settings.',
    };
  }

  const results = await Promise.allSettled(
    repos.map(async (repo) => {
      const { data } = await githubFetch<{ workflow_runs: RestRun[] }>(
        config,
        `/repos/${repo}/actions/runs?per_page=10`,
      );
      return (data.workflow_runs ?? []).map(
        (run): GithubRun => ({
          id: run.id,
          name: run.name ?? 'workflow',
          title: run.display_title ?? '',
          repo,
          branch: run.head_branch ?? '—',
          event: run.event ?? '—',
          status: run.status ?? 'unknown',
          conclusion: run.conclusion,
          url: run.html_url,
          createdAt: run.created_at,
          updatedAt: run.updated_at,
        }),
      );
    }),
  );

  const items: GithubRun[] = [];
  const failures: string[] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') items.push(...result.value);
    else failures.push(`${repos[index]}: ${friendlyError(result.reason).message}`);
  });

  items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    repos,
    items: items.slice(0, 50),
    ...(failures.length > 0 ? { error: failures.join(' · ') } : {}),
  };
}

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
};

type RestPullRequestDetail = {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  state: string;
  draft: boolean;
  created_at: string;
  updated_at: string;
  user: { login: string } | null;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
  commits: number;
  additions: number;
  deletions: number;
  changed_files: number;
};

type RestPullRequestFile = {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  blob_url?: string;
};

const REPO_PART = /^[A-Za-z0-9_.-]+$/;
const MAX_FILE_PAGES = 10;

function reviewRepoPart(value: string, label: string): string {
  if (!REPO_PART.test(value)) {
    throw new GithubError(`Invalid GitHub ${label}.`, 400);
  }
  return value;
}

async function fetchPullRequestFiles(
  config: GithubConfig,
  owner: string,
  repo: string,
  number: number,
): Promise<{ files: RestPullRequestFile[]; truncated: boolean }> {
  const files: RestPullRequestFile[] = [];
  let truncated = false;

  for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
    const { data } = await githubFetch<RestPullRequestFile[]>(
      config,
      `/repos/${owner}/${repo}/pulls/${number}/files?per_page=100&page=${page}`,
    );
    files.push(...data);
    if (data.length < 100) return { files, truncated: false };
    if (page === MAX_FILE_PAGES) truncated = true;
  }

  return { files, truncated };
}

const PULL_REQUEST_STATUS_QUERY = `
  query PullRequestStatus($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $number) { ...PrFields }
    }
  }
  ${PR_FRAGMENT}
`;

export async function getGithubPullRequestStatus(
  owner: string,
  repo: string,
  number: number,
  accountId?: number | null,
): Promise<GithubPullRequest> {
  const cleanOwner = reviewRepoPart(owner, 'repository owner');
  const cleanRepo = reviewRepoPart(repo, 'repository name');
  if (!Number.isInteger(number) || number <= 0) {
    throw new GithubError('Invalid pull request number.', 400);
  }

  const config = resolveGithubConfig(accountId);
  if (!config.token) {
    throw new GithubError('GitHub token is missing.', 401);
  }

  const { data } = await githubGraphql<{
    repository: { pullRequest: GqlPullRequest | null } | null;
  }>(config, PULL_REQUEST_STATUS_QUERY, {
    owner: cleanOwner,
    name: cleanRepo,
    number,
  });
  const pr = data.repository?.pullRequest;
  if (!pr) throw new GithubError('Pull request does not exist.', 404);
  return toPullRequest(pr);
}

export async function getGithubPullRequestHead(
  owner: string,
  repo: string,
  number: number,
  accountId?: number | null,
): Promise<{ headSha: string; headRef: string }> {
  const cleanOwner = reviewRepoPart(owner, 'repository owner');
  const cleanRepo = reviewRepoPart(repo, 'repository name');
  if (!Number.isInteger(number) || number <= 0) {
    throw new GithubError('Invalid pull request number.', 400);
  }

  const config = resolveGithubConfig(accountId);
  if (!config.token) {
    throw new GithubError('GitHub token is missing.', 401);
  }

  const { data } = await githubFetch<RestPullRequestDetail>(
    config,
    `/repos/${cleanOwner}/${cleanRepo}/pulls/${number}`,
  );
  return { headSha: data.head.sha, headRef: data.head.ref };
}

export async function getGithubPullRequestReview(
  owner: string,
  repo: string,
  number: number,
  accountId?: number | null,
): Promise<GithubPullRequestReview> {
  const cleanOwner = reviewRepoPart(owner, 'repository owner');
  const cleanRepo = reviewRepoPart(repo, 'repository name');
  if (!Number.isInteger(number) || number <= 0) {
    throw new GithubError('Invalid pull request number.', 400);
  }

  const config = resolveGithubConfig(accountId);
  if (!config.token) {
    throw new GithubError('GitHub token is missing.', 401);
  }

  const detailPromise = githubFetch<RestPullRequestDetail>(
    config,
    `/repos/${cleanOwner}/${cleanRepo}/pulls/${number}`,
  );
  const filesPromise = fetchPullRequestFiles(config, cleanOwner, cleanRepo, number);
  const [detail, files] = await Promise.all([detailPromise, filesPromise]);

  return {
    repo: `${cleanOwner}/${cleanRepo}`,
    number: detail.data.number,
    title: detail.data.title,
    body: detail.data.body ?? '',
    url: detail.data.html_url,
    author: detail.data.user?.login ?? '—',
    state: detail.data.state,
    draft: detail.data.draft,
    createdAt: detail.data.created_at,
    updatedAt: detail.data.updated_at,
    baseRef: detail.data.base.ref,
    headRef: detail.data.head.ref,
    baseSha: detail.data.base.sha,
    headSha: detail.data.head.sha,
    commits: detail.data.commits,
    additions: detail.data.additions,
    deletions: detail.data.deletions,
    changedFiles: detail.data.changed_files,
    files: files.files.map((file) => ({
      filename: file.filename,
      previousFilename: file.previous_filename ?? null,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      changes: file.changes,
      patch: file.patch ?? null,
      blobUrl: file.blob_url ?? null,
    })),
    truncated: files.truncated,
  };
}

export async function getGithubOverview(accountId?: number | null): Promise<GithubOverview> {
  const config = resolveGithubConfig(accountId);
  if (!config.token) {
    return {
      repos: [],
      pullRequests: [],
      counts: { review: 0, mine: 0 },
      runs: [],
      rate: null,
      errors: {
        pullRequests: 'GitHub token is missing.',
        runs: 'GitHub token is missing.',
      },
    };
  }

  const [pulls, runs] = await Promise.allSettled([
    fetchPullRequests(config),
    fetchRuns(config),
  ]);

  const openPulls = pulls.status === 'fulfilled' ? pulls.value.items : [];
  const trackedPulls = await fetchTrackedPullRequests(
    config,
    new Set(openPulls.map((pr) => trackedKey(pr.repo, pr.number))),
  );
  const pullRequests = [...openPulls, ...trackedPulls].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );

  return {
    repos: runs.status === 'fulfilled' ? runs.value.repos : configuredRepos(config),
    pullRequests,
    counts: pulls.status === 'fulfilled' ? pulls.value.counts : { review: 0, mine: 0 },
    runs: runs.status === 'fulfilled' ? runs.value.items : [],
    rate: pulls.status === 'fulfilled' ? pulls.value.rate : null,
    errors: {
      ...(pulls.status === 'rejected'
        ? { pullRequests: friendlyError(pulls.reason).message }
        : {}),
      ...(runs.status === 'rejected'
        ? { runs: friendlyError(runs.reason).message }
        : runs.status === 'fulfilled' && runs.value.error
          ? { runs: runs.value.error }
          : {}),
    },
  };
}

const KEY_SEARCH_CACHE_TTL_MS = 60_000;
const keySearchCache = new Map<string, { at: number; prs: GithubPullRequest[] }>();

export async function searchGithubPullRequestsByKeys(
  rawKeys: string[],
  accountId?: number | null,
): Promise<Record<string, GithubPullRequest[]>> {
  let config: GithubConfig;
  try {
    config = resolveGithubConfig(accountId);
  } catch {
    return {};
  }
  if (!config.token) return {};

  const keys = [
    ...new Set(
      rawKeys
        .map((k) => k.trim())
        .filter((k) => /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(k)),
    ),
  ].slice(0, 30);
  if (keys.length === 0) return {};

  const repos = configuredRepos(config);
  const scopeKey = `${config.accountId ?? 'default'}:${repos.join(',')}`;
  const result: Record<string, GithubPullRequest[]> = {};
  const missing: string[] = [];
  const now = Date.now();

  for (const key of keys) {
    const cacheKey = `${scopeKey}:${key.toUpperCase()}`;
    const cached = keySearchCache.get(cacheKey);
    if (cached && now - cached.at < KEY_SEARCH_CACHE_TTL_MS) {
      if (cached.prs.length > 0) result[key] = cached.prs;
    } else {
      missing.push(key);
    }
  }

  if (missing.length === 0) return result;

  const baseQualifiers =
    repos.length > 0
      ? ['is:pr archived:false', ...repos.map((repo) => `repo:${repo}`)].join(' ')
      : 'is:pr archived:false involves:@me';
  const repoSet = new Set(repos.map((repo) => repo.toLowerCase()));

  const CHUNK_SIZE = 12;
  for (let start = 0; start < missing.length; start += CHUNK_SIZE) {
    const chunk = missing.slice(start, start + CHUNK_SIZE);
    const fields = chunk
      .map((key, idx) => {
        const q = `${baseQualifiers} "${key}"`;
        return `k${idx}: search(query: ${JSON.stringify(q)}, type: ISSUE, first: 6) { nodes { ... on PullRequest { ...PrFields } } }`;
      })
      .join('\n');
    const query = `query SearchPrsByTicketKeys {\n${fields}\n}\n${PR_FRAGMENT}`;

    try {
      const { data } = await githubGraphql<
        Record<string, { nodes?: (GqlPullRequest | null)[] } | undefined>
      >(config, query, {});

      chunk.forEach((key, idx) => {
        const nodes = data?.[`k${idx}`]?.nodes ?? [];
        const prs = nodes
          .filter((node): node is GqlPullRequest => Boolean(node && node.url))
          .map(toPullRequest)
          .filter((pr) => repoSet.size === 0 || repoSet.has(pr.repo.toLowerCase()));
        keySearchCache.set(`${scopeKey}:${key.toUpperCase()}`, {
          at: Date.now(),
          prs,
        });
        if (prs.length > 0) result[key] = prs;
      });
    } catch {
      // ignore search failures so Jira still renders normally
    }
  }

  return result;
}
