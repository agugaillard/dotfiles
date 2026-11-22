import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, PageHeader } from '../components';
import {
  api,
  formatAge,
  type GithubOverview,
  type GithubPullRequest,
  type GithubRun,
  type GithubStatus,
} from '../lib/api';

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

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <Card title="Falta el token de GitHub">
        <p className="muted-block">
          El dashboard usa la API REST y GraphQL de GitHub con un token de solo lectura. El token queda en el
          backend; nunca se manda al navegador. No hace falta instalar el CLI <code>gh</code>.
        </p>
        <pre className="snippet">{`# .env
GITHUB_TOKEN=github_pat_...
# opcional: limitar repos y cantidad
GITHUB_REPOS=owner/repo1,owner/repo2
GITHUB_REPO_LIMIT=5`}</pre>
        <p className="muted-block">
          Creá un <a className="inline-link" href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noreferrer">fine-grained token</a>{' '}
          de solo lectura con permisos de Metadata, Contents, Issues, Pull requests, Actions y Checks, sobre los
          repos que quieras ver. Después recargá esta página.
        </p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

function PullRequestRow({ pr }: { pr: GithubPullRequest }) {
  return (
    <tr>
      <td>
        <div className="cell-stack">
          <span>
            <a className="row-link mono strong" href={pr.url} target="_blank" rel="noreferrer">
              {pr.repo}#{pr.number}
            </a>
            {pr.isDraft && <span className="badge badge-neutral draft-badge">draft</span>}
          </span>
          <span className="sub" title={pr.title}>
            {pr.title}
          </span>
        </div>
      </td>
      <td className="mono dim">{pr.author}</td>
      <td>
        <span className={`badge badge-${pr.reason === 'review' ? 'warn' : 'neutral'}`}>
          {pr.reason === 'review' ? 'review' : 'mine'}
        </span>
      </td>
      <td>
        <span className={`badge badge-${checksTone(pr.checks)}`}>
          {pr.checks ? pr.checks.toLowerCase() : 'sin checks'}
        </span>
      </td>
      <td>
        <span className={`badge badge-${reviewTone(pr.reviewDecision)}`}>
          {reviewLabel(pr.reviewDecision)}
        </span>
      </td>
      <td className="num mono dim">{formatAge(Math.max(0, (Date.now() - new Date(pr.updatedAt).getTime()) / 1000))}</td>
      <td className="actions-cell">
        <a className="icon-link" href={pr.url} target="_blank" rel="noreferrer" aria-label="Abrir en GitHub">
          ↗
        </a>
      </td>
    </tr>
  );
}

