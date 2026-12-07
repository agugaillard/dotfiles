import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import { api, formatAge, type OrcaAgent } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useUI } from '../ui';

type AgentFilter = 'all' | 'working' | 'done';

function stateTone(state: string): string {
  const value = state.toLowerCase();
  if (value === 'working') return 'is-working';
  if (value.includes('error') || value.includes('fail') || value.includes('block')) {
    return 'is-error';
  }
  return 'is-done';
}

function stateLabel(
  state: string,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (state === 'working') return t('Working', 'Trabajando');
  if (state === 'done') return t('Done', 'Listo');
  return state;
}

function agentTitle(agent: OrcaAgent): string {
  return agent.title || agent.workspace || agent.repo || agent.agent;
}

function agentAge(
  agent: OrcaAgent,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!agent.updatedAt) return t('No activity', 'Sin actividad');
  const seconds = Math.max(
    0,
    Math.round((Date.now() - new Date(agent.updatedAt).getTime()) / 1000),
  );
  if (seconds < 45) return t('Active just now', 'Activo recién');
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

export default function Agents() {
  const { t } = useI18n();
  const ui = useUI();
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AgentFilter>('all');
  const [selected, setSelected] = useState<OrcaAgent | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const result = await api.agents.list();
        setAgents(result.agents);
        setError(result.error ?? null);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Could not load agents', 'No se pudieron cargar los agentes'),
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    const current = agents.find((agent) => agent.id === selected.id);
    if (current) setSelected(current);
  }, [agents, selected]);

  const working = agents.filter((agent) => agent.state === 'working').length;
  const done = agents.length - working;

  const visible = useMemo(() => {
    const list = agents.filter((agent) => {
      if (filter === 'working') return agent.state === 'working';
      if (filter === 'done') return agent.state !== 'working';
      return true;
    });
    return [...list].sort((a, b) => {
      const aWorking = a.state === 'working';
      const bWorking = b.state === 'working';
      if (aWorking !== bWorking) return aWorking ? -1 : 1;
      return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
    });
  }, [agents, filter]);

  const groups = useMemo(() => {
    const byProject = new Map<string, Map<string, OrcaAgent[]>>();
    for (const agent of visible) {
      const project = agent.repo || t('No project', 'Sin proyecto');
      const workspace = agent.workspace || t('No workspace', 'Sin workspace');
      let workspaces = byProject.get(project);
      if (!workspaces) {
        workspaces = new Map();
        byProject.set(project, workspaces);
      }
      const list = workspaces.get(workspace);
      if (list) list.push(agent);
      else workspaces.set(workspace, [agent]);
    }
    return [...byProject.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([project, workspaces]) => ({
        project,
        count: [...workspaces.values()].reduce((total, list) => total + list.length, 0),
        workspaces: [...workspaces.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([workspace, list]) => ({
            workspace,
            agents: [...list].sort((a, b) => {
              const aWorking = a.state === 'working';
              const bWorking = b.state === 'working';
              if (aWorking !== bWorking) return aWorking ? -1 : 1;
              return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
            }),
          })),
      }));
  }, [visible, t]);

  const copy = async (value: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      ui.toast(t('{label} copied', '{label} copiado', { label }), 'ok');
    } catch {
      ui.toast(
        t('Could not copy {label}', 'No se pudo copiar {label}', { label }),
        'danger',
      );
    }
  };

  const renderAgentRow = (agent: OrcaAgent) => {
    const tone = stateTone(agent.state);
    return (
      <button
        key={agent.id}
        type="button"
        className={`agent-row${selected?.id === agent.id ? ' is-selected' : ''}`}
        onClick={() => setSelected(agent)}
      >
        <span className={`agent-avatar ${tone}`}>
          <Icon name="bot" width={16} height={16} />
        </span>
        <span className="agent-row-body">
          <span className="agent-row-top">
            <strong>{agentTitle(agent)}</strong>
            <span className="agent-row-time">{agentAge(agent, t)}</span>
          </span>
          <span className="agent-row-meta">
            <span className={`agent-state ${tone}`}>
              <span className="agent-state-dot" />
              {stateLabel(agent.state, t)}
            </span>
            <span>
              {agent.agent} · {agent.kind}
              {agent.repo ? ` · ${agent.repo}` : ''}
              {agent.hostId ? ` · ${agent.hostId}` : ''}
            </span>
          </span>
          <span className="agent-row-message">
            {agent.lastMessage || t('No messages yet.', 'Sin mensajes todavía.')}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="agents-page">
      <PageHeader
        icon="bot"
        title={t('Agents', 'Agentes')}
        subtitle={t(
          'AI agents working across your Orca workspaces.',
          'Agentes de IA trabajando en tus workspaces de Orca.',
        )}
        actions={
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void load()}
            disabled={loading}
          >
            <Icon
              name="refresh"
              width={13}
              height={13}
              className={loading ? 'is-spinning' : undefined}
            />
            {t('Refresh', 'Actualizar')}
          </button>
        }
      />

      {error && <div className="alert">{error}</div>}

      <div className="tabs" role="tablist" aria-label={t('Agent filters', 'Filtros de agentes')}>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`tab${filter === 'all' ? ' is-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {t('All', 'Todos')} <span className="tab-count">{agents.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'working'}
          className={`tab${filter === 'working' ? ' is-active' : ''}`}
          onClick={() => setFilter('working')}
        >
          {t('Working', 'Trabajando')}{' '}
          <span className="tab-count">{working}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'done'}
          className={`tab${filter === 'done' ? ' is-active' : ''}`}
          onClick={() => setFilter('done')}
        >
          {t('Done', 'Listos')} <span className="tab-count">{done}</span>
        </button>
      </div>

      {loading ? (
        <div className="agent-list mt">
          <div className="agent-row-skeleton">
            <Skeleton lines={2} />
          </div>
          <div className="agent-row-skeleton">
            <Skeleton lines={2} />
          </div>
          <div className="agent-row-skeleton">
            <Skeleton lines={2} />
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="mt">
          <EmptyState
            icon="bot"
            title={
              agents.length === 0
                ? t('No agents found', 'No se encontraron agentes')
                : t('No agents match this filter', 'Ningún agente coincide con este filtro')
            }
            description={
              agents.length === 0
                ? t(
                    'Orca reports no running or recent agents on this host.',
                    'Orca no reporta agentes activos o recientes en este host.',
                  )
                : t('Try another filter.', 'Probá otro filtro.')
            }
          />
        </div>
      ) : (
        <div className="agent-workspaces mt">
          {groups.map((project) => (
            <section className="agent-project-group" key={project.project}>
              <div className="agent-project-head">
                <Icon name="git" width={13} height={13} />
                <span className="agent-project-name">{project.project}</span>
                <span className="tab-count">{project.count}</span>
              </div>
              <div className="agent-project-body">
                {project.workspaces.map((group) => (
                  <section className="agent-workspace-group" key={group.workspace}>
                    <div className="agent-workspace-head">
                      <Icon name="folder" width={12} height={12} />
                      <span className="agent-workspace-name">{group.workspace}</span>
                      <span className="tab-count">{group.agents.length}</span>
                    </div>
                    <div className="agent-list">
                      {group.agents.map(renderAgentRow)}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {selected && (
        <div className="drawer-backdrop" onMouseDown={() => setSelected(null)}>
          <aside
            className="drawer agent-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={agentTitle(selected)}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="drawer-head">
              <div>
                <h2>{agentTitle(selected)}</h2>
                <p className="muted">
                  {selected.agent} · {selected.kind} · {stateLabel(selected.state, t)}
                </p>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setSelected(null)}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </header>

            <div className="drawer-toolbar">
              <div className="drawer-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => void copy(selected.id, t('Session ID', 'ID de sesión'))}
                >
                  <Icon name="copy" width={12} height={12} />
                  {t('Copy session ID', 'Copiar ID de sesión')}
                </button>
                {selected.worktreePath && (
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() =>
                      void copy(selected.worktreePath, t('Workspace path', 'Ruta del workspace'))
                    }
                  >
                    <Icon name="copy" width={12} height={12} />
                    {t('Copy path', 'Copiar ruta')}
                  </button>
                )}
              </div>
              <span className={`agent-state ${stateTone(selected.state)}`}>
                <span className="agent-state-dot" />
                {stateLabel(selected.state, t)}
              </span>
            </div>

            <div className="agent-detail-body">
              <div className="agent-detail-grid">
                <div className="agent-detail-field">
                  <span>{t('Agent', 'Agente')}</span>
                  <strong>{selected.agent}</strong>
                </div>
                <div className="agent-detail-field">
                  <span>{t('Kind', 'Tipo')}</span>
                  <strong>{selected.kind}</strong>
                </div>
                <div className="agent-detail-field">
                  <span>{t('Repository', 'Repositorio')}</span>
                  <strong>{selected.repo || '—'}</strong>
                </div>
                <div className="agent-detail-field">
                  <span>{t('Workspace', 'Workspace')}</span>
                  <strong>{selected.workspace || '—'}</strong>
                </div>
                <div className="agent-detail-field">
                  <span>{t('Host', 'Host')}</span>
                  <strong>{selected.hostId || '—'}</strong>
                </div>
                <div className="agent-detail-field">
                  <span>{t('Last activity', 'Última actividad')}</span>
                  <strong>{agentAge(selected, t)}</strong>
                </div>
              </div>

              <section className="agent-detail-section">
                <h3>{t('Last message', 'Último mensaje')}</h3>
                <pre className="agent-detail-message">
                  {selected.lastMessage || t('No messages yet.', 'Sin mensajes todavía.')}
                </pre>
              </section>

              <section className="agent-detail-section">
                <h3>{t('Session', 'Sesión')}</h3>
                <code className="agent-session-id">{selected.id}</code>
              </section>

              {selected.worktreePath && (
                <section className="agent-detail-section">
                  <h3>{t('Workspace path', 'Ruta del workspace')}</h3>
                  <code className="agent-session-id">{selected.worktreePath}</code>
                </section>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
