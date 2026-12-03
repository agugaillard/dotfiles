import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccountSelect, useIntegrationAccounts } from '../accounts';
import { Card, CopyLinkButton, PageHeader } from '../components';
import {
  api,
  formatAge,
  type GithubOverview,
  type GithubPullRequest,
  type GithubRun,
  type GithubStatus,
} from '../lib/api';
import GithubReview from './GithubReview';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { profileStorageKey } from '../lib/profile';
import { useUI } from '../ui';

type Tab = 'pulls' | 'actions';
type RunFilter = 'all' | 'failing' | 'active';

const FAILED_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

function checksTone(state: string | null): string {
  if (!state) return 'neutral';
  if (state === 'SUCCESS') return 'ok';
  if (state === 'FAILURE' || state === 'ERROR') return 'bad';
  return 'warn';
}

function reviewTone(decision: string | null): string {
  if (!decision) return 'neutral';
  if (decision === 'APPROVED') return 'ok';
  if (decision === 'CHANGES_REQUESTED') return 'bad';
  return 'warn';
}

function runTone(run: GithubRun): string {
  if (run.status !== 'completed') return run.status === 'in_progress' ? 'warn' : 'neutral';
  if (run.conclusion === 'success') return 'ok';
  if (run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion)) return 'bad';
  return 'neutral';
}

function runLabel(run: GithubRun): string {
  if (run.status !== 'completed') return run.status.replace('_', ' ');
  return run.conclusion ?? 'completed';
}

function reviewLabel(decision: string | null): string {
  if (!decision) return '—';
  return decision.toLowerCase().replace(/_/g, ' ');
}

function isInactive(pr: GithubPullRequest): boolean {
  return pr.state === 'CLOSED' || pr.state === 'MERGED';
}

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <Card title="GitHub token is missing">
        <p className="muted-block">
          The dashboard uses the GitHub REST and GraphQL APIs with a read-only token. The token stays in the
          backend; it is never sent to the browser. You do not need to install the <code>gh</code> CLI.
        </p>
        <p className="muted-block">
          Open <strong>Settings → Integrations</strong>, add a GitHub account, and paste
          the token and repositories there.
        </p>
        <p className="muted-block">
          Create a <a className="inline-link" href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noreferrer">fine-grained token</a>{' '}
          read-only token with Metadata, Contents, Issues, Pull requests, Actions, and Checks permissions on the
          repos you want to see. Then reload this page.
        </p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