export default function Github() {
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [overview, setOverview] = useState<GithubOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('pulls');
  const [repo, setRepo] = useState('');
  const [runFilter, setRunFilter] = useState<RunFilter>('all');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      const data = await api.github.status();
      setStatus(data);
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
        error: err instanceof Error ? err.message : 'No pude consultar GitHub',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const reachable = status?.reachable ?? false;

  const loadOverview = useCallback(async () => {
    if (!reachable) return;
    setLoading(true);
    try {
      const data = await api.github.overview();
      setOverview(data);
      setFatalError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setFatalError(err instanceof Error ? err.message : 'No pude leer GitHub');
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  }, [reachable, loadStatus]);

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

  const reviewCount = pullRequests.filter((pr) => pr.reason === 'review').length;
  const mineCount = pullRequests.filter((pr) => pr.reason === 'author').length;
  const failingChecks = pullRequests.filter(
    (pr) => pr.checks === 'FAILURE' || pr.checks === 'ERROR',
  ).length;
  const failedRuns = runs.filter(
    (run) => run.status === 'completed' && run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion),
  ).length;
  const activeRuns = runs.filter((run) => run.status === 'in_progress' || run.status === 'queued').length;

  const term = search.trim().toLowerCase();

  const filteredPulls = useMemo(
    () =>
      pullRequests.filter(
        (pr) =>
          (!repo || pr.repo === repo) &&
          (!term ||
            pr.title.toLowerCase().includes(term) ||
            pr.repo.toLowerCase().includes(term) ||
            pr.author.toLowerCase().includes(term)),
      ),
    [pullRequests, repo, term],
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

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="github"
          title="GitHub"
          subtitle="PRs abiertos y GitHub Actions, sin salir del dashboard."
          actions={<span className="pill pill-bad">sin token</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  const rate = overview?.rate ?? status?.rate;

  return (
    <>
      <PageHeader
        icon="github"
        title="GitHub"
        subtitle={
          status?.reachable
            ? `@${status.login ?? '—'} · ${repos.length} repos · ${pullRequests.length} PRs abiertos`
            : 'Conectando con GitHub…'
        }
        actions={
          <>
            {rate && (
              <span className="meta-info muted mono" title="Rate limit de la API">
                API {rate.remaining}/{rate.limit}
              </span>
            )}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'actualizando…' : `actualizado ${lastUpdated.toLocaleTimeString('es-AR')}`}
              </span>
            )}
            <button
              className="btn"
              onClick={() => {
                void loadStatus(true);
                void loadOverview();
              }}
              disabled={loading}
            >
              Refrescar
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'conectando' : status?.reachable ? 'conectado' : 'sin conexión'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'No pude autenticar contra GitHub.'}
          <span className="alert-hint">
            Revisá que el token tenga acceso a los repos y no esté vencido. Reintentando automáticamente cada 30
            segundos.
          </span>
        </div>
      )}

      {fatalError && <div className="alert">{fatalError}</div>}

      <div className="grid grid-4">
        <Card title="Para revisar">
          <span className="big-number">{reviewCount}</span>
          <span className="muted">PRs donde te pidieron review</span>
        </Card>
        <Card title="Mis PRs">
          <span className="big-number">{mineCount}</span>
          <span className="muted">abiertos por vos</span>
        </Card>
        <Card title="Checks fallando">
          <span className="big-number">{failingChecks}</span>
          <span className="muted">PRs con checks en rojo</span>
        </Card>
        <Card title="Actions">
          <span className="big-number">{failedRuns}</span>
          <span className="muted">
            fallando · {activeRuns} en curso
          </span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {repos.length > 0 && (
            <label className="field">
              <span>Repo</span>
              <select value={repo} onChange={(event) => setRepo(event.target.value)}>
                <option value="">todos</option>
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
              <span>Mostrar</span>
              <select
                value={runFilter}
                onChange={(event) => setRunFilter(event.target.value as RunFilter)}
              >
                <option value="all">todos</option>
                <option value="failing">fallando</option>
                <option value="active">en curso</option>
              </select>
            </label>
          )}

          <label className="field grow">
            <span>Buscar</span>
            <input
              type="search"
              placeholder={tab === 'pulls' ? 'título, repo, autor…' : 'workflow, rama, evento…'}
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
                <th>Autor</th>
                <th>Motivo</th>
                <th>Checks</th>
                <th>Review</th>
                <th className="num">Actualizado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredPulls.map((pr) => (
                <PullRequestRow key={pr.id} pr={pr} />
              ))}
            </tbody>
          </table>
          {filteredPulls.length === 0 && !overview?.errors.pullRequests && (
            <p className="table-empty">
              {loading ? 'Cargando PRs…' : 'No hay PRs abiertos que coincidan.'}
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
                <th>Rama</th>
                <th>Evento</th>
                <th>Estado</th>
                <th className="num">Actualizado</th>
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
                    <a className="icon-link" href={run.url} target="_blank" rel="noreferrer" aria-label="Abrir run">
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
                ? 'Cargando runs…'
                : runFilter === 'failing'
                  ? 'No hay runs fallando.'
                  : runFilter === 'active'
                    ? 'No hay runs en curso.'
                    : 'No hay runs recientes que coincidan.'}
            </p>
          )}
        </div>
      )}
    </>
  );
}
