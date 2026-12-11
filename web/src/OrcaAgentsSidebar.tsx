import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Skeleton } from './components';
import { BrandIcon, type BrandIconName } from './brandIcons';
import { Icon, type IconName } from './icons';
import {
  api,
  formatAge,
  type NotificationItem,
  type OrcaAgent,
} from './lib/api';
import { useAppSettings } from './lib/appSettings';
import { useI18n } from './lib/i18n';
import { parseOrcaFilters, projectMatchesFilters } from './lib/orcaFilters';
import { profileStorageKey } from './lib/profile';
import { useSideChats } from './lib/sideChats';
import { useNotifications } from './Notifications';
import SideChatsPanel from './SideChatsPanel';

const REFRESH_MS = 15_000;
const AGENT_READS_KEY = profileStorageKey('xj-orca-agent-reads-v2');

function readAgentReads(): Record<string, number> {
  try {
    const raw = localStorage.getItem(AGENT_READS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) =>
          key && typeof value === 'number' && Number.isFinite(value),
      ),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

function writeAgentReads(reads: Record<string, number>): void {
  try {
    localStorage.setItem(AGENT_READS_KEY, JSON.stringify(reads));
  } catch {
    // ignore storage failures
  }
}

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

function previewText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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

function notificationAge(
  item: NotificationItem,
  t: ReturnType<typeof useI18n>['t'],
): string {
  const createdAt = Date.parse(item.createdAt);
  if (!Number.isFinite(createdAt)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - createdAt) / 1000));
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

