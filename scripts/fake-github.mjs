import http from 'node:http';

const now = new Date('2026-11-22T14:00:00Z');

const pr = (repo, number, title, author, checks, review, draft, minutesAgo) => ({
  number,
  title,
  url: `https://github.com/${repo}/pull/${number}`,
  isDraft: draft,
  reviewDecision: review,
  updatedAt: new Date(now.getTime() - minutesAgo * 60_000).toISOString(),
  repository: { nameWithOwner: repo },
  author: { login: author },
  commits: { nodes: [{ commit: { statusCheckRollup: checks ? { state: checks } : null } }] },
});

const graphql = {
  data: {
    rateLimit: { remaining: 4321, limit: 5000, resetAt: '2026-11-22T15:00:00Z' },
    mine: {
      nodes: [
        pr('acme/api', 42, 'Add billing endpoint', 'demo-user', 'SUCCESS', 'APPROVED', false, 42),
        pr('acme/web', 7, 'Refactor sidebar layout', 'demo-user', 'PENDING', null, true, 180),
      ],
    },
    review: {
      nodes: [
        pr('acme/api', 45, 'Bump Node to 24', 'octocat', 'FAILURE', 'REVIEW_REQUIRED', false, 12),
        pr('acme/infra', 12, 'Terraform: VPC peering', 'hubot', 'SUCCESS', 'REVIEW_REQUIRED', false, 95),
      ],
    },
  },
};

const runsFor = (repo, items) =>
  items.map((item, index) => ({
    id: `${repo}-${index}`.length + Math.floor(Math.random() * 1_000_000),
    name: item.name,
    display_title: item.title,
    head_branch: item.branch,
    event: item.event,
    status: item.status,
    conclusion: item.conclusion,
    html_url: `https://github.com/${repo}/actions/runs/${1000 + index}`,
    created_at: new Date(now.getTime() - item.minutesAgo * 60_000).toISOString(),
    updated_at: new Date(now.getTime() - (item.minutesAgo - 2) * 60_000).toISOString(),
  }));

const runs = {
  'acme/api': runsFor('acme/api', [
    { name: 'CI', title: 'Add billing endpoint', branch: 'feat/billing', event: 'pull_request', status: 'completed', conclusion: 'failure', minutesAgo: 20 },
    { name: 'Deploy', title: 'Deploy staging', branch: 'main', event: 'push', status: 'in_progress', conclusion: null, minutesAgo: 5 },
  ]),
  'acme/web': runsFor('acme/web', [
    { name: 'CI', title: 'Refactor sidebar layout', branch: 'refactor/sidebar', event: 'pull_request', status: 'completed', conclusion: 'success', minutesAgo: 60 },
    { name: 'Preview', title: 'Preview deployment', branch: 'refactor/sidebar', event: 'pull_request', status: 'queued', conclusion: null, minutesAgo: 2 },
  ]),
  'acme/infra': runsFor('acme/infra', [
    { name: 'Terraform Plan', title: 'VPC peering plan', branch: 'feat/vpc-peering', event: 'pull_request', status: 'completed', conclusion: 'failure', minutesAgo: 90 },
    { name: 'Nightly', title: 'Nightly security scan', branch: 'main', event: 'schedule', status: 'completed', conclusion: 'success', minutesAgo: 400 },
  ]),
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('x-oauth-scopes', 'repo, read:org, notifications');
  res.setHeader('x-ratelimit-limit', '5000');
  res.setHeader('x-ratelimit-remaining', '4321');
  res.setHeader('x-ratelimit-reset', String(Math.floor(new Date('2026-11-22T15:00:00Z').getTime() / 1000)));

  if (url.pathname === '/user') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ login: 'demo-user', name: 'Demo User', avatar_url: null }));
  }
  if (url.pathname === '/rate_limit') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(
      JSON.stringify({
        resources: {
          core: { limit: 5000, remaining: 4321, reset: Math.floor(new Date('2026-11-22T15:00:00Z').getTime() / 1000) },
        },
      }),
    );
  }
  if (url.pathname === '/graphql' && req.method === 'POST') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(graphql));
  }
  if (url.pathname === '/user/repos') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(
      JSON.stringify([
        { full_name: 'acme/api' },
        { full_name: 'acme/web' },
        { full_name: 'acme/infra' },
      ]),
    );
  }
  const runMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs$/);
  if (runMatch) {
    const repo = `${runMatch[1]}/${runMatch[2]}`;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ workflow_runs: runs[repo] ?? [] }));
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ message: `fake: no route ${req.method} ${url.pathname}` }));
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3997);

server.listen(PORT, '127.0.0.1', () => console.log(`[demo] fake GitHub escuchando en http://127.0.0.1:${PORT}`));
