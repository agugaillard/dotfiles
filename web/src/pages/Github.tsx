import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { CopyLinkButton, EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  formatAge,
  pullRequestLabel,
  type GithubOverview,
  type GithubPullRequest,
  type GithubRun,
  type GithubStatus,
} from '../lib/api';
import GithubReview from './GithubReview';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { profileStorageKey } from '../lib/profile';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { useUI } from '../ui';

type Tab = 'pulls' | 'actions';
type PullFilter = 'all' | 'review' | 'mine' | 'failing' | 'draft' | 'archived';
type PullSort = 'updated' | 'attention' | 'repo';
type RunFilter = 'all' | 'failing' | 'active' | 'success';

const FAILED_CONCLUSIONS = new Set([
  'failure',
  'timed_out',
  'startup_failure',
  'action_required',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function checksTone(state: string | null): 'ok' | 'bad' | 'warn' | 'neutral' {
  if (!state) return 'neutral';
  if (state === 'SUCCESS') return 'ok';
  if (state === 'FAILURE' || state === 'ERROR') return 'bad';
  return 'warn';
}

function reviewTone(decision: string | null): 'ok' | 'bad' | 'warn' | 'neutral' {
  if (!decision) return 'neutral';
  if (decision === 'APPROVED') return 'ok';
  if (decision === 'CHANGES_REQUESTED') return 'bad';
  return 'warn';
}

function runTone(run: GithubRun): 'ok' | 'bad' | 'warn' | 'neutral' {
  if (run.status !== 'completed') {
    return run.status === 'in_progress' || run.status === 'queued' ? 'warn' : 'neutral';
  }
  if (run.conclusion === 'success') return 'ok';
  if (run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion)) return 'bad';
  return 'neutral';
}

function runLabel(run: GithubRun, t: I18nContextValue['t']): string {
  if (run.status !== 'completed') {
    if (run.status === 'in_progress') return t('In progress', 'En progreso');
    if (run.status === 'queued') return t('Queued', 'En cola');
    return run.status.replace('_', ' ');
  }
  if (run.conclusion === 'success') return t('Success', 'Éxito');
  if (run.conclusion === 'failure') return t('Failed', 'Falló');
  if (run.conclusion === 'timed_out') return t('Timed out', 'Tiempo agotado');
  if (run.conclusion === 'cancelled') return t('Cancelled', 'Cancelado');
  if (run.conclusion === 'skipped') return t('Skipped', 'Omitido');
  return run.conclusion ?? t('Completed', 'Completado');
}

function reviewLabel(
  decision: string | null,
  t: I18nContextValue['t'],
): string {
  if (!decision) return t('No review', 'Sin revisión');
  if (decision === 'APPROVED') return t('Approved', 'Aprobado');
  if (decision === 'CHANGES_REQUESTED') {
    return t('Changes requested', 'Cambios solicitados');
  }
  if (decision === 'REVIEW_REQUIRED') {
    return t('Review required', 'Revisión requerida');
  }
  return decision.toLowerCase().replace(/_/g, ' ');
}

function checksLabel(
  state: string | null,
  t: I18nContextValue['t'],
): string {
  if (!state) return t('No checks', 'Sin checks');
  if (state === 'SUCCESS') return t('Passing', 'Pasando');
  if (state === 'FAILURE') return t('Failing', 'Fallando');
  if (state === 'ERROR') return t('Error', 'Error');
  if (state === 'PENDING') return t('Running', 'En curso');
  return state.toLowerCase();
}

function isInactive(pr: GithubPullRequest): boolean {
  return pr.state === 'CLOSED' || pr.state === 'MERGED';
}

function isMyPr(pr: GithubPullRequest, login: string | null | undefined): boolean {
  if (!login) return false;
  return pr.author.toLowerCase() === login.toLowerCase();
}

function isFailingPr(pr: GithubPullRequest): boolean {
  return !isInactive(pr) && (pr.checks === 'FAILURE' || pr.checks === 'ERROR');
}

function prAttentionScore(
  pr: GithubPullRequest,
  login: string | null | undefined,
): number {
  if (isInactive(pr)) return 99;
  let score = 10;
  if (isFailingPr(pr)) score -= 5;
  if (!isMyPr(pr, login) && pr.reviewDecision !== 'APPROVED') score -= 3;
  if (pr.reviewDecision === 'CHANGES_REQUESTED') score -= 2;
  if (pr.isDraft) score += 4;
  return score;
}

function ageLabel(isoDate: string): string {
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return '—';
  return formatAge(Math.max(0, (Date.now() - ts) / 1000));
}

function authorInitials(login: string): string {
  const clean = login.replace(/^@/, '').trim();
  if (!clean || clean === '—') return '?';
  const parts = clean.split(/[-_.\s]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function shortRepoName(repo: string): string {
  return repo.split('/').pop() ?? repo;
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <div className="git-setup-wrap">
      <div className="git-setup-card">
        <div className="git-setup-icon">
          <Icon name="git" width={22} height={22} />
        </div>
        <div className="git-setup-body">
          <h2>{t('Connect GitHub to track PRs & reviews', 'Conecta GitHub para gestionar PRs y revisiones')}</h2>
          <p className="muted-block">
            {t(
              'The dashboard uses the GitHub REST and GraphQL APIs with a read-only token stored only on the backend. No gh CLI required.',
              'El panel usa las APIs REST y GraphQL de GitHub con un token de solo lectura almacenado solo en el backend. No necesitas instalar el CLI gh.',
            )}
          </p>
          <ol className="git-setup-steps">
            <li>
              {t('Create a', 'Crea un')}{' '}
              <a
                className="inline-link"
                href="https://github.com/settings/tokens?type=beta"
                target="_blank"
                rel="noreferrer"
              >
                {t('fine-grained read-only token', 'token de grano fino de solo lectura')}
              </a>{' '}
              {t(
                'with Metadata, Contents, Issues, Pull requests, Actions, and Checks permissions.',
                'con permisos Metadata, Contents, Issues, Pull requests, Actions y Checks.',
              )}
            </li>
            <li>
              {t(
                'Add a GitHub account in Settings → Integrations and paste your token and repositories.',
                'Añade una cuenta de GitHub en Ajustes → Integraciones y pega tu token y repositorios.',
              )}
            </li>
          </ol>
          <div className="git-setup-actions">
            <Link className="btn btn-primary" to="/settings">
              <Icon name="settings" width={14} height={14} />
              {t('Open Settings', 'Abrir Ajustes')}
            </Link>
            <a
              className="btn"
              href="https://github.com/settings/tokens?type=beta"
              target="_blank"
              rel="noreferrer"
            >
              {t('Create token', 'Crear token')}
              <Icon name="external" width={13} height={13} />
            </a>
          </div>
        </div>
      </div>
      {error && <div className="alert mt">{error}</div>}
    </div>
  );
}

function PullRequestCard({
  pr,
  login,
  grouped,
  focused,
  onFocus,
  onReview,
  onDelete,
  deleting,
}: {
  pr: GithubPullRequest;
  login: string | null | undefined;
  grouped?: boolean;
  focused: boolean;
  onFocus: () => void;
  onReview: () => void;
  onDelete: () => void;
  deleting: boolean;
}) {
  const { t } = useI18n();
  const inactive = isInactive(pr);
  const mine = isMyPr(pr, login);
  const needsReview = !inactive && !mine && !pr.isDraft;
  const failing = isFailingPr(pr);
  const cTone = checksTone(pr.checks);
  const rTone = reviewTone(pr.reviewDecision);

  const stateClass = inactive
    ? pr.state === 'MERGED'
      ? 'is-merged'
      : 'is-closed'
    : pr.isDraft
      ? 'is-draft'
      : 'is-open';

  const rowClasses = [
    'git-pr-row',
    inactive ? 'is-inactive' : '',
    failing ? 'is-failing' : '',
    needsReview && !failing ? 'is-needs-review' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      role="listitem"
      onMouseEnter={onFocus}
      onClick={() => {
        if (!inactive) onReview();
      }}
    >
      <div className={`git-pr-state-icon ${stateClass}`} aria-hidden="true">
        <Icon
          name={pr.state === 'MERGED' ? 'git-merge' : 'pull-request'}
          width={15}
          height={15}
        />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          {inactive ? (
            <span className="git-pr-title">{pr.title}</span>
          ) : (
            <button
              type="button"
              className="git-pr-title git-pr-title-btn"
              onClick={(event) => {
                event.stopPropagation();
                onReview();
              }}
            >
              {pr.title}
            </button>
          )}
          <div className="git-pr-inline-tags">
            {pr.isDraft && !inactive && (
              <span className="git-tag git-tag-muted">
                {t('Draft', 'Borrador')}
              </span>
            )}
            {inactive && (
              <span className={`git-tag ${pr.state === 'MERGED' ? 'git-tag-merged' : 'git-tag-muted'}`}>
                {pr.state === 'MERGED' ? t('Merged', 'Fusionado') : t('Closed', 'Cerrado')}
              </span>
            )}
            {!grouped && needsReview && (
              <span className="git-tag git-tag-accent">
                {t('Review requested', 'Revisión pedida')}
              </span>
            )}
            {!grouped && !inactive && mine && (
              <span className="git-tag git-tag-subtle">
                {t('Yours', 'Tuyo')}
              </span>
            )}
          </div>
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono">{pullRequestLabel(pr.repo, pr.number)}</span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-author-chip">
            <span className="git-author-avatar" aria-hidden="true">
              {authorInitials(pr.author)}
            </span>
            <span className="mono">{pr.author}</span>
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-meta-time mono" title={new Date(pr.updatedAt).toLocaleString()}>
            {ageLabel(pr.updatedAt)}
          </span>
          {pr.approvedBy?.length > 0 && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span
                className="git-approvers-chip"
                title={t('Approved by {names}', 'Aprobado por {names}', {
                  names: pr.approvedBy.join(', '),
                })}
              >
                <Icon name="check-circle" width={12} height={12} />
                {pr.approvedBy.join(', ')}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="git-pr-signals">
        {!inactive && (
          <>
            <span
              className={`git-signal-pill tone-${cTone}`}
              title={t('CI checks: {status}', 'Comprobaciones CI: {status}', {
                status: checksLabel(pr.checks, t),
              })}
            >
              <span className={`git-status-dot tone-${cTone}${pr.checks === 'PENDING' ? ' is-pulse' : ''}`} />
              <span>{checksLabel(pr.checks, t)}</span>
            </span>

            {pr.reviewDecision && (
              <span
                className={`git-signal-pill tone-${rTone}`}
                title={reviewLabel(pr.reviewDecision, t)}
              >
                {pr.reviewDecision === 'APPROVED' ? (
                  <Icon name="check-circle" width={12} height={12} />
                ) : pr.reviewDecision === 'CHANGES_REQUESTED' ? (
                  <Icon name="x-circle" width={12} height={12} />
                ) : (
                  <Icon name="eye" width={12} height={12} />
                )}
                <span>{reviewLabel(pr.reviewDecision, t)}</span>
              </span>
            )}
          </>
        )}
      </div>

      <div
        className="git-pr-actions"
        onClick={(event) => event.stopPropagation()}
      >
        <CopyLinkButton
          url={pr.url}
          label={t('Copy link to {pr}', 'Copiar enlace a {pr}', {
            pr: pullRequestLabel(pr.repo, pr.number),
          })}
        />
        <a
          className="icon-link"
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          title={t('Open in GitHub', 'Abrir en GitHub')}
          aria-label={t('Open in GitHub', 'Abrir en GitHub')}
        >
          <Icon name="external" width={14} height={14} />
        </a>
        {inactive ? (
          <button
            className="git-pr-delete-btn"
            type="button"
            onClick={onDelete}
            disabled={deleting}
            title={t(
              'Delete saved Basic, Guided and AI data for {pr}',
              'Eliminar datos guardados de Básica, Guiada e IA de {pr}',
              { pr: pullRequestLabel(pr.repo, pr.number) },
            )}
            aria-label={t(
              'Delete saved review for {pr}',
              'Eliminar la revisión guardada de {pr}',
              { pr: pullRequestLabel(pr.repo, pr.number) },
            )}
          >
            <Icon name="trash" width={14} height={14} />
          </button>
        ) : (
          <button
            type="button"
            className="git-pr-open-btn"
            onClick={onReview}
            title={t('Open review workbench', 'Abrir mesa de revisión')}
          >
            <span>{t('Review', 'Revisar')}</span>
            <Icon name="chevron-right" width={13} height={13} />
          </button>
        )}
      </div>
    </div>
  );
}

function ActionRunRow({ run }: { run: GithubRun }) {
  const { t } = useI18n();
  const tone = runTone(run);
  const active = run.status === 'in_progress' || run.status === 'queued';

  return (
    <a
      className={`git-run-row tone-${tone}`}
      href={run.url}
      target="_blank"
      rel="noreferrer"
    >
      <div className={`git-run-status-icon tone-${tone}`}>
        {active ? (
          <span className="git-status-dot tone-warn is-pulse" />
        ) : tone === 'ok' ? (
          <Icon name="check-circle" width={15} height={15} />
        ) : tone === 'bad' ? (
          <Icon name="x-circle" width={15} height={15} />
        ) : (
          <Icon name="clock" width={15} height={15} />
        )}
      </div>

      <div className="git-run-main">
        <div className="git-run-title-line">
          <span className="git-run-name">{run.name}</span>
          {run.title && (
            <span className="git-run-subtitle" title={run.title}>
              {run.title}
            </span>
          )}
        </div>
        <div className="git-run-meta-line">
          <span className="git-pr-id mono">{shortRepoName(run.repo)}</span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-branch-pill mono">
            <Icon name="branch" width={11} height={11} />
            {run.branch}
          </span>
          <span className="git-event-pill mono">{run.event}</span>
        </div>
      </div>

      <div className="git-run-right">
        <span className={`git-signal-pill tone-${tone}`}>
          <span className={`git-status-dot tone-${tone}${active ? ' is-pulse' : ''}`} />
          {runLabel(run, t)}
        </span>
        <span className="git-meta-time mono" title={new Date(run.updatedAt).toLocaleString()}>
          {ageLabel(run.updatedAt)}
        </span>
        <span className="git-run-ext" aria-hidden="true">
          <Icon name="external" width={13} height={13} />
        </span>
      </div>
    </a>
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
  const { t, locale } = useI18n();
  const { accountId } = useIntegrationAccounts('github', 'xj-github-account');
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
  const [prFilter, setPrFilter] = useState<PullFilter>('all');
  const [prSort, setPrSort] = useState<PullSort>('updated');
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
  const [focusedPrId, setFocusedPrId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const loadStatus = useCallback(
    async (silent = false) => {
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
          error:
            err instanceof Error
              ? err.message
              : t('Could not query GitHub', 'No se pudo consultar GitHub'),
        });
      } finally {
        if (!silent) setStatusLoading(false);
      }
    },
    [accountId, t],
  );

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
        setFatalError(
          err instanceof Error
            ? err.message
            : t('Could not read GitHub', 'No se pudo leer GitHub'),
        );
        void loadStatus(true);
      } finally {
        setLoading(false);
      }
    },
    [accountId, reachable, loadStatus, t],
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
  const runs = overview?.runs ?? [];
  const repos = overview?.repos ?? status?.repos ?? [];
  const login = status?.login;
  const rate = overview?.rate ?? status?.rate;

  const openPulls = useMemo(
    () => pullRequests.filter((pr) => !isInactive(pr)),
    [pullRequests],
  );
  const archivedPulls = useMemo(
    () => pullRequests.filter(isInactive),
    [pullRequests],
  );
  const draftPulls = useMemo(
    () => openPulls.filter((pr) => pr.isDraft),
    [openPulls],
  );
  const failingPulls = useMemo(
    () => openPulls.filter(isFailingPr),
    [openPulls],
  );
  const reviewQueuePulls = useMemo(
    () => openPulls.filter((pr) => !isMyPr(pr, login)),
    [openPulls, login],
  );
  const myPulls = useMemo(
    () => openPulls.filter((pr) => isMyPr(pr, login)),
    [openPulls, login],
  );

  const reviewCount = login ? reviewQueuePulls.length : (overview?.counts.review ?? 0);
  const mineCount = login ? myPulls.length : (overview?.counts.mine ?? 0);
  const failingChecks = failingPulls.length;
  const failedRuns = runs.filter(
    (run) =>
      run.status === 'completed' &&
      run.conclusion &&
      FAILED_CONCLUSIONS.has(run.conclusion),
  ).length;
  const activeRuns = runs.filter(
    (run) => run.status === 'in_progress' || run.status === 'queued',
  ).length;

  const term = search.trim().toLowerCase();
  const repoName = repo.toLowerCase();

  const filteredPulls = useMemo(() => {
    const list = pullRequests.filter((pr) => {
      if (repoName && pr.repo.toLowerCase() !== repoName) return false;
      if (prFilter === 'review' && (isInactive(pr) || isMyPr(pr, login))) return false;
      if (prFilter === 'mine' && (isInactive(pr) || !isMyPr(pr, login))) return false;
      if (prFilter === 'failing' && !isFailingPr(pr)) return false;
      if (prFilter === 'draft' && (isInactive(pr) || !pr.isDraft)) return false;
      if (prFilter === 'archived' && !isInactive(pr)) return false;
      if (!term) return true;
      return (
        pr.title.toLowerCase().includes(term) ||
        pr.repo.toLowerCase().includes(term) ||
        pr.author.toLowerCase().includes(term) ||
        `#${pr.number}`.includes(term) ||
        pullRequestLabel(pr.repo, pr.number).toLowerCase().includes(term)
      );
    });

    const sorted = [...list];
    if (prSort === 'attention') {
      sorted.sort((a, b) => {
        const diff = prAttentionScore(a, login) - prAttentionScore(b, login);
        return diff !== 0 ? diff : b.updatedAt.localeCompare(a.updatedAt);
      });
    } else if (prSort === 'repo') {
      sorted.sort((a, b) => {
        const diff = a.repo.localeCompare(b.repo);
        return diff !== 0 ? diff : b.updatedAt.localeCompare(a.updatedAt);
      });
    } else {
      sorted.sort((a, b) => {
        const inactiveDiff = Number(isInactive(a)) - Number(isInactive(b));
        return inactiveDiff !== 0
          ? inactiveDiff
          : b.updatedAt.localeCompare(a.updatedAt);
      });
    }
    return sorted;
  }, [pullRequests, repoName, prFilter, login, term, prSort]);

  const shouldGroupPulls =
    prFilter === 'all' && !term && prSort === 'updated' && Boolean(login);

  const groupedPulls = useMemo(() => {
    if (!shouldGroupPulls) return null;
    const toReview = filteredPulls.filter(
      (pr) => !isInactive(pr) && !isMyPr(pr, login),
    );
    const mine = filteredPulls.filter(
      (pr) => !isInactive(pr) && isMyPr(pr, login),
    );
    const archived = filteredPulls.filter(isInactive);
    const sections: {
      id: string;
      title: string;
      tone?: 'accent' | 'muted';
      items: GithubPullRequest[];
    }[] = [];
    if (toReview.length > 0) {
      sections.push({
        id: 'review',
        title: t('Needs your review', 'Pendientes de tu revisión'),
        tone: 'accent',
        items: toReview,
      });
    }
    if (mine.length > 0) {
      sections.push({
        id: 'mine',
        title: t('Your pull requests', 'Tus pull requests'),
        items: mine,
      });
    }
    if (archived.length > 0) {
      sections.push({
        id: 'archived',
        title: t('Saved reviews (closed / merged)', 'Revisiones guardadas (cerrados / fusionados)'),
        tone: 'muted',
        items: archived,
      });
    }
    return sections;
  }, [shouldGroupPulls, filteredPulls, login, t]);

  const orderedVisiblePulls = useMemo(() => {
    if (!groupedPulls) return filteredPulls;
    return groupedPulls.flatMap((section) => section.items);
  }, [groupedPulls, filteredPulls]);

  const filteredRuns = useMemo(
    () =>
      runs.filter((run) => {
        if (repo && run.repo !== repo) return false;
        if (runFilter === 'failing') {
          if (
            !(
              run.status === 'completed' &&
              run.conclusion &&
              FAILED_CONCLUSIONS.has(run.conclusion)
            )
          ) {
            return false;
          }
        }
        if (
          runFilter === 'active' &&
          run.status !== 'in_progress' &&
          run.status !== 'queued'
        ) {
          return false;
        }
        if (
          runFilter === 'success' &&
          !(run.status === 'completed' && run.conclusion === 'success')
        ) {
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

  const openPrReview = useCallback((pr: GithubPullRequest) => {
    if (isInactive(pr)) return;
    storeReview(pr);
    setReviewTarget(pr);
  }, []);

  // Keyboard navigation in PR hub (when not inside a PR review)
  useEffect(() => {
    if (reviewTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) {
        if (event.key === 'Escape' && document.activeElement === searchRef.current) {
          if (search) setSearch('');
          searchRef.current?.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        void loadStatus(true);
        void loadOverview(true);
        return;
      }
      if (tab !== 'pulls' || orderedVisiblePulls.length === 0) return;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedPrId((current) => {
          const idx = orderedVisiblePulls.findIndex((item) => item.id === current);
          const next = idx < 0 ? 0 : Math.min(orderedVisiblePulls.length - 1, idx + 1);
          return orderedVisiblePulls[next]?.id ?? null;
        });
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedPrId((current) => {
          const idx = orderedVisiblePulls.findIndex((item) => item.id === current);
          const next = idx <= 0 ? 0 : idx - 1;
          return orderedVisiblePulls[next]?.id ?? null;
        });
      } else if (event.key === 'Enter' && focusedPrId) {
        const match = orderedVisiblePulls.find((item) => item.id === focusedPrId);
        if (match && !isInactive(match)) {
          event.preventDefault();
          openPrReview(match);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    reviewTarget,
    tab,
    orderedVisiblePulls,
    focusedPrId,
    openPrReview,
    search,
    loadStatus,
    loadOverview,
  ]);

  const deleteReview = async (pr: GithubPullRequest) => {
    const ok = await ui.confirm({
      title: t('Delete saved review', 'Eliminar revisión guardada'),
      message: t(
        'Delete all Basic, Guided and AI data for {pr}? This also removes its comments and saved OpenCode sessions.',
        '¿Eliminar todos los datos de Básica, Guiada e IA de {pr}? Esto también elimina sus comentarios y las sesiones de OpenCode guardadas.',
        { pr: pullRequestLabel(pr.repo, pr.number) },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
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
      ui.toast(
        t('Deleted saved review for {pr}', 'Revisión guardada eliminada de {pr}', {
          pr: pullRequestLabel(pr.repo, pr.number),
        }),
        'ok',
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not delete the saved review',
              'No se pudo eliminar la revisión guardada',
            ),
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
    return <SetupHelp error={status.error} />;
  }

  const togglePullKpi = (next: PullFilter) => {
    setTab('pulls');
    setPrFilter((current) => (tab === 'pulls' && current === next ? 'all' : next));
  };

  const openActionsKpi = () => {
    if (tab === 'actions' && runFilter !== 'all') {
      setRunFilter('all');
      return;
    }
    setTab('actions');
    if (failedRuns > 0) setRunFilter('failing');
    else if (activeRuns > 0) setRunFilter('active');
    else setRunFilter('all');
  };

  const hasActiveFilters =
    Boolean(term) ||
    Boolean(repo) ||
    (tab === 'pulls' ? prFilter !== 'all' : runFilter !== 'all');

  const clearAllFilters = () => {
    setSearch('');
    setRepo('');
    setPrFilter('all');
    setRunFilter('all');
  };

  return (
    <div className="git-hub">
      <div className="git-topbar">
        <div className="git-segmented" role="tablist" aria-label={t('Git views', 'Vistas de Git')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pulls'}
            className={`git-segmented-btn${tab === 'pulls' ? ' is-active' : ''}`}
            onClick={() => setTab('pulls')}
          >
            <Icon name="pull-request" width={14} height={14} />
            <span>{t('Pull requests', 'Pull requests')}</span>
            <span className="git-segmented-count">{openPulls.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'actions'}
            className={`git-segmented-btn${tab === 'actions' ? ' is-active' : ''}`}
            onClick={() => setTab('actions')}
          >
            <Icon name="play" width={13} height={13} />
            <span>{t('Actions', 'Actions')}</span>
            {activeRuns > 0 && (
              <span
                className="git-status-dot tone-warn is-pulse"
                title={t('{count} in progress', '{count} en progreso', { count: activeRuns })}
              />
            )}
            <span className="git-segmented-count">{runs.length}</span>
          </button>
        </div>

        <div className="git-topbar-right">
          <div
            className={`git-connection-chip${
              statusLoading ? ' is-loading' : status?.reachable ? ' is-ok' : ' is-bad'
            }`}
            title={
              status?.reachable
                ? t('Connected to GitHub as @{login}', 'Conectado a GitHub como @{login}', {
                    login: status.login ?? '—',
                  })
                : status?.error ?? t('Connecting to GitHub…', 'Conectando con GitHub…')
            }
          >
            <span
              className={`git-status-dot ${
                statusLoading
                  ? 'tone-warn is-pulse'
                  : status?.reachable
                    ? 'tone-ok'
                    : 'tone-bad'
              }`}
            />
            <span className="mono">
              {statusLoading
                ? t('connecting…', 'conectando…')
                : status?.reachable
                  ? `@${status.login ?? 'github'}`
                  : t('disconnected', 'desconectado')}
            </span>
            {status?.reachable && repos.length > 0 && (
              <span className="git-connection-sub">
                · {repos.length} {repos.length === 1 ? t('repo', 'repo') : t('repos', 'repos')}
              </span>
            )}
          </div>

          {rate && (
            <span
              className="git-rate-pill mono"
              title={t('GitHub API rate limit remaining', 'Límite restante de la API de GitHub')}
            >
              {rate.remaining.toLocaleString()}/{rate.limit.toLocaleString()}
            </span>
          )}

          {lastUpdated && (
            <span className="git-updated-at mono">
              {loading
                ? t('syncing…', 'sincronizando…')
                : lastUpdated.toLocaleTimeString(locale, {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
            </span>
          )}

          <button
            type="button"
            className={`btn git-refresh-btn${loading ? ' is-spinning' : ''}`}
            onClick={() => {
              void loadStatus(true);
              void loadOverview(true);
            }}
            disabled={loading}
            title={t('Refresh GitHub data (R)', 'Actualizar datos de GitHub (R)')}
          >
            <Icon name="refresh" width={13} height={13} />
            <span>{t('Refresh', 'Actualizar')}</span>
          </button>
        </div>
      </div>

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ??
            t('Could not authenticate with GitHub.', 'No se pudo autenticar con GitHub.')}
          <span className="alert-hint">
            {t(
              'Check that the token has access to the repos and is not expired. Retrying automatically every 30 seconds.',
              'Comprueba que el token tiene acceso a los repositorios y no ha caducado. Se reintentará automáticamente cada 30 segundos.',
            )}
          </span>
        </div>
      )}

      {fatalError && <div className="alert">{fatalError}</div>}

      <div className="git-kpi-strip">
        <button
          type="button"
          className={`git-kpi-card${
            tab === 'pulls' && prFilter === 'review' ? ' is-active' : ''
          }${reviewCount > 0 ? ' has-attention' : ''}`}
          onClick={() => togglePullKpi('review')}
        >
          <div className="git-kpi-head">
            <span className="git-kpi-label">{t('To review', 'Por revisar')}</span>
            <span className="git-kpi-icon">
              <Icon name="eye" width={14} height={14} />
            </span>
          </div>
          <div className="git-kpi-value">{reviewCount}</div>
          <div className="git-kpi-sub">
            {t('Awaiting your review', 'Esperando tu revisión')}
          </div>
        </button>

        <button
          type="button"
          className={`git-kpi-card${
            tab === 'pulls' && prFilter === 'mine' ? ' is-active' : ''
          }`}
          onClick={() => togglePullKpi('mine')}
        >
          <div className="git-kpi-head">
            <span className="git-kpi-label">{t('My PRs', 'Mis PRs')}</span>
            <span className="git-kpi-icon">
              <Icon name="pull-request" width={14} height={14} />
            </span>
          </div>
          <div className="git-kpi-value">{mineCount}</div>
          <div className="git-kpi-sub">
            {draftPulls.length > 0
              ? t('{count} draft', '{count} borrador', { count: draftPulls.length })
              : t('Opened by you', 'Abiertos por ti')}
          </div>
        </button>

        <button
          type="button"
          className={`git-kpi-card${
            tab === 'pulls' && prFilter === 'failing' ? ' is-active' : ''
          }${failingChecks > 0 ? ' is-danger' : ''}`}
          onClick={() => togglePullKpi('failing')}
        >
          <div className="git-kpi-head">
            <span className="git-kpi-label">{t('Failing checks', 'Checks fallidos')}</span>
            <span className="git-kpi-icon">
              <Icon name="x-circle" width={14} height={14} />
            </span>
          </div>
          <div className="git-kpi-value">{failingChecks}</div>
          <div className="git-kpi-sub">
            {failingChecks === 0
              ? t('All open PRs clean', 'Todos los PRs limpios')
              : t('PRs need CI fixes', 'PRs con CI fallando')}
          </div>
        </button>

        <button
          type="button"
          className={`git-kpi-card${tab === 'actions' ? ' is-active' : ''}${
            failedRuns > 0 ? ' is-danger' : ''
          }`}
          onClick={openActionsKpi}
        >
          <div className="git-kpi-head">
            <span className="git-kpi-label">{t('Actions', 'Actions')}</span>
            <span className="git-kpi-icon">
              <Icon name="play" width={14} height={14} />
            </span>
          </div>
          <div className="git-kpi-value">
            {failedRuns}
            {activeRuns > 0 && (
              <span className="git-kpi-live-badge">
                <span className="git-status-dot tone-warn is-pulse" />
                {activeRuns}
              </span>
            )}
          </div>
          <div className="git-kpi-sub">
            {t('failing · {count} running', 'fallidos · {count} en curso', {
              count: activeRuns,
            })}
          </div>
        </button>
      </div>

      <div className="git-filter-bar">
        <div className="git-filter-row-main">
          <div className="git-search-wrap">
            <Icon name="search" width={14} height={14} />
            <input
              ref={searchRef}
              type="search"
              placeholder={
                tab === 'pulls'
                  ? t('Filter PRs by title, #number, repo, author…', 'Filtrar PRs por título, #número, repo, autor…')
                  : t('Filter workflows, branches, events…', 'Filtrar workflows, ramas, eventos…')
              }
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <button
                type="button"
                className="git-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            ) : (
              <kbd className="git-search-kbd">/</kbd>
            )}
          </div>

          <div className="git-filter-controls">
            {repos.length > 0 && (
              <select
                className="git-select"
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
                aria-label={t('Filter by repository', 'Filtrar por repositorio')}
              >
                <option value="">{t('All repos', 'Todos los repos')}</option>
                {repos.map((item) => (
                  <option key={item} value={item}>
                    {shortRepoName(item)}
                  </option>
                ))}
              </select>
            )}

            {tab === 'pulls' && (
              <select
                className="git-select"
                value={prSort}
                onChange={(event) => setPrSort(event.target.value as PullSort)}
                aria-label={t('Sort pull requests', 'Ordenar pull requests')}
              >
                <option value="updated">{t('Recently updated', 'Actualizados recientemente')}</option>
                <option value="attention">{t('Needs attention', 'Requiere atención')}</option>
                <option value="repo">{t('By repository', 'Por repositorio')}</option>
              </select>
            )}
          </div>
        </div>

        {tab === 'pulls' ? (
          <div className="git-filter-pills" role="group" aria-label={t('PR filters', 'Filtros de PR')}>
            {(
              [
                { id: 'all', label: t('All', 'Todos'), count: pullRequests.length },
                { id: 'review', label: t('To review', 'Por revisar'), count: reviewCount },
                { id: 'mine', label: t('Mine', 'Míos'), count: mineCount },
                ...(failingChecks > 0
                  ? [{ id: 'failing' as const, label: t('Failing', 'Fallidos'), count: failingChecks }]
                  : []),
                ...(draftPulls.length > 0
                  ? [{ id: 'draft' as const, label: t('Drafts', 'Borradores'), count: draftPulls.length }]
                  : []),
                ...(archivedPulls.length > 0
                  ? [
                      {
                        id: 'archived' as const,
                        label: t('Saved', 'Guardados'),
                        count: archivedPulls.length,
                      },
                    ]
                  : []),
              ] as { id: PullFilter; label: string; count: number }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`git-pill-btn${prFilter === item.id ? ' is-active' : ''}${
                  item.id === 'failing' ? ' is-danger' : ''
                }`}
                onClick={() => setPrFilter(item.id)}
              >
                <span>{item.label}</span>
                <span className="git-pill-count">{item.count}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="git-filter-pills" role="group" aria-label={t('Run filters', 'Filtros de ejecuciones')}>
            {(
              [
                { id: 'all', label: t('All', 'Todos') },
                { id: 'failing', label: t('Failing', 'Fallidos') },
                { id: 'active', label: t('In progress', 'En curso') },
                { id: 'success', label: t('Succeeded', 'Exitosos') },
              ] as { id: RunFilter; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`git-pill-btn${runFilter === item.id ? ' is-active' : ''}`}
                onClick={() => setRunFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'pulls' && (
        <div className="git-content-area">
          {overview?.errors.pullRequests && (
            <div className="alert alert-tight">{overview.errors.pullRequests}</div>
          )}

          {loading && pullRequests.length === 0 ? (
            <div className="git-surface git-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : orderedVisiblePulls.length === 0 ? (
            <EmptyState
              icon="pull-request"
              title={
                hasActiveFilters
                  ? t('No matching pull requests', 'No hay pull requests coincidentes')
                  : t('All caught up', 'Todo al día')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Try clearing your search or switching to another filter.',
                      'Prueba limpiar la búsqueda o cambiar a otro filtro.',
                    )
                  : t(
                      'No open pull requests waiting for review or authored by you right now.',
                      'No hay pull requests abiertos esperando revisión o creados por ti en este momento.',
                    )
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : groupedPulls ? (
            <div className="git-pr-sections">
              {groupedPulls.map((section) => (
                <section key={section.id} className="git-pr-section">
                  <div className="git-section-head">
                    <span className={`git-section-title${section.tone ? ` tone-${section.tone}` : ''}`}>
                      {section.title}
                    </span>
                    <span className="git-section-count mono">{section.items.length}</span>
                  </div>
                  <div className="git-surface" role="list">
                    {section.items.map((pr) => (
                      <PullRequestCard
                        key={pr.id}
                        pr={pr}
                        login={login}
                        grouped
                        focused={focusedPrId === pr.id}
                        onFocus={() => setFocusedPrId(pr.id)}
                        onReview={() => openPrReview(pr)}
                        onDelete={() => void deleteReview(pr)}
                        deleting={deleting === pr.id}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="git-surface" role="list">
              {filteredPulls.map((pr) => (
                <PullRequestCard
                  key={pr.id}
                  pr={pr}
                  login={login}
                  focused={focusedPrId === pr.id}
                  onFocus={() => setFocusedPrId(pr.id)}
                  onReview={() => openPrReview(pr)}
                  onDelete={() => void deleteReview(pr)}
                  deleting={deleting === pr.id}
                />
              ))}
            </div>
          )}

          {orderedVisiblePulls.length > 0 && (
            <div className="git-footer-hints">
              <span>
                <kbd className="kbd">J</kbd> / <kbd className="kbd">K</kbd>{' '}
                {t('navigate', 'navegar')}
              </span>
              <span>
                <kbd className="kbd">Enter</kbd> {t('open review', 'abrir revisión')}
              </span>
              <span>
                <kbd className="kbd">/</kbd> {t('search', 'buscar')}
              </span>
              <span>
                <kbd className="kbd">R</kbd> {t('refresh', 'actualizar')}
              </span>
            </div>
          )}
        </div>
      )}

      {tab === 'actions' && (
        <div className="git-content-area">
          {overview?.errors.runs && (
            <div className="alert alert-tight">{overview.errors.runs}</div>
          )}

          {loading && runs.length === 0 ? (
            <div className="git-surface git-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : filteredRuns.length === 0 ? (
            <EmptyState
              icon="play"
              title={
                runFilter === 'failing'
                  ? t('No failing runs', 'No hay ejecuciones fallidas')
                  : runFilter === 'active'
                    ? t('No runs in progress', 'No hay ejecuciones en curso')
                    : t('No matching workflow runs', 'No hay ejecuciones coincidentes')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Adjust the status filter, repo, or search query to see other runs.',
                      'Ajusta el filtro de estado, repositorio o búsqueda para ver otras ejecuciones.',
                    )
                  : undefined
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="git-surface git-runs-list">
              {filteredRuns.map((run) => (
                <ActionRunRow key={`${run.repo}-${run.id}`} run={run} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