function PullRequestRow({
  pr,
  onReview,
  onDelete,
  deleting,
}: {
  pr: GithubPullRequest;
  onReview: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const inactive = isInactive(pr);
  return (
    <tr className={inactive ? 'is-inactive' : undefined}>
      <td>
        <div className="cell-stack">
          <span className="pr-id-line">
            <button
              className="row-link mono strong"
              type="button"
              onClick={onReview}
              disabled={inactive}
              title={
                inactive
                  ? 'Closed pull request with saved review data'
                  : 'Open the review for this pull request'
              }
            >
              {pr.repo}#{pr.number}
            </button>
            <CopyLinkButton
              url={pr.url}
              label={`Copy link to ${pr.repo}#${pr.number}`}
            />
            {pr.isDraft && <span className="badge badge-neutral draft-badge">draft</span>}
            {inactive && (
              <span className="badge badge-neutral archived-badge">
                {pr.state === 'MERGED' ? 'merged' : 'closed'}
              </span>
            )}
          </span>
          <span className="sub" title={pr.title}>
            {pr.title}
          </span>
        </div>
      </td>
      <td className="mono dim">{pr.author}</td>
      <td>
        <span className={`badge badge-${checksTone(pr.checks)}`}>
          {pr.checks ? pr.checks.toLowerCase() : 'no checks'}
        </span>
      </td>
      <td>
        <div className="cell-stack review-review-cell">
          <span className={`badge badge-${reviewTone(pr.reviewDecision)}`}>
            {reviewLabel(pr.reviewDecision)}
          </span>
          {pr.approvedBy?.length > 0 && (
            <span
              className="sub review-approvers"
              title={`Approved by ${pr.approvedBy.join(', ')}`}
            >
              approved by {pr.approvedBy.join(', ')}
            </span>
          )}
        </div>
      </td>
      <td className="num mono dim">{formatAge(Math.max(0, (Date.now() - new Date(pr.updatedAt).getTime()) / 1000))}</td>
      <td className="actions-cell">
        <div className="row-actions">
          {inactive ? (
            <button
              className="link-btn link-btn-danger"
              type="button"
              onClick={onDelete}
              disabled={deleting}
              title={`Delete the saved Basic, Guided and AI data for ${pr.repo}#${pr.number}`}
              aria-label={`Delete saved review for ${pr.repo}#${pr.number}`}
            >
              ×
            </button>
          ) : (
            <a className="icon-link" href={pr.url} target="_blank" rel="noreferrer" aria-label="Open in GitHub">
              ↗
            </a>
          )}
        </div>
      </td>
    </tr>
  );
}

function githubCacheKey(kind: 'status' | 'overview', account: number | null): string {
  return `github:${kind}:${account ?? 'default'}`;
}

const REVIEW_STORAGE_KEY = profileStorageKey('xj-github-review');

function readStoredReview(): GithubPullRequest | null {
  try {
    const raw = sessionStorage.getItem(REVIEW_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<GithubPullRequest>;
    if (
      typeof value?.repo !== 'string' ||
      typeof value?.number !== 'number' ||
      typeof value?.title !== 'string'
    ) {
      return null;
    }
    return value as GithubPullRequest;
  } catch {
    return null;
  }
}

export function storeReview(pr: GithubPullRequest): void {
  try {
    sessionStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(pr));
  } catch {
    // ignore storage failures
  }
}

function clearStoredReview(): void {
  try {
    sessionStorage.removeItem(REVIEW_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

export default function Github() {
  const ui = useUI();
  const { accounts, accountId, setAccountId } = useIntegrationAccounts(
    'github',
    'xj-github-account',
  );
  const initialStatus = readQueryCache<GithubStatus>(
    githubCacheKey('status', accountId),
  );
  const initialOverview = readQueryCache<GithubOverview>(
    githubCacheKey('overview', accountId),
  );
  const [status, setStatus] = useState<GithubStatus | null>(
    initialStatus?.data ?? null,
  );
  const [statusLoading, setStatusLoading] = useState(!initialStatus);
  const [overview, setOverview] = useState<GithubOverview | null>(
    initialOverview?.data ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('pulls');
  const [repo, setRepo] = useState('');
  const [runFilter, setRunFilter] = useState<RunFilter>('all');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(
    initialOverview ? new Date(initialOverview.updatedAt) : null,
  );
  const [reviewTarget, setReviewTarget] = useState<GithubPullRequest | null>(() =>
    readStoredReview(),
  );
  const [deleting, setDeleting] = useState<string | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      const data = await api.github.status(accountId ?? undefined);
      setStatus(data);
      writeQueryCache(githubCacheKey('status', accountId), data);
    } catch (err) {
      setStatus({
        configured: true,
        reachable: false,
        login: null,
        name: null,
        avatarUrl: null,
        scopes: [],
        repos: [],
        rate: null,
        error: err instanceof Error ? err.message : 'Could not query GitHub',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    const cached = readQueryCache<GithubStatus>(
      githubCacheKey('status', accountId),
    );
    void loadStatus(Boolean(cached));
  }, [loadStatus, accountId]);

  useEffect(() => {
    setRepo('');
    const cachedStatus = readQueryCache<GithubStatus>(
      githubCacheKey('status', accountId),
    );
    setStatus(cachedStatus?.data ?? null);
    setStatusLoading(!cachedStatus);
    const cachedOverview = readQueryCache<GithubOverview>(
      githubCacheKey('overview', accountId),
    );
    setOverview(cachedOverview?.data ?? null);
    setLastUpdated(
      cachedOverview ? new Date(cachedOverview.updatedAt) : null,
    );
    setFatalError(null);
  }, [accountId]);

  const reachable = status?.reachable ?? false;

  const loadOverview = useCallback(
    async (force = false) => {
      if (!reachable) return;
      const key = githubCacheKey('overview', accountId);
      const cached = readQueryCache<GithubOverview>(key);
      if (!force && cached && Date.now() - cached.updatedAt < 10_000) {
        setOverview(cached.data);
        setLastUpdated(new Date(cached.updatedAt));
        return;
      }
      setLoading(true);
      try {
        const data = await api.github.overview(accountId ?? undefined);
        setOverview(data);
        writeQueryCache(key, data);
        setFatalError(null);
        setLastUpdated(new Date());
      } catch (err) {
        setFatalError(err instanceof Error ? err.message : 'Could not read GitHub');
        void loadStatus(true);
      } finally {
        setLoading(false);
      }
    },
    [accountId, reachable, loadStatus],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 60_000);
    return () => clearInterval(timer);
  }, [loadOverview]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, loadStatus]);

  const pullRequests = overview?.pullRequests ?? [];
  const openPullRequests = pullRequests.filter((pr) => !isInactive(pr));
  const archivedPullRequests = pullRequests.filter(isInactive);
  const runs = overview?.runs ?? [];
  const repos = overview?.repos ?? status?.repos ?? [];

  const reviewCount = overview?.counts.review ?? 0;
  const mineCount = overview?.counts.mine ?? 0;
  const failingChecks = pullRequests.filter(
    (pr) => pr.checks === 'FAILURE' || pr.checks === 'ERROR',
  ).length;
  const failedRuns = runs.filter(
    (run) => run.status === 'completed' && run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion),
  ).length;
  const activeRuns = runs.filter((run) => run.status === 'in_progress' || run.status === 'queued').length;

  const term = search.trim().toLowerCase();
  const repoName = repo.toLowerCase();

  const filteredPulls = useMemo(
    () =>
      pullRequests.filter(
        (pr) =>
          (!repoName || pr.repo.toLowerCase() === repoName) &&
          (!term ||
            pr.title.toLowerCase().includes(term) ||
            pr.repo.toLowerCase().includes(term) ||
            pr.author.toLowerCase().includes(term)),
      ),
    [pullRequests, repoName, term],
  );

  const filteredRuns = useMemo(
    () =>
      runs.filter((run) => {
        if (repo && run.repo !== repo) return false;
        if (runFilter === 'failing') {
          if (!(run.status === 'completed' && run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion))) {
            return false;
          }
        }
        if (runFilter === 'active' && run.status !== 'in_progress' && run.status !== 'queued') {
          return false;
        }
        return (
          !term ||
          run.name.toLowerCase().includes(term) ||
          run.title.toLowerCase().includes(term) ||
          run.repo.toLowerCase().includes(term) ||
          run.branch.toLowerCase().includes(term) ||
          run.event.toLowerCase().includes(term)
        );
      }),
    [runs, repo, runFilter, term],
  );

  const deleteReview = async (pr: GithubPullRequest) => {
    const ok = await ui.confirm({
      title: 'Delete saved review',
      message: `Delete all Basic, Guided and AI data for ${pr.repo}#${pr.number}? This also removes its comments and saved OpenCode sessions.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setDeleting(pr.id);
    try {
      await api.github.deleteReview(pr.repo, pr.number, accountId ?? undefined);
      setOverview((current) => {
        if (!current) return current;
        const next = {
          ...current,
          pullRequests: current.pullRequests.filter((item) => item.id !== pr.id),
        };
        writeQueryCache(githubCacheKey('overview', accountId), next);
        return next;
      });
      ui.toast(`Deleted saved review for ${pr.repo}#${pr.number}`, 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error ? err.message : 'Could not delete the saved review',
        'danger',
      );
    } finally {
      setDeleting(null);
    }
  };

  if (reviewTarget) {
    return (
      <GithubReview
        key={reviewTarget.id}
        pr={reviewTarget}
        accountId={accountId ?? undefined}
        onBack={() => {
          clearStoredReview();
          setReviewTarget(null);
        }}
      />
    );
  }

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="git"
          title="GitHub"
          subtitle="Open PRs and GitHub Actions without leaving the dashboard."
          actions={
            <>
              <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
              <span className="pill pill-bad">no token</span>
            </>
          }
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  const rate = overview?.rate ?? status?.rate;

  return (
    <>
      <PageHeader
        icon="git"
        title="GitHub"
        subtitle={
          status?.reachable
            ? `@${status.login ?? '—'} · ${repos.length} repos · ${openPullRequests.length} open PRs${
                archivedPullRequests.length > 0
                  ? ` · ${archivedPullRequests.length} with saved reviews`
                  : ''
              }`
            : 'Connecting to GitHub…'
        }
        actions={
          <>
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />
            {rate && (
              <span className="meta-info muted mono" title="API rate limit">
                API {rate.remaining}/{rate.limit}
              </span>
            )}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
              </span>
            )}
            <button
              className="btn"
              onClick={() => {
                void loadStatus(true);
                void loadOverview(true);
              }}
              disabled={loading}
            >
              Refresh
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'connecting' : status?.reachable ? 'connected' : 'disconnected'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'Could not authenticate with GitHub.'}
          <span className="alert-hint">
            Check that the token has access to the repos and is not expired. Retrying automatically every 30
            seconds.
          </span>
        </div>
      )}

      {fatalError && <div className="alert">{fatalError}</div>}

      <div className="grid grid-4">
        <Card title="To review">
          <span className="big-number">{reviewCount}</span>
          <span className="muted">PRs where you were asked to review</span>
        </Card>
        <Card title="My PRs">
          <span className="big-number">{mineCount}</span>
          <span className="muted">opened by you</span>
        </Card>
        <Card title="Failing checks">
          <span className="big-number">{failingChecks}</span>
          <span className="muted">PRs with failing checks</span>
        </Card>
        <Card title="Actions">
          <span className="big-number">{failedRuns}</span>
          <span className="muted">
            failing · {activeRuns} in progress
          </span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {repos.length > 0 && (
            <label className="field">
              <span>Repo</span>
              <select value={repo} onChange={(event) => setRepo(event.target.value)}>
                <option value="">all</option>
                {repos.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}

          {tab === 'actions' && (
            <label className="field">
              <span>Show</span>
              <select
                value={runFilter}
                onChange={(event) => setRunFilter(event.target.value as RunFilter)}
              >
                <option value="all">all</option>
                <option value="failing">failing</option>
                <option value="active">in progress</option>
              </select>
            </label>
          )}

          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder={tab === 'pulls' ? 'title, repo, author…' : 'workflow, branch, event…'}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="tabs">
        {(['pulls', 'actions'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'pulls' ? 'Pull requests' : 'Actions'}
            <span className="tab-count">{item === 'pulls' ? pullRequests.length : runs.length}</span>
          </button>
        ))}
      </div>

      {tab === 'pulls' && (
        <div className="table-wrap">
          {overview?.errors.pullRequests && (
            <div className="alert alert-tight">{overview.errors.pullRequests}</div>
          )}
          <table className="table">
            <thead>
              <tr>
                <th>PR</th>
                <th>Author</th>
                <th>Checks</th>
                <th>Review</th>
                <th className="num">Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredPulls.map((pr) => (
                <PullRequestRow
                  key={pr.id}
                  pr={pr}
                  onReview={() => {
                    storeReview(pr);
                    setReviewTarget(pr);
                  }}
                  onDelete={() => void deleteReview(pr)}
                  deleting={deleting === pr.id}
                />
              ))}
            </tbody>
          </table>
          {filteredPulls.length === 0 && !overview?.errors.pullRequests && (
            <p className="table-empty">
              {loading ? 'Loading PRs…' : 'No matching PRs.'}
            </p>
          )}
        </div>
      )}

      {tab === 'actions' && (
        <div className="table-wrap">
          {overview?.errors.runs && <div className="alert alert-tight">{overview.errors.runs}</div>}
          <table className="table">
            <thead>
              <tr>
                <th>Workflow</th>
                <th>Repo</th>
                <th>Branch</th>
                <th>Event</th>
                <th>Status</th>
                <th className="num">Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredRuns.map((run) => (
                <tr key={`${run.repo}-${run.id}`}>
                  <td>
                    <div className="cell-stack">
                      <span className="mono strong">{run.name}</span>
                      <span className="sub" title={run.title}>
                        {run.title || '—'}
                      </span>
                    </div>
                  </td>
                  <td className="mono dim">{run.repo}</td>
                  <td className="mono dim">{run.branch}</td>
                  <td className="mono dim">{run.event}</td>
                  <td>
                    <span className={`badge badge-${runTone(run)}`}>{runLabel(run)}</span>
                  </td>
                  <td className="num mono dim">
                    {formatAge(Math.max(0, (Date.now() - new Date(run.updatedAt).getTime()) / 1000))}
                  </td>
                  <td className="actions-cell">
                    <a className="icon-link" href={run.url} target="_blank" rel="noreferrer" aria-label="Open run">
                      ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredRuns.length === 0 && !overview?.errors.runs && (
            <p className="table-empty">
              {loading
                ? 'Loading runs…'
                : runFilter === 'failing'
                  ? 'No failing runs.'
                  : runFilter === 'active'
                    ? 'No runs in progress.'
                    : 'No matching recent runs.'}
            </p>
          )}
        </div>
      )}
    </>
  );
}
