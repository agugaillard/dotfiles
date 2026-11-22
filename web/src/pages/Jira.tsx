import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components';
import { api, formatAge, type JiraIssue, type JiraOverview, type JiraStatus } from '../lib/api';

type Tab = 'assigned' | 'reported';

const HIGH_PRIORITIES = new Set(['Highest', 'High', 'Blocker', 'Critical']);

function statusTone(issue: JiraIssue): string {
  if (issue.statusCategory === 'done') return 'ok';
  if (issue.statusCategory === 'indeterminate') return 'warn';
  return 'neutral';
}

function priorityTone(priority: string): string {
  if (HIGH_PRIORITIES.has(priority)) return 'bad';
  if (priority === 'Medium') return 'warn';
  return 'neutral';
}

function isOverdue(issue: JiraIssue): boolean {
  if (!issue.due || issue.statusCategory === 'done') return false;
  return new Date(`${issue.due}T23:59:59`).getTime() < Date.now();
}

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Falta configurar Jira</h2>
          <p>La integración es de solo lectura y las credenciales quedan en el backend.</p>
        </div>
        <pre className="snippet">{`# .env — Jira Cloud
JIRA_BASE_URL=https://tuempresa.atlassian.net
JIRA_EMAIL=vos@tuempresa.com
JIRA_API_TOKEN=...

# Jira Server / Data Center (PAT, sin JIRA_EMAIL)
# JIRA_API_VERSION=2
# JIRA_API_TOKEN=...

# opcional
# JIRA_PROJECTS=ABC,DEF
# JIRA_JQL_FILTER=labels = equipo-x`}</pre>
        <p className="muted-block">
          El token se genera en Atlassian Account → Security → API tokens. Después de guardarlo,
          recargá esta página.
        </p>
      </section>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Jira() {
  const [status, setStatus] = useState<JiraStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [overview, setOverview] = useState<JiraOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('assigned');
  const [project, setProject] = useState('');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadStatus = async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      setStatus(await api.jira.status());
    } catch (err) {
      setStatus({
        configured: true,
        reachable: false,
        name: null,
        email: null,
        accountId: null,
        baseUrl: null,
        auth: null,
        projects: [],
        error: err instanceof Error ? err.message : 'No pude consultar Jira',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  };

  const loadOverview = async () => {
    if (!status?.reachable) return;
    setLoading(true);
    try {
      setOverview(await api.jira.overview());
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude leer Jira');
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [status?.reachable]);

  useEffect(() => {
    if (!status?.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 60_000);
    return () => clearInterval(timer);
  }, [status?.reachable, status?.name]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable]);

  const issues = tab === 'assigned' ? (overview?.assigned ?? []) : (overview?.reported ?? []);
  const allIssues = [...(overview?.assigned ?? []), ...(overview?.reported ?? [])];
  const projects = useMemo(
    () => [...new Set(allIssues.map((issue) => issue.project))].sort(),
    [overview],
  );

  const term = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      issues.filter(
        (issue) =>
          (!project || issue.project === project) &&
          (!term ||
            issue.key.toLowerCase().includes(term) ||
            issue.summary.toLowerCase().includes(term) ||
            issue.status.toLowerCase().includes(term) ||
            issue.type.toLowerCase().includes(term) ||
            issue.assignee.toLowerCase().includes(term)),
      ),
    [issues, project, term],
  );

  const highPriority = allIssues.filter((issue) => HIGH_PRIORITIES.has(issue.priority)).length;
  const overdue = allIssues.filter(isOverdue).length;

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="jira"
          title="Jira"
          subtitle="Tus issues asignados y reportados."
          actions={<span className="pill pill-bad">sin credenciales</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon="jira"
        title="Jira"
        subtitle={
          status?.reachable
            ? `${status.name ?? '—'} · ${status.baseUrl ?? ''}`
            : 'Conectando con Jira…'
        }
        actions={
          <>
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'actualizando…' : `actualizado ${lastUpdated.toLocaleTimeString('es-AR')}`}
              </span>
            )}
            <button
              className="btn"
              type="button"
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
          {status.error ?? 'No pude autenticar contra Jira.'}
          <span className="alert-hint">
            Revisá la URL, el email y el token. Reintentando automáticamente cada 30 segundos.
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="grid grid-4">
        <section className="card">
          <div className="card-head">
            <h2>Asignados</h2>
          </div>
          <span className="big-number">{overview?.errors.assigned ? '—' : (overview?.assigned.length ?? 0)}</span>
          <span className="muted">issues abiertos para vos</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Reportados</h2>
          </div>
          <span className="big-number">{overview?.errors.reported ? '—' : (overview?.reported.length ?? 0)}</span>
          <span className="muted">abiertos por vos</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Prioridad alta</h2>
          </div>
          <span className="big-number">{highPriority}</span>
          <span className="muted">High / Highest / Blocker</span>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Vencidos</h2>
          </div>
          <span className="big-number">{overdue}</span>
          <span className="muted">con due date pasada</span>
        </section>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {projects.length > 0 && (
            <label className="field">
              <span>Proyecto</span>
              <select value={project} onChange={(event) => setProject(event.target.value)}>
                <option value="">todos</option>
                {projects.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field grow">
            <span>Buscar</span>
            <input
              type="search"
              placeholder="clave, título, estado, asignado…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="tabs">
        {(['assigned', 'reported'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'assigned' ? 'Asignados' : 'Reportados'}
            <span className="tab-count">
              {item === 'assigned'
                ? (overview?.assigned.length ?? 0)
                : (overview?.reported.length ?? 0)}
            </span>
          </button>
        ))}
      </div>

      <div className="table-wrap">
        {overview?.errors[tab] && <div className="alert alert-tight">{overview.errors[tab]}</div>}
        <table className="table">
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Tipo</th>
              <th>Estado</th>
              <th>Prioridad</th>
              <th>Proyecto</th>
              {tab === 'reported' && <th>Asignado</th>}
              <th className="num">Actualizado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((issue) => (
              <tr key={issue.key}>
                <td>
                  <div className="cell-stack">
                    <span>
                      <a className="row-link mono strong" href={issue.url} target="_blank" rel="noreferrer">
                        {issue.key}
                      </a>
                      {isOverdue(issue) && <span className="badge badge-bad draft-badge">vencido</span>}
                    </span>
                    <span className="sub" title={issue.summary}>
                      {issue.summary}
                    </span>
                  </div>
                </td>
                <td className="dim">{issue.type}</td>
                <td>
                  <span className={`badge badge-${statusTone(issue)}`}>{issue.status}</span>
                </td>
                <td>
                  <span className={`badge badge-${priorityTone(issue.priority)}`}>{issue.priority}</span>
                </td>
                <td className="mono dim">{issue.project}</td>
                {tab === 'reported' && <td className="dim">{issue.assignee}</td>}
                <td className="num mono dim">
                  {formatAge(Math.max(0, (Date.now() - new Date(issue.updated).getTime()) / 1000))}
                </td>
                <td className="actions-cell">
                  <a className="icon-link" href={issue.url} target="_blank" rel="noreferrer" aria-label="Abrir en Jira">
                    ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <p className="table-empty">
            {loading
              ? 'Cargando issues…'
              : tab === 'assigned'
                ? 'No tenés issues asignados abiertos. 🎉'
                : 'No hay issues reportados abiertos.'}
          </p>
        )}
      </div>

      <p className="terminal-hint">
        Solo lectura.{status?.projects.length ? ` Proyectos configurados: ${status.projects.join(', ')}.` : ''}
      </p>
    </>
  );
}
