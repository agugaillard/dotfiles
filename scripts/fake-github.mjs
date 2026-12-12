import http from 'node:http';

const now = new Date('2026-11-22T14:00:00Z');

const pr = (repo, number, title, author, checks, review, draft, minutesAgo) => ({
  number,
  title,
  url: `https://github.com/${repo}/pull/${number}`,
  isDraft: draft,
  reviewDecision: review,
  state: 'OPEN',
  merged: false,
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

  const prFilesMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/files$/);
  if (prFilesMatch) {
    const repo = `${prFilesMatch[1]}/${prFilesMatch[2]}`;
    const num = Number(prFilesMatch[3]);
    const page = Number(url.searchParams.get('page') ?? 1);
    res.setHeader('Content-Type', 'application/json');
    if (page > 1) return res.end(JSON.stringify([]));
    return res.end(
      JSON.stringify([
        {
          filename: 'src/billing/checkout.ts',
          status: 'modified',
          additions: 14,
          deletions: 4,
          changes: 18,
          blob_url: `https://github.com/${repo}/blob/main/src/billing/checkout.ts`,
          patch: [
            '@@ -12,9 +12,19 @@ export interface CheckoutInput {',
            '   customerId: string;',
            '   currency: string;',
            '-  amount: number;',
            '+  amountCents: number;',
            '+  idempotencyKey?: string;',
            ' }',
            ' ',
            ' export async function createCharge(input: CheckoutInput) {',
            '-  if (input.amount <= 0) {',
            '-    throw new Error("Invalid amount");',
            '+  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {',
            '+    throw new BillingError("amountCents must be a positive integer", 400);',
            '   }',
            '-  return stripe.charges.create({ amount: input.amount, currency: input.currency });',
            '+  const key = input.idempotencyKey ?? crypto.randomUUID();',
            '+  return stripe.charges.create(',
            '+    {',
            '+      amount: input.amountCents,',
            '+      currency: input.currency.toLowerCase(),',
            '+      customer: input.customerId,',
            '+    },',
            '+    { idempotencyKey: key },',
            '+  );',
            ' }',
          ].join('\n'),
        },
        {
          filename: 'src/billing/errors.ts',
          status: 'added',
          additions: 12,
          deletions: 0,
          changes: 12,
          blob_url: `https://github.com/${repo}/blob/main/src/billing/errors.ts`,
          patch: [
            '@@ -0,0 +1,12 @@',
            '+export class BillingError extends Error {',
            '+  readonly statusCode: number;',
            '+',
            '+  constructor(message: string, statusCode = 500) {',
            '+    super(message);',
            '+    this.name = "BillingError";',
            '+    this.statusCode = statusCode;',
            '+  }',
            '+}',
          ].join('\n'),
        },
        {
          filename: 'src/billing/checkout.test.ts',
          status: 'modified',
          additions: 8,
          deletions: 2,
          changes: 10,
          blob_url: `https://github.com/${repo}/blob/main/src/billing/checkout.test.ts`,
          patch: [
            '@@ -4,6 +4,12 @@ describe("createCharge", () => {',
            '   it("rejects non-positive amounts", async () => {',
            '-    await expect(createCharge({ customerId: "c1", currency: "USD", amount: 0 })).rejects.toThrow();',
            '+    await expect(',
            '+      createCharge({ customerId: "c1", currency: "USD", amountCents: 0 }),',
            '+    ).rejects.toThrow(BillingError);',
            '   });',
            '+',
            '+  it("rejects fractional cents", async () => {',
            '+    await expect(',
            '+      createCharge({ customerId: "c1", currency: "USD", amountCents: 12.5 }),',
            '+    ).rejects.toThrow(BillingError);',
            '+  });',
            ' });',
          ].join('\n'),
        },
        {
          filename: 'README.md',
          status: 'modified',
          additions: 3,
          deletions: 1,
          changes: 4,
          blob_url: `https://github.com/${repo}/blob/main/README.md`,
          patch: [
            '@@ -18,4 +18,6 @@',
            '-Pass `amount` in minor units.',
            '+Pass `amountCents` as a positive integer in minor units.',
            '+',
            '+Optional `idempotencyKey` prevents duplicate charges on retry.',
          ].join('\n'),
        },
      ]),
    );
  }

  const prDetailMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/);
  if (prDetailMatch) {
    const repo = `${prDetailMatch[1]}/${prDetailMatch[2]}`;
    const num = Number(prDetailMatch[3]);
    const allPrs = [...graphql.data.mine.nodes, ...graphql.data.review.nodes];
    const found = allPrs.find(
      (item) => item.repository.nameWithOwner === repo && item.number === num,
    );
    res.setHeader('Content-Type', 'application/json');
    return res.end(
      JSON.stringify({
        number: num,
        title: found?.title ?? `Pull request #${num}`,
        body: [
          '## Summary',
          '',
          '- Switches `amount` to integer `amountCents` to prevent floating-point rounding bugs.',
          '- Adds automatic `idempotencyKey` support for safe retries.',
          '- Introduces a typed `BillingError` with HTTP status codes.',
          '',
          '## Testing',
          '',
          '- Added unit tests for zero and fractional cent inputs.',
        ].join('\n'),
        html_url: `https://github.com/${repo}/pull/${num}`,
        state: 'open',
        draft: found?.isDraft ?? false,
        created_at: new Date(now.getTime() - 360 * 60_000).toISOString(),
        updated_at: found?.updatedAt ?? now.toISOString(),
        user: { login: found?.author?.login ?? 'octocat' },
        base: { ref: 'main', sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' },
        head: { ref: `feat/pr-${num}`, sha: '9f8e7d6c5b4a3210fedcba9876543210abcdef12' },
        commits: 3,
        additions: 37,
        deletions: 7,
        changed_files: 4,
      }),
    );
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ message: `fake: no route ${req.method} ${url.pathname}` }));
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3997);

server.listen(PORT, '127.0.0.1', () => console.log(`[demo] fake GitHub listening on http://127.0.0.1:${PORT}`));
