import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Skeleton } from './components';
import { BrandIcon, type BrandIconName } from './brandIcons';
import { Icon } from './icons';
import { api, formatAge, type OrcaAgent } from './lib/api';
import { useI18n } from './lib/i18n';

const REFRESH_MS = 15_000;

function providerBrand(agent: string): BrandIconName | null {
  const key = agent.trim().toLowerCase();
  if (key.includes('antigravity')) return 'antigravity';
  if (key.includes('opencode')) return 'opencode';
  if (key.includes('copilot')) return 'copilot';
  if (key.includes('codex')) return 'codex';
  if (key.includes('claude')) return 'claude';
  if (key.includes('hermes')) return 'hermes';
  return null;
}

function stateTone(state: string): 'is-working' | 'is-error' | 'is-done' {
  const value = state.toLowerCase();
  if (value === 'working' || value === 'running') return 'is-working';
  if (
    value.includes('error') ||
    value.includes('fail') ||
    value.includes('block')
  ) {
    return 'is-error';
  }
  return 'is-done';
}

function agentTitle(agent: OrcaAgent): string {
  return agent.title || agent.workspace || agent.repo || agent.agent;
}

function agentAge(
  agent: OrcaAgent,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!agent.updatedAt) return '';
  const updatedAt = Date.parse(agent.updatedAt);
  if (!Number.isFinite(updatedAt)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

export default function OrcaAgentsSidebar() {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const result = await api.agents.list();
      setAgents(result.agents);
      setError(result.error ?? null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not load Orca agents.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const activeAgentId =
    location.pathname === '/orca'
      ? new URLSearchParams(location.search).get('id')
      : null;

  const sessions = useMemo(() => {
    const rank = (agent: OrcaAgent) => (agent.state === 'working' ? 0 : 1);
    return [...agents].sort((left, right) => {
      const stateRank = rank(left) - rank(right);
      if (stateRank !== 0) return stateRank;
      const leftTime = Date.parse(left.updatedAt ?? '') || 0;
      const rightTime = Date.parse(right.updatedAt ?? '') || 0;
      return rightTime - leftTime;
    });
  }, [agents]);

  const openAgent = (agent: OrcaAgent) => {
    navigate(`/orca?id=${encodeURIComponent(agent.id)}`);
  };

  return (
    <aside
      className="agents-sidebar"
      aria-label={t('Orca agents and chats', 'Agentes y chats de Orca')}
    >
      <header className="agents-sidebar-head">
        <div className="agents-sidebar-heading">
          <Icon name="orca" width={14} height={14} />
          <span>{t('Agents & chats', 'Agentes y chats')}</span>
          <span className="agents-sidebar-count">{sessions.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn agents-sidebar-refresh"
          onClick={() => void load(true)}
          disabled={refreshing}
          title={t('Refresh agents', 'Actualizar agentes')}
          aria-label={t('Refresh agents', 'Actualizar agentes')}
        >
          <Icon
            name="refresh"
            width={13}
            height={13}
            className={refreshing ? 'is-spinning' : undefined}
          />
        </button>
      </header>

      <div className="agents-sidebar-scroll">
        {loading && agents.length === 0 ? (
          <div className="agents-sidebar-skeleton">
            <Skeleton lines={2} />
            <Skeleton lines={2} />
            <Skeleton lines={2} />
          </div>
        ) : sessions.length === 0 ? (
          <div className="agents-sidebar-empty">
            <Icon name="bot" width={18} height={18} />
            <span>
              {error
                ? t(
                    'Could not load Orca sessions.',
                    'No se pudieron cargar las sesiones de Orca.',
                  )
                : t(
                    'No open agents or chats.',
                    'No hay agentes ni chats abiertos.',
                  )}
            </span>
          </div>
        ) : (
          sessions.map((agent) => {
            const brand = providerBrand(agent.agent);
            const age = agentAge(agent, t);
            const meta = [agent.agent, agent.workspace || agent.repo, age]
              .filter(Boolean)
              .join(' · ');
            const active = agent.id === activeAgentId;
            return (
              <button
                key={agent.id}
                type="button"
                className={`agents-sidebar-row${active ? ' is-active' : ''}`}
                onClick={() => openAgent(agent)}
                title={`${agentTitle(agent)}${meta ? `\n${meta}` : ''}`}
              >
                <span
                  className={`orca-status-dot sm ${stateTone(agent.state)}`}
                />
                <span className="agents-sidebar-provider">
                  {brand ? (
                    <BrandIcon name={brand} width={14} height={14} />
                  ) : (
                    <Icon name="bot" width={13} height={13} />
                  )}
                </span>
                <span className="agents-sidebar-main">
                  <span className="agents-sidebar-title">
                    {agentTitle(agent)}
                  </span>
                  <span className="agents-sidebar-meta">{meta}</span>
                </span>
                {agent.state === 'working' && (
                  <span
                    className="agents-sidebar-live"
                    title={t('Working now', 'Trabajando ahora')}
                    aria-label={t('Working now', 'Trabajando ahora')}
                  />
                )}
              </button>
            );
          })
        )}
      </div>

      <footer className="agents-sidebar-foot">
        <Link to="/orca" className="agents-sidebar-open">
          <Icon name="orca" width={13} height={13} />
          {t('Open Orca', 'Abrir Orca')}
        </Link>
      </footer>
    </aside>
  );
}
