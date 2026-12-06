import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIntegrationAccounts } from '../accounts';
import { Card, CopyLinkButton, PageHeader } from '../components';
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

function runLabel(run: GithubRun, t: I18nContextValue['t']): string {
  if (run.status !== 'completed') {
    if (run.status === 'in_progress') return t('in progress', 'en progreso');
    if (run.status === 'queued') return t('queued', 'en cola');
    return run.status.replace('_', ' ');
  }
  if (run.conclusion === 'success') return t('success', 'éxito');
  if (run.conclusion === 'failure') return t('failure', 'fallo');
  if (run.conclusion === 'cancelled') return t('cancelled', 'cancelado');
  if (run.conclusion === 'skipped') return t('skipped', 'omitido');
  return run.conclusion ?? t('completed', 'completado');
}

function reviewLabel(
  decision: string | null,
  t: I18nContextValue['t'],
): string {
  if (!decision) return '—';
  if (decision === 'APPROVED') return t('approved', 'aprobado');
  if (decision === 'CHANGES_REQUESTED') {
    return t('changes requested', 'cambios solicitados');
  }
  if (decision === 'REVIEW_REQUIRED') {
    return t('review required', 'revisión requerida');
  }
  return decision.toLowerCase().replace(/_/g, ' ');
}

function checksLabel(
  state: string | null,
  t: I18nContextValue['t'],
): string {
  if (!state) return t('no checks', 'sin comprobaciones');
  if (state === 'SUCCESS') return t('success', 'éxito');
  if (state === 'FAILURE') return t('failure', 'fallo');
  if (state === 'ERROR') return t('error', 'error');
  if (state === 'PENDING') return t('pending', 'pendiente');
  return state.toLowerCase();
}