function conversationAge(
  updatedAt: number,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

export default function OrcaAgentsSidebar() {
  const { t } = useI18n();
  const { orcaProjectFilters } = useAppSettings();
  const projectFilters = useMemo(
    () => parseOrcaFilters(orcaProjectFilters),
    [orcaProjectFilters],
  );
  const location = useLocation();
  const navigate = useNavigate();
  const {
    notifications,
    unreadCount,
    loading: notificationsLoading,
    error: notificationsError,
    markRead,
    markAllRead,
  } = useNotifications();
  const [sideChatOpen, setSideChatOpen] = useState(false);
  const sideChats = useSideChats(sideChatOpen);
  const [showAllNotifications, setShowAllNotifications] = useState(false);
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [activeRuntimeWorking, setActiveRuntimeWorking] = useState<
    boolean | null
  >(null);
  const [agentReads, setAgentReads] = useState(readAgentReads);
  const [visibleScope, setVisibleScope] = useState<{
    ids: Set<string>;
    paths: Set<string>;
  } | null>(null);
  const [filterLoading, setFilterLoading] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);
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

  const loadVisibleProjects = useCallback(async () => {
    if (projectFilters.length === 0) {
      setVisibleScope(null);
      setFilterError(null);
      setFilterLoading(false);
      return;
    }
    setFilterLoading(true);
    try {
      const result = await api.orca.projects();
      const visible = result.projects.filter((project) =>
        projectMatchesFilters(project, projectFilters),
      );
      const ids = new Set<string>();
      const paths = new Set<string>();
      for (const project of visible) {
        paths.add(project.path);
        for (const workspace of project.workspaces) {
          ids.add(workspace.id);
          paths.add(workspace.path);
        }
      }
      setVisibleScope({ ids, paths });
      setFilterError(result.error ?? null);
    } catch (err) {
      setFilterError(
        err instanceof Error
          ? err.message
          : 'Could not load the filtered Orca projects.',
      );
      setVisibleScope({ ids: new Set(), paths: new Set() });
    } finally {
      setFilterLoading(false);
    }
  }, [projectFilters]);

  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const onRenamed = (event: Event) => {
      const detail = (
        event as CustomEvent<{ id?: string; title?: string }>
      ).detail;
      const id = detail?.id;
      const title = detail?.title;
      if (!id || !title) return;
      setAgents((current) =>
        current.map((agent) =>
          agent.id === id ? { ...agent, title } : agent,
        ),
      );
    };
    window.addEventListener('xj-orca-agent-renamed', onRenamed);
    return () =>
      window.removeEventListener('xj-orca-agent-renamed', onRenamed);
  }, []);

  useEffect(() => {
    void loadVisibleProjects();
  }, [loadVisibleProjects]);

  useEffect(() => {
    writeAgentReads(agentReads);
  }, [agentReads]);

  const markAgentRead = useCallback(
    (id: string, updatedAt: string | null) => {
      const stamp = Date.parse(updatedAt ?? '') || Date.now();
      setAgentReads((current) => {
        if ((current[id] ?? 0) >= stamp) return current;
        return { ...current, [id]: stamp };
      });
    },
    [],
  );

  const activeAgentId =
    location.pathname === '/orca'
      ? new URLSearchParams(location.search).get('id')
      : null;

  useEffect(() => {
    if (!activeAgentId) return;
    const agent = agents.find((item) => item.id === activeAgentId);
    if (!agent) return;
    markAgentRead(agent.id, agent.updatedAt);
  }, [activeAgentId, agents, markAgentRead]);

  const activeAgentEnvironment =
    agents.find((item) => item.id === activeAgentId)?.environment ?? null;

  useEffect(() => {
    setActiveRuntimeWorking(null);
    if (!activeAgentId) return;
    let alive = true;
    const load = async () => {
      try {
        const result = await api.agents.runtime(
          activeAgentId,
          activeAgentEnvironment,
        );
        if (alive) setActiveRuntimeWorking(result.runtime?.working ?? null);
      } catch {
        if (alive) setActiveRuntimeWorking(null);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 4_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeAgentId, activeAgentEnvironment]);

  const visibleAgents = useMemo(() => {
    if (projectFilters.length === 0) return agents;
    if (!visibleScope) return [];
    return agents.filter((agent) => {
      if (agent.worktreeId && visibleScope.ids.has(agent.worktreeId)) {
        return true;
      }
      return Boolean(
        agent.worktreePath && visibleScope.paths.has(agent.worktreePath),
      );
    });
  }, [agents, projectFilters, visibleScope]);

  const sessions = useMemo(() => {
    const rank = (agent: OrcaAgent) => (agent.state === 'working' ? 0 : 1);
    return [...visibleAgents].sort((left, right) => {
      const stateRank = rank(left) - rank(right);
      if (stateRank !== 0) return stateRank;
      const leftTime = Date.parse(left.updatedAt ?? '') || 0;
      const rightTime = Date.parse(right.updatedAt ?? '') || 0;
      return rightTime - leftTime;
    });
  }, [visibleAgents]);

  const recentNotifications = useMemo(
    () =>
      showAllNotifications ? notifications : notifications.slice(0, 3),
    [notifications, showAllNotifications],
  );

  const openAgent = (agent: OrcaAgent) => {
    markAgentRead(agent.id, agent.updatedAt);
    navigate(`/orca?id=${encodeURIComponent(agent.id)}`);
  };

  const openNotification = (item: NotificationItem) => {
    markRead(item.id);
    navigate(item.href);
  };

  const listItems = useMemo(() => {
    const sideChatItems = sideChats.conversations.map((conversation) => ({
      kind: 'sidechat' as const,
      id: `sidechat:${conversation.id}`,
      updatedAt: conversation.updatedAt,
      working: false,
      conversation,
    }));
    const agentItems = sessions.map((agent) => {
      const updatedAt = Date.parse(agent.updatedAt ?? '') || 0;
      const runtimeWorking =
        agent.id === activeAgentId ? activeRuntimeWorking : null;
      const working = runtimeWorking ?? agent.state === 'working';
      return {
        kind: 'agent' as const,
        id: `agent:${agent.id}`,
        updatedAt,
        unread: updatedAt > (agentReads[agent.id] ?? 0),
        working,
        tone: working
          ? 'is-working'
          : runtimeWorking === false
            ? 'is-done'
            : stateTone(agent.state),
        agent,
      };
    });
    return [...sideChatItems, ...agentItems].sort((left, right) => {
      const workingRank = Number(right.working) - Number(left.working);
      if (workingRank !== 0) return workingRank;
      return right.updatedAt - left.updatedAt;
    });
  }, [
    sideChats.conversations,
    sessions,
    agentReads,
    activeAgentId,
    activeRuntimeWorking,
  ]);

  const openSideChat = (id: string) => {
    sideChats.markRead(id);
    sideChats.setActiveId(id);
    setSideChatOpen(true);
  };

  const closeSideChat = () => {
    sideChats.discardEmpty();
    setSideChatOpen(false);
  };

  const createSideChat = () => {
    sideChats.createConversation();
    setSideChatOpen(true);
  };

  return (
    <aside
      className="agents-sidebar"
      aria-label={t('Orca agents and chats', 'Agentes y chats de Orca')}
    >
      <header className="agents-sidebar-head">
        <div className="agents-sidebar-heading">
          <Icon name="orca" width={14} height={14} />
          <span>{t('Orca panel', 'Panel de Orca')}</span>
          {!sideChatOpen && (
            <span className="agents-sidebar-count">
              {sessions.length + sideChats.conversations.length}
            </span>
          )}
        </div>
        {!sideChatOpen && (
          <button
            type="button"
            className="icon-btn agents-sidebar-refresh"
            onClick={() => {
              void load(true);
              void loadVisibleProjects();
            }}
            disabled={refreshing || filterLoading}
            title={t('Refresh agents', 'Actualizar agentes')}
            aria-label={t('Refresh agents', 'Actualizar agentes')}
          >
            <Icon
              name="refresh"
              width={13}
              height={13}
              className={
                refreshing || filterLoading ? 'is-spinning' : undefined
              }
            />
          </button>
        )}
      </header>

      {!sideChatOpen && (
      <section
        className="agents-notifications"
        aria-label={t('Notifications', 'Notificaciones')}
      >
        <div className="agents-notifications-head">
          <div className="agents-notifications-title">
            <Icon name="bell" width={12} height={12} />
            <span>{t('Notifications', 'Notificaciones')}</span>
            {unreadCount > 0 && (
              <span className="agents-sidebar-count">{unreadCount}</span>
            )}
          </div>
          <div className="agents-notifications-actions">
            {notifications.length > 3 && (
              <button
                type="button"
                className="agents-notifications-open"
                onClick={() => setShowAllNotifications((value) => !value)}
              >
                {showAllNotifications
                  ? t('Show less', 'Ver menos')
                  : t('Show all', 'Ver todas')}
              </button>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                className="agents-notifications-open"
                onClick={markAllRead}
              >
                {t('Mark all read', 'Marcar leídas')}
              </button>
            )}
          </div>
        </div>
        <div
          className={`agents-notifications-list${
            showAllNotifications ? ' is-expanded' : ''
          }`}
        >
          {notificationsLoading && notifications.length === 0 ? (
            <span className="agents-notifications-empty">
              {t('Loading notifications…', 'Cargando notificaciones…')}
            </span>
          ) : recentNotifications.length === 0 ? (
            <span className="agents-notifications-empty">
              {notificationsError
                ? t(
                    'Could not load notifications.',
                    'No se pudieron cargar las notificaciones.',
                  )
                : t('You are all caught up.', 'Todo al día.')}
            </span>
          ) : (
            recentNotifications.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`agents-notification${item.read ? '' : ' is-unread'}`}
                onClick={() => openNotification(item)}
                title={t(item.body.en, item.body.es)}
              >
                <span className={`agents-notification-icon is-${item.tone}`}>
                  <Icon name={item.icon as IconName} width={12} height={12} />
                </span>
                <span className="agents-notification-main">
                  <span className="agents-notification-title">
                    {t(item.title.en, item.title.es)}
                  </span>
                  <span className="agents-notification-meta">
                    {t(item.source.en, item.source.es)}
                    {notificationAge(item, t)
                      ? ` · ${notificationAge(item, t)}`
                      : ''}
                  </span>
                </span>
                {!item.read && (
                  <span className="agents-notification-dot" aria-hidden="true" />
                )}
              </button>
            ))
          )}
        </div>
      </section>
      )}

      {sideChatOpen ? (
        <SideChatsPanel sideChats={sideChats} onBack={closeSideChat} />
      ) : (
        <div className="agents-sidebar-scroll">
          <button
            type="button"
            className="agents-sidebar-new-sidechat"
            onClick={createSideChat}
          >
            <Icon name="plus" width={12} height={12} />
            {t('New side chat', 'Nuevo side chat')}
          </button>

          {(loading || filterLoading) && listItems.length === 0 ? (
            <div className="agents-sidebar-skeleton">
              <Skeleton lines={2} />
              <Skeleton lines={2} />
              <Skeleton lines={2} />
            </div>
          ) : listItems.length === 0 ? (
            <div className="agents-sidebar-empty">
              <Icon name="bot" width={18} height={18} />
              <span>
                {error || filterError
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
            listItems.map((item) => {
              if (item.kind === 'sidechat') {
                const conversation = item.conversation;
                const age = conversationAge(conversation.updatedAt, t);
                const title = sideChats.titleFor(conversation);
                const lastMessage =
                  conversation.messages[conversation.messages.length - 1];
                const preview =
                  sideChats.sendingConversationId === conversation.id
                    ? t('Thinking...', 'Pensando...')
                    : previewText(lastMessage?.text) ||
                      t('No messages yet', 'Sin mensajes todavía');
                return (
                  <div className="agents-sidebar-sidechat-wrap" key={item.id}>
                    <button
                      type="button"
                      className={`agents-sidebar-row agents-sidebar-sidechat-row${
                        conversation.unread ? ' is-unread' : ''
                      }`}
                      onClick={() => openSideChat(conversation.id)}
                      title={`${title}${preview ? `\n${preview}` : ''}${
                        age ? `\n${age}` : ''
                      }`}
                    >
                      <span className="agents-sidebar-dot-placeholder" />
                      <span className="agents-sidebar-provider">
                        <Icon name="sparkles" width={14} height={14} />
                      </span>
                      <span className="agents-sidebar-main">
                        <span className="agents-sidebar-title">{title}</span>
                        <span className="agents-sidebar-preview">{preview}</span>
                        {age && (
                          <span className="agents-sidebar-meta">{age}</span>
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="agents-sidebar-sidechat-delete"
                      onClick={() =>
                        void sideChats.deleteConversationById(conversation.id)
                      }
                      title={t('Delete side chat', 'Eliminar side chat')}
                      aria-label={t('Delete side chat', 'Eliminar side chat')}
                    >
                      <Icon name="trash" width={12} height={12} />
                    </button>
                  </div>
                );
              }

              const agent = item.agent;
              const tone = item.tone;
              const brand = providerBrand(agent.agent);
              const age = agentAge(agent, t);
              const meta = [agent.workspace || agent.repo, age]
                .filter(Boolean)
                .join(' · ');
              const preview = item.working
                ? t('Thinking...', 'Pensando...')
                : previewText(agent.lastMessage) ||
                  t('No messages yet', 'Sin mensajes todavía');
              const active = agent.id === activeAgentId;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`agents-sidebar-row${
                    active ? ' is-active' : ''
                  }${item.unread ? ' is-unread' : ''}`}
                  onClick={() => openAgent(agent)}
                  title={`${agentTitle(agent)}${meta ? `\n${meta}` : ''}`}
                >
                  {tone === 'is-done' ? (
                    <span className="agents-sidebar-dot-placeholder" />
                  ) : (
                    <span className={`orca-status-dot sm ${tone}`} />
                  )}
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
                    <span className="agents-sidebar-preview">{preview}</span>
                    <span className="agents-sidebar-meta">{meta}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}

    </aside>
  );
}
