import { useEffect, useState } from 'react';
import { Card, PageHeader } from '../components';
import {
  api,
  formatAge,
  type OrcaOverview,
  type OrcaStatus,
  type OrcaWorktree,
} from '../lib/api';

function worktreeTone(worktree: OrcaWorktree): string {
  if (worktree.active) return 'ok';
  if (worktree.status === 'working') return 'warn';
  return 'neutral';
}

function agentTone(state: string): string {
  if (state === 'working') return 'warn';
  if (state === 'idle' || state === 'ready' || state === 'done') return 'ok';
  if (state === 'blocked' || state === 'error') return 'bad';
  return 'neutral';
}

function ageFrom(ms: number | null): string {
  if (!ms) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - ms) / 1000)));
}

function SetupHelp({ error }: { error?: string }) {
  return (
    <>
      <Card title="No encontré el CLI de Orca">
        <p className="muted-block">
          La sección Orca lee el estado del IDE con <code>orca-ide</code>. Si el CLI no está en el
          PATH, apuntá el backend a su ruta:
        </p>
        <pre className="snippet">{`# .env
ORCA_CLI_PATH=/ruta/a/orca-ide`}</pre>
        <p className="muted-block">Después reiniciá el backend y recargá esta página.</p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Orca() {
  const [status, setStatus] = useState<OrcaStatus | null>(null);
  const [overview, setOverview] = useState<OrcaOverview | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadStatus = async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      setStatus(await api.orca.status());
    } catch (err) {
      setStatus({
        available: false,
        running: false,
        version: null,
        runtimeId: null,
        runtimeState: null,
        pid: null,
        cli: 'orca-ide',
        error: err instanceof Error ? err.message : 'No pude consultar Orca',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  };

  const loadOverview = async () => {
    if (!status?.running) return;
    setLoading(true);
    try {
      setOverview(await api.orca.overview());
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude leer el estado de Orca');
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
  }, [status?.running]);

  useEffect(() => {
    if (!status?.running) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 15_000);
    return () => clearInterval(timer);
  }, [status?.running]);

  if (!statusLoading && status && !status.available) {
    return (
      <>
        <PageHeader
          icon="orca"
          title="Orca"
          subtitle="Estado del IDE y sus workspaces."
          actions={<span className="pill pill-bad">CLI no disponible</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon="orca"
        title="Orca"
        subtitle={
          status?.running
            ? `Orca ${status.version ?? ''} · runtime ${status.runtimeState ?? '—'}`
            : 'Conectando con Orca…'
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
            <span className={`pill ${status?.running ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'conectando' : status?.running ? 'conectado' : 'sin conexión'}
            </span>
          </>
        }
      />

      {status && status.available && !status.running && (
        <div className="alert">
          {status.error ?? 'El runtime de Orca no está corriendo.'}
        </div>
      )}

      {error && <div className="alert">{error}</div>}
      {overview?.errors.worktrees && (
        <div className="alert">Workspaces: {overview.errors.worktrees}</div>
      )}

      <div className="grid grid-4">
        <Card title="Workspaces" hint={status?.pid ? `pid ${status.pid}` : undefined}>
          <span className="big-number">{overview?.totals.worktrees ?? 0}</span>
          <span className="muted">
            {overview?.totals.active ?? 0}{' '}
            {(overview?.totals.active ?? 0) === 1 ? 'activo' : 'activos'}
          </span>
        </Card>
        <Card title="Agentes">
          <span className="big-number">{overview?.totals.agents ?? 0}</span>
          <span className="muted">{overview?.totals.workingAgents ?? 0} trabajando</span>
        </Card>
        <Card title="Terminales">
          <span className="big-number">{overview?.totals.terminals ?? 0}</span>
          <span className="muted">abiertas en Orca</span>
        </Card>
        <Card title="Runtime" hint={status?.version}>
          <span className="big-number" style={{ fontSize: '22px' }}>
            {status?.runtimeState ?? '—'}
          </span>
          <span className="muted">{status?.runtimeId ? `id ${status.runtimeId.slice(0, 8)}…` : 'sin runtime'}</span>
        </Card>
      </div>

      <div className="tabs">
        <span className="tab is-active">
          Workspaces
          <span className="tab-count">{overview?.worktrees.length ?? 0}</span>
        </span>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Workspace</th>
              <th>Repo</th>
              <th>Branch</th>
              <th>Estado</th>
              <th className="num">Agentes</th>
              <th className="num">Terminales</th>
              <th className="num">Actividad</th>
            </tr>
          </thead>
          <tbody>
            {(overview?.worktrees ?? []).map((worktree) => (
              <tr key={worktree.id}>
                <td>
                  <div className="cell-stack">
                    <span>
                      <span className="strong">{worktree.name}</span>
                      {worktree.active && <span className="badge badge-ok draft-badge">activo</span>}
                      {worktree.unread && <span className="badge badge-warn draft-badge">nuevo</span>}
                    </span>
                    <span className="sub" title={worktree.path}>
                      {worktree.path}
                    </span>
                  </div>
                </td>
                <td className="dim">{worktree.repo}</td>
                <td className="mono dim">{worktree.branch}</td>
                <td>
                  <span className={`badge badge-${worktreeTone(worktree)}`}>{worktree.status}</span>
                </td>
                <td className="num mono">{worktree.agents.length}</td>
                <td className="num mono">{worktree.liveTerminals}</td>
                <td className="num mono dim">{ageFrom(worktree.lastActivityAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(overview?.worktrees ?? []).length === 0 && (
          <p className="table-empty">{loading ? 'Cargando workspaces…' : 'No hay workspaces.'}</p>
        )}
      </div>

      <div className="tabs" style={{ marginTop: '24px' }}>
        <span className="tab is-active">
          Agentes
          <span className="tab-count">{overview?.agents.length ?? 0}</span>
        </span>
      </div>

      {(overview?.agents ?? []).length > 0 ? (
        <div className="grid grid-2">
          {overview?.agents.map((agent, index) => (
            <Card key={`${agent.repo}-${agent.conversation}-${index}`} title={agent.type}>
              <div className="cell-stack">
                <span>
                  <span className="strong">{agent.conversation}</span>
                  <span className={`badge badge-${agentTone(agent.state)} draft-badge`}>
                    {agent.state}
                  </span>
                </span>
                <span className="sub">
                  {agent.repo} · {agent.worktree}
                  {agent.tool ? ` · usando ${agent.tool}` : ''}
                </span>
                {agent.prompt && (
                  <span className="muted" title={agent.prompt}>
                    {agent.prompt}
                  </span>
                )}
                <span className="muted mono">actualizado {ageFrom(agent.updatedAt)}</span>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <p className="connection-empty">No hay agentes activos.</p>
      )}

      <div className="tabs" style={{ marginTop: '24px' }}>
        <span className="tab is-active">
          Terminales
          <span className="tab-count">{overview?.terminals.length ?? 0}</span>
        </span>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Título</th>
              <th>Directorio</th>
              <th>Agente</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {(overview?.terminals ?? []).map((terminal) => (
              <tr key={terminal.id}>
                <td className="strong">{terminal.title}</td>
                <td className="mono dim" title={terminal.cwd}>
                  {terminal.cwd}
                </td>
                <td className="dim">{terminal.agent ?? '—'}</td>
                <td>
                  <span className={`badge badge-${terminal.active ? 'ok' : 'neutral'}`}>
                    {terminal.active ? 'activa' : 'inactiva'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {(overview?.terminals ?? []).length === 0 && (
          <p className="table-empty">No hay terminales abiertas en Orca.</p>
        )}
      </div>

      <p className="terminal-hint">Lectura mediante {status?.cli ?? 'orca-ide'}.</p>
    </>
  );
}