function isInactive(pr: GithubPullRequest): boolean {
  return pr.state === 'CLOSED' || pr.state === 'MERGED';
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <>
      <Card title={t('GitHub token is missing', 'Falta el token de GitHub')}>
        <p className="muted-block">
          {t(
            'The dashboard uses the GitHub REST and GraphQL APIs with a read-only token. The token stays in the backend; it is never sent to the browser. You do not need to install the',
            'El panel usa las APIs REST y GraphQL de GitHub con un token de solo lectura. El token permanece en el backend; nunca se envía al navegador. No necesitas instalar el',
          )}{' '}
          <code>gh</code> {t('CLI.', 'CLI.')}
        </p>
        <p className="muted-block">
          {t(
            'Open',
            'Abre',
          )}{' '}
          <strong>{t('Settings → Integrations', 'Ajustes → Integraciones')}</strong>
          {t(
            ', add a GitHub account, and paste the token and repositories there.',
            ', añade una cuenta de GitHub y pega allí el token y los repositorios.',
          )}
        </p>
        <p className="muted-block">
          {t('Create a', 'Crea un')}{' '}
          <a className="inline-link" href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noreferrer">{t('fine-grained token', 'token de grano fino')}</a>{' '}
          {t(
            'read-only token with Metadata, Contents, Issues, Pull requests, Actions, and Checks permissions on the repos you want to see. Then reload this page.',
            'de solo lectura con permisos Metadata, Contents, Issues, Pull requests, Actions y Checks en los repositorios que quieras ver. Después recarga esta página.',
          )}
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
  const { t } = useI18n();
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
                  ? t(
                      'Closed pull request with saved review data',
                      'Pull request cerrado con datos de revisión guardados',
                    )
                  : t(
                      'Open the review for this pull request',
                      'Abrir la revisión de este pull request',
                    )
              }
            >
              {pullRequestLabel(pr.repo, pr.number)}
            </button>
            <CopyLinkButton
              url={pr.url}
              label={t('Copy link to {pr}', 'Copiar enlace a {pr}', {
                pr: pullRequestLabel(pr.repo, pr.number),
              })}
            />
            {pr.isDraft && (
              <span className="badge badge-neutral draft-badge">
                {t('draft', 'borrador')}
              </span>
            )}
            {inactive && (
              <span className="badge badge-neutral archived-badge">
                {pr.state === 'MERGED' ? t('merged', 'fusionado') : t('closed', 'cerrado')}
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
          {checksLabel(pr.checks, t)}
        </span>
      </td>
      <td>
        <div className="cell-stack review-review-cell">
          <span className={`badge badge-${reviewTone(pr.reviewDecision)}`}>
            {reviewLabel(pr.reviewDecision, t)}
          </span>
          {pr.approvedBy?.length > 0 && (
            <span
              className="sub review-approvers"
              title={t('Approved by {names}', 'Aprobado por {names}', {
                names: pr.approvedBy.join(', '),
              })}
            >
              {t('approved by {names}', 'aprobado por {names}', {
                names: pr.approvedBy.join(', '),
              })}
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
              title={t(
                'Delete the saved Basic, Guided and AI data for {pr}',
                'Eliminar los datos guardados de Básica, Guiada e IA de {pr}',
                { pr: pullRequestLabel(pr.repo, pr.number) },
              )}
              aria-label={t(
                'Delete saved review for {pr}',
                'Eliminar la revisión guardada de {pr}',
                { pr: pullRequestLabel(pr.repo, pr.number) },
              )}
            >
              ×
            </button>
          ) : (
            <a className="icon-link" href={pr.url} target="_blank" rel="noreferrer" aria-label={t('Open in GitHub', 'Abrir en GitHub')}>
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
  const { t, locale } = useI18n();
  const { accountId } = useIntegrationAccounts(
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
        error: err instanceof Error ? err.message : t('Could not query GitHub', 'No se pudo consultar GitHub'),
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, [accountId, t]);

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
        setFatalError(err instanceof Error ? err.message : t('Could not read GitHub', 'No se pudo leer GitHub'));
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
          : t('Could not delete the saved review', 'No se pudo eliminar la revisión guardada'),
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
          title="Git"
          subtitle={t(
            'Open PRs and GitHub Actions without leaving the dashboard.',
            'Abre PRs y GitHub Actions sin salir del panel.',
          )}
          actions={
            <>
              <span className="pill pill-bad">{t('no token', 'sin token')}</span>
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
        title="Git"
        subtitle={
          status?.reachable
            ? t(
                '@{login} · {repos} repos · {open} open PRs',
                '@{login} · {repos} repos · {open} PRs abiertos',
                {
                  login: status.login ?? '—',
                  repos: repos.length,
                  open: openPullRequests.length,
                },
              ) +
              (archivedPullRequests.length > 0
                ? t(
                    ' · {count} with saved reviews',
                    ' · {count} con revisiones guardadas',
                    { count: archivedPullRequests.length },
                  )
                : '')
            : t('Connecting to GitHub…', 'Conectando con GitHub…')
        }
        actions={
          <>
            {rate && (
              <span
                className="meta-info muted mono"
                title={t('API rate limit', 'Límite de peticiones de la API')}
              >
                API {rate.remaining}/{rate.limit}
              </span>
            )}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading
                  ? t('updating…', 'actualizando…')
                  : t('updated {time}', 'actualizado {time}', {
                      time: lastUpdated.toLocaleTimeString(locale),
                    })}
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
              {t('Refresh', 'Actualizar')}
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading
                ? t('connecting', 'conectando')
                : status?.reachable
                  ? t('connected', 'conectado')
                  : t('disconnected', 'desconectado')}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? t('Could not authenticate with GitHub.', 'No se pudo autenticar con GitHub.')}
          <span className="alert-hint">
            {t(
              'Check that the token has access to the repos and is not expired. Retrying automatically every 30 seconds.',
              'Comprueba que el token tiene acceso a los repositorios y no ha caducado. Se reintentará automáticamente cada 30 segundos.',
            )}
          </span>
        </div>
      )}

      {fatalError && <div className="alert">{fatalError}</div>}

      <div className="grid grid-4">
        <Card title={t('To review', 'Por revisar')}>
          <span className="big-number">{reviewCount}</span>
          <span className="muted">
            {t('PRs where you were asked to review', 'PRs en los que te pidieron revisión')}
          </span>
        </Card>
        <Card title={t('My PRs', 'Mis PRs')}>
          <span className="big-number">{mineCount}</span>
          <span className="muted">{t('opened by you', 'abiertos por ti')}</span>
        </Card>
        <Card title={t('Failing checks', 'Comprobaciones fallidas')}>
          <span className="big-number">{failingChecks}</span>
          <span className="muted">
            {t('PRs with failing checks', 'PRs con comprobaciones fallidas')}
          </span>
        </Card>
        <Card title="Actions">
          <span className="big-number">{failedRuns}</span>
          <span className="muted">
            {t('failing · {count} in progress', 'fallidos · {count} en curso', {
              count: activeRuns,
            })}
          </span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {repos.length > 0 && (
            <label className="field">
              <span>{t('Repo', 'Repo')}</span>
              <select value={repo} onChange={(event) => setRepo(event.target.value)}>
                <option value="">{t('all', 'todos')}</option>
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
              <span>{t('Show', 'Mostrar')}</span>
              <select
                value={runFilter}
                onChange={(event) => setRunFilter(event.target.value as RunFilter)}
              >
                <option value="all">{t('all', 'todos')}</option>
                <option value="failing">{t('failing', 'fallidos')}</option>
                <option value="active">{t('in progress', 'en curso')}</option>
              </select>
            </label>
          )}

          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              type="search"
              placeholder={
                tab === 'pulls'
                  ? t('title, repo, author…', 'título, repo, autor…')
                  : t('workflow, branch, event…', 'workflow, rama, evento…')
              }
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
            {item === 'pulls' ? t('Pull requests', 'Pull requests') : t('Actions', 'Actions')}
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
                <th>{t('Author', 'Autor')}</th>
                <th>{t('Checks', 'Comprobaciones')}</th>
                <th>{t('Review', 'Revisión')}</th>
                <th className="num">{t('Updated', 'Actualizado')}</th>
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
              {loading
                ? t('Loading PRs…', 'Cargando PRs…')
                : t('No matching PRs.', 'No hay PRs coincidentes.')}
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
                <th>{t('Workflow', 'Workflow')}</th>
                <th>{t('Repo', 'Repo')}</th>
                <th>{t('Branch', 'Rama')}</th>
                <th>{t('Event', 'Evento')}</th>
                <th>{t('Status', 'Estado')}</th>
                <th className="num">{t('Updated', 'Actualizado')}</th>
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
                    <span className={`badge badge-${runTone(run)}`}>{runLabel(run, t)}</span>
                  </td>
                  <td className="num mono dim">
                    {formatAge(Math.max(0, (Date.now() - new Date(run.updatedAt).getTime()) / 1000))}
                  </td>
                  <td className="actions-cell">
                    <a className="icon-link" href={run.url} target="_blank" rel="noreferrer" aria-label={t('Open run', 'Abrir ejecución')}>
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
                ? t('Loading runs…', 'Cargando ejecuciones…')
                : runFilter === 'failing'
                  ? t('No failing runs.', 'No hay ejecuciones fallidas.')
                  : runFilter === 'active'
                    ? t('No runs in progress.', 'No hay ejecuciones en curso.')
                    : t('No matching recent runs.', 'No hay ejecuciones recientes coincidentes.')}
            </p>
          )}
        </div>
      )}
    </>
  );
}
