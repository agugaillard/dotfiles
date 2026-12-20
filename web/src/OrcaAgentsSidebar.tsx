import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useNotifications } from './Notifications';
import { useFloatingChats } from './FloatingChats';

const REFRESH_MS = 15_000;
const RUNTIME_REFRESH_MS = 2_000;
const DEFAULT_NOTIFICATIONS_LIMIT = 4;
const DEFAULT_RECENT_CHATS_LIMIT = 10;
const MAX_RECENT_CHATS_LIMIT = 100;
const AGENT_READS_KEY = profileStorageKey('xj-orca-agent-reads-v2');
const AGENTS_CACHE_KEY = profileStorageKey('xj-orca-agents-cache-v1');
const VISIBLE_SCOPE_KEY = profileStorageKey('xj-orca-visible-scope-v1');
const NOTIFICATIONS_COLLAPSED_KEY = 'xj-right-notifications-collapsed';

type FeedFilter = 'all' | 'agents' | 'chats';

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

function readCachedAgents(): OrcaAgent[] {
  try {
    const raw = localStorage.getItem(AGENTS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is OrcaAgent =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as OrcaAgent).id === 'string' &&
            typeof (item as OrcaAgent).agent === 'string' &&
            typeof (item as OrcaAgent).state === 'string',
        )
      : [];
  } catch {
    return [];
  }
}

function writeCachedAgents(agents: OrcaAgent[]): void {
  try {
    localStorage.setItem(AGENTS_CACHE_KEY, JSON.stringify(agents));
  } catch {
    // ignore storage failures
  }
}

type VisibleScope = { ids: Set<string>; paths: Set<string> };

function readCachedVisibleScope(filtersKey: string): VisibleScope | null {
  try {
    const raw = localStorage.getItem(VISIBLE_SCOPE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as {
      filters?: unknown;
      ids?: unknown;
      paths?: unknown;
    };
    if (record.filters !== filtersKey) return null;
    const ids = Array.isArray(record.ids)
      ? record.ids.filter((value): value is string => typeof value === 'string')
      : [];
    const paths = Array.isArray(record.paths)
      ? record.paths.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    return { ids: new Set(ids), paths: new Set(paths) };
  } catch {
    return null;
  }
}

function writeCachedVisibleScope(
  filtersKey: string,
  ids: Set<string>,
  paths: Set<string>,
): void {
  try {
    localStorage.setItem(
      VISIBLE_SCOPE_KEY,
      JSON.stringify({
        filters: filtersKey,
        ids: [...ids],
        paths: [...paths],
      }),
    );
  } catch {
    // ignore storage failures
  }
}

function readNotificationsCollapsed(): boolean {
  try {
    return localStorage.getItem(NOTIFICATIONS_COLLAPSED_KEY) === '1';
  } catch {
    return false;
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
  if (key === 'dsh' || key.includes('deepseek')) return 'deepseek';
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

function shortAge(
  timestamp: number,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 45) return t('now', 'ahora');
  return formatAge(seconds);
}

function fullAge(
  timestamp: number,
  t: ReturnType<typeof useI18n>['t'],
): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  return t('{age} ago', 'hace {age}', { age: formatAge(seconds) });
}

export default function OrcaAgentsSidebar() {
  const { t } = useI18n();
  const { orcaProjectFilters, orcaRecentChatsLimit } = useAppSettings();
  const recentChatsLimit = Number.isFinite(orcaRecentChatsLimit)
    ? Math.min(
        MAX_RECENT_CHATS_LIMIT,
        Math.max(1, Math.trunc(orcaRecentChatsLimit)),
      )
    : DEFAULT_RECENT_CHATS_LIMIT;
  const projectFilters = useMemo(
    () => parseOrcaFilters(orcaProjectFilters),
    [orcaProjectFilters],
  );
  const filtersKey = useMemo(() => JSON.stringify(projectFilters), [projectFilters]);
  const location = useLocation();
  const navigate = useNavigate();
  const {
    notifications,
    unreadCount,
    loading: notificationsLoading,
    error: notificationsError,
    markRead,
    markAllRead,
    dismiss,
  } = useNotifications();
  const {
    sideChats,
    openSideChat: openSideChatWindow,
    newSideChat,
    sideChatWindowIds,
    agentWindowIds,
    visibleAgentWindowIds,
    openAgentChat,
  } = useFloatingChats();
  const [showAllNotifications, setShowAllNotifications] = useState(false);
  const [notificationsCollapsed, setNotificationsCollapsed] = useState(
    readNotificationsCollapsed,
  );
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [agents, setAgents] = useState<OrcaAgent[]>(readCachedAgents);
  const [activeRuntimeWorking, setActiveRuntimeWorking] = useState<
    boolean | null
  >(null);
  const [agentReads, setAgentReads] = useState(readAgentReads);
  const [visibleScope, setVisibleScope] = useState<VisibleScope | null>(() =>
    readCachedVisibleScope(filtersKey),
  );
  const [filterLoading, setFilterLoading] = useState(false);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await api.agents.list();
      setAgents(result.agents);
      setError(result.error ?? null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load agents.',
      );
    } finally {
      setLoading(false);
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
      writeCachedVisibleScope(filtersKey, ids, paths);
      setVisibleScope({ ids, paths });
      setFilterError(result.error ?? null);
    } catch (err) {
      setFilterError(
        err instanceof Error
          ? err.message
          : 'Could not load the filtered projects.',
      );
      setVisibleScope((current) =>
        current ?? { ids: new Set(), paths: new Set() },
      );
    } finally {
      setFilterLoading(false);
    }
  }, [filtersKey, projectFilters]);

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
    setVisibleScope(readCachedVisibleScope(filtersKey));
  }, [filtersKey]);

  useEffect(() => {
    void loadVisibleProjects();
  }, [loadVisibleProjects]);

  useEffect(() => {
    writeAgentReads(agentReads);
  }, [agentReads]);

  useEffect(() => {
    writeCachedAgents(agents);
  }, [agents]);

  useEffect(() => {
    try {
      localStorage.setItem(
        NOTIFICATIONS_COLLAPSED_KEY,
        notificationsCollapsed ? '1' : '0',
      );
    } catch {
      // ignore storage failures
    }
  }, [notificationsCollapsed]);

  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [searchOpen]);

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

  useEffect(() => {
    const onAgentRead = (event: Event) => {
      const detail = (
        event as CustomEvent<{ id?: string; updatedAt?: string | null }>
      ).detail;
      if (!detail?.id) return;
      markAgentRead(detail.id, detail.updatedAt ?? new Date().toISOString());
    };
    window.addEventListener('xj-orca-agent-read', onAgentRead);
    return () => window.removeEventListener('xj-orca-agent-read', onAgentRead);
  }, [markAgentRead]);

  useEffect(() => {
    for (const agent of agents) {
      if (visibleAgentWindowIds.has(agent.id)) {
        markAgentRead(agent.id, agent.updatedAt);
      }
    }
  }, [agents, visibleAgentWindowIds, markAgentRead]);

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
    const loadRuntime = async () => {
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
    void loadRuntime();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadRuntime();
    }, RUNTIME_REFRESH_MS);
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
      showAllNotifications
        ? notifications
        : notifications.slice(0, DEFAULT_NOTIFICATIONS_LIMIT),
    [notifications, showAllNotifications],
  );

  const openAgent = (agent: OrcaAgent) => {
    markAgentRead(agent.id, agent.updatedAt);
    openAgentChat(agent);
  };

  const openAgentInPage = (agent: OrcaAgent) => {
    markAgentRead(agent.id, agent.updatedAt);
    navigate(`/orca?id=${encodeURIComponent(agent.id)}`);
  };

  const openNotification = (item: NotificationItem) => {
    markRead(item.id);
    navigate(item.href);
  };

  const allListItems = useMemo(() => {
    const sideChatItems = sideChats.conversations.map((conversation) => ({
      kind: 'sidechat' as const,
      id: `sidechat:${conversation.id}`,
      updatedAt: conversation.updatedAt,
      working: sideChats.sendingConversationId === conversation.id,
      unread: Boolean(conversation.unread),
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
          ? ('is-working' as const)
          : runtimeWorking === false
            ? ('is-done' as const)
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
    sideChats.sendingConversationId,
    sessions,
    agentReads,
    activeAgentId,
    activeRuntimeWorking,
  ]);

  const agentsCount = sessions.length;
  const chatsCount = sideChats.conversations.length;

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return allListItems.filter((item) => {
      if (feedFilter === 'agents' && item.kind !== 'agent') return false;
      if (feedFilter === 'chats' && item.kind !== 'sidechat') return false;
      if (!query) return true;
      if (item.kind === 'sidechat') {
        const title = sideChats.titleFor(item.conversation).toLowerCase();
        const last =
          item.conversation.messages[item.conversation.messages.length - 1]
            ?.text ?? '';
        return title.includes(query) || last.toLowerCase().includes(query);
      }
      const agent = item.agent;
      const haystack = [
        agentTitle(agent),
        agent.repo,
        agent.workspace,
        agent.agent,
        agent.lastMessage ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [allListItems, feedFilter, searchQuery, sideChats]);

  const searching = Boolean(searchQuery.trim());
  const visibleFeedItems = useMemo(
    () =>
      searching ? filteredItems : filteredItems.slice(0, recentChatsLimit),
    [filteredItems, recentChatsLimit, searching],
  );

  const createSideChat = () => {
    newSideChat();
  };

  const toggleSearch = () => {
    setSearchOpen((open) => {
      if (open) setSearchQuery('');
      return !open;
    });
  };

  const renderFeedItem = (item: (typeof allListItems)[number]) => {
    if (item.kind === 'sidechat') {
      const conversation = item.conversation;
      const ageShort = shortAge(conversation.updatedAt, t);
      const ageFull = fullAge(conversation.updatedAt, t);
      const title = sideChats.titleFor(conversation);
      const lastMessage =
        conversation.messages[conversation.messages.length - 1];
      const msgCount = conversation.messages.length;
      const preview =
        previewText(lastMessage?.text) ||
        (item.working ? '' : t('No messages yet', 'Sin mensajes todavía'));

      return (
        <div className="agents-sidebar-sidechat-wrap" key={item.id}>
          <button
            type="button"
            className={`agents-sidebar-row agents-sidebar-sidechat-row${
              sideChatWindowIds.has(conversation.id) ? ' is-active' : ''
            }${item.unread ? ' is-unread' : ''}${
              item.working ? ' is-working' : ''
            }`}
            onClick={() => openSideChatWindow(conversation.id)}
            title={`${title}${preview ? `\n${preview}` : ''}${
              ageFull ? `\n${ageFull}` : ''
            }`}
          >
            <span className="agents-sidebar-avatar is-sidechat">
              <Icon name="sparkles" width={14} height={14} />
              {item.working && (
                <span className="agents-avatar-badge is-working" />
              )}
            </span>
            <span className="agents-sidebar-main">
              <span className="agents-sidebar-top">
                <span className="agents-sidebar-title">{title}</span>
                <span className="agents-sidebar-right">
                  {item.working ? (
                    <span className="agents-live-pill">
                      {t('Active', 'Activo')}
                    </span>
                  ) : (
                    <>
                      {item.unread && (
                        <span
                          className="agents-unread-dot"
                          aria-label={t('Unread', 'Sin leer')}
                        />
                      )}
                      {ageShort && (
                        <span className="agents-sidebar-age">{ageShort}</span>
                      )}
                    </>
                  )}
                </span>
              </span>
              {preview && (
                <span className="agents-sidebar-preview">{preview}</span>
              )}
              <span className="agents-sidebar-tags">
                <span className="agents-meta-chip is-accent">
                  <Icon name="sparkles" width={10} height={10} />
                  {t('Side chat', 'Side chat')}
                </span>
                {msgCount > 0 && (
                  <span className="agents-meta-chip">
                    {msgCount === 1
                      ? t('1 msg', '1 msg')
                      : t('{count} msgs', '{count} msgs', { count: msgCount })}
                  </span>
                )}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="agents-sidebar-sidechat-delete"
            onClick={(event) => {
              event.stopPropagation();
              void sideChats.deleteConversationById(conversation.id);
            }}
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
    const updatedMs = item.updatedAt;
    const ageShort = shortAge(updatedMs, t);
    const ageFull = fullAge(updatedMs, t);
    const tooltipMeta = [agent.repo, agent.workspace, ageFull]
      .filter(Boolean)
      .join(' · ');
    const preview =
      previewText(agent.lastMessage) ||
      (item.working ? '' : t('No messages yet', 'Sin mensajes todavía'));
    const active =
      agent.id === activeAgentId || agentWindowIds.has(agent.id);

    return (
      <div className="agents-sidebar-agent-wrap" key={item.id}>
        <button
          type="button"
          className={`agents-sidebar-row${active ? ' is-active' : ''}${
            item.unread ? ' is-unread' : ''
          }${item.working ? ' is-working' : ''}${
            tone === 'is-error' ? ' is-error' : ''
          }`}
          onClick={() => openAgent(agent)}
          title={`${agentTitle(agent)}${tooltipMeta ? `\n${tooltipMeta}` : ''}`}
        >
        <span className="agents-sidebar-avatar">
          {brand ? (
            <BrandIcon name={brand} width={15} height={15} />
          ) : (
            <Icon name="bot" width={14} height={14} />
          )}
          {tone !== 'is-done' && (
            <span className={`agents-avatar-badge ${tone}`} />
          )}
        </span>
        <span className="agents-sidebar-main">
          <span className="agents-sidebar-top">
            <span className="agents-sidebar-title">{agentTitle(agent)}</span>
            <span className="agents-sidebar-right">
              {item.working ? (
                <span className="agents-live-pill">
                  <span className="agents-live-pill-dot" />
                  {t('Running', 'En curso')}
                </span>
              ) : (
                <>
                  {item.unread && (
                    <span
                      className="agents-unread-dot"
                      aria-label={t('Unread', 'Sin leer')}
                    />
                  )}
                  {ageShort && (
                    <span className="agents-sidebar-age">{ageShort}</span>
                  )}
                </>
              )}
            </span>
          </span>
          {preview && (
            <span className="agents-sidebar-preview">{preview}</span>
          )}
          {(agent.repo || agent.workspace) && (
            <span className="agents-sidebar-tags">
              {agent.repo && (
                <span className="agents-meta-chip is-repo">{agent.repo}</span>
              )}
              {agent.workspace && (
                <span className="agents-meta-chip is-branch">
                  <Icon name="branch" width={10} height={10} />
                  <span>{agent.workspace}</span>
                </span>
              )}
            </span>
          )}
        </span>
        </button>
        <button
          type="button"
          className="agents-sidebar-agent-open"
          onClick={(event) => {
            event.stopPropagation();
            openAgentInPage(agent);
          }}
          title={t('Open in Agents page', 'Abrir en la página de Agentes')}
          aria-label={t(
            'Open in Agents page',
            'Abrir en la página de Agentes',
          )}
        >
          <Icon name="external" width={12} height={12} />
        </button>
      </div>
    );
  };

  return (
    <aside
      className="agents-sidebar"
      aria-label={t('Agents and chats', 'Agentes y chats')}
    >
      <section
        className={`agents-notifications${
          notificationsCollapsed ? ' is-collapsed' : ''
        }`}
        aria-label={t('Notifications', 'Notificaciones')}
      >
          <div className="agents-notifications-head">
            <button
              type="button"
              className="agents-notifications-toggle"
              onClick={() => setNotificationsCollapsed((value) => !value)}
              aria-expanded={!notificationsCollapsed}
              title={
                notificationsCollapsed
                  ? t('Expand notifications', 'Expandir notificaciones')
                  : t('Collapse notifications', 'Contraer notificaciones')
              }
            >
              <Icon
                name="chevron-down"
                width={12}
                height={12}
                className={`agents-notifications-chevron${
                  notificationsCollapsed ? ' is-collapsed' : ''
                }`}
              />
              <span
                className={`agents-notifications-bell${
                  unreadCount > 0 ? ' has-unread' : ''
                }`}
              >
                <Icon name="bell" width={12} height={12} />
              </span>
              <span className="agents-notifications-label">
                {t('Notifications', 'Notificaciones')}
              </span>
              {unreadCount > 0 && (
                <span className="agents-sidebar-count is-unread">
                  {unreadCount}
                </span>
              )}
            </button>

            <div className="agents-notifications-actions">
              {!notificationsCollapsed &&
                notifications.length > DEFAULT_NOTIFICATIONS_LIMIT && (
                <button
                  type="button"
                  className="agents-notifications-open"
                  onClick={() => setShowAllNotifications((value) => !value)}
                >
                  {showAllNotifications
                    ? t('Less', 'Menos')
                    : t('All ({count})', 'Todas ({count})', {
                        count: notifications.length,
                      })}
                </button>
              )}
              {!notificationsCollapsed && unreadCount > 0 && (
                <button
                  type="button"
                  className="agents-notifications-open"
                  onClick={markAllRead}
                  title={t('Mark all as read', 'Marcar todas como leídas')}
                >
                  {t('Read all', 'Leídas')}
                </button>
              )}
            </div>
          </div>

          {!notificationsCollapsed && (
            <div
              className={`agents-notifications-list${
                showAllNotifications ? ' is-expanded' : ''
              }`}
            >
              {notificationsLoading && notifications.length === 0 ? (
                <div className="agents-notifications-skeleton">
                  <Skeleton lines={2} />
                </div>
              ) : recentNotifications.length === 0 ? (
                <div className="agents-notifications-empty">
                  <Icon name="check" width={13} height={13} />
                  <span>
                    {notificationsError
                      ? t(
                          'Could not load notifications.',
                          'No se pudieron cargar las notificaciones.',
                        )
                      : t('You are all caught up.', 'Todo al día.')}
                  </span>
                </div>
              ) : (
                recentNotifications.map((item) => {
                  const titleText = t(item.title.en, item.title.es);
                  const bodyText = t(item.body.en, item.body.es).trim();
                  const sourceText = t(item.source.en, item.source.es);
                  const createdMs = Date.parse(item.createdAt);
                  const ageShort = shortAge(createdMs, t);
                  const ageFull = fullAge(createdMs, t);
                  const subtitle =
                    bodyText && bodyText !== titleText
                      ? `${sourceText} · ${bodyText}`
                      : sourceText;

                  return (
                    <div
                      key={item.id}
                      className={`agents-notification-wrap${
                        item.read ? ' is-read' : ' is-unread'
                      }`}
                    >
                      <button
                        type="button"
                        className={`agents-notification is-${item.tone}${
                          item.read ? '' : ' is-unread'
                        }`}
                        onClick={() => openNotification(item)}
                        title={[titleText, bodyText, ageFull]
                          .filter(Boolean)
                          .join('\n')}
                      >
                        <span
                          className={`agents-notification-icon is-${item.tone}`}
                        >
                          <Icon
                            name={item.icon as IconName}
                            width={13}
                            height={13}
                          />
                        </span>
                        <span className="agents-notification-main">
                          <span className="agents-notification-top">
                            <span className="agents-notification-title">
                              {titleText}
                            </span>
                            <span className="agents-notification-right">
                              {!item.read && (
                                <span
                                  className="agents-notification-dot"
                                  aria-hidden="true"
                                />
                              )}
                              {ageShort && (
                                <span className="agents-notification-age">
                                  {ageShort}
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="agents-notification-meta">
                            {subtitle}
                          </span>
                        </span>
                      </button>
                      <div className="agents-notification-quick">
                        <button
                          type="button"
                          className="agents-notification-quick-btn is-dismiss"
                          onClick={(event) => {
                            event.stopPropagation();
                            dismiss(item.id);
                          }}
                          title={t('Dismiss notification', 'Descartar notificación')}
                          aria-label={t(
                            'Dismiss notification',
                            'Descartar notificación',
                          )}
                        >
                          <Icon name="x" width={11} height={11} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
      </section>

      <div className="agents-feed-shell">
          <div className="agents-feed-toolbar">
            <div
              className="agents-feed-tabs"
              role="tablist"
              aria-label={t('Filter activity', 'Filtrar actividad')}
            >
              <button
                type="button"
                role="tab"
                aria-selected={feedFilter === 'all'}
                className={`agents-feed-tab${
                  feedFilter === 'all' ? ' is-active' : ''
                }`}
                onClick={() => setFeedFilter('all')}
              >
                <span>{t('All', 'Todos')}</span>
                <span className="agents-feed-tab-count">
                  {allListItems.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedFilter === 'agents'}
                className={`agents-feed-tab${
                  feedFilter === 'agents' ? ' is-active' : ''
                }`}
                onClick={() => setFeedFilter('agents')}
              >
                <span>{t('Agents', 'Agentes')}</span>
                <span className="agents-feed-tab-count">{agentsCount}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedFilter === 'chats'}
                className={`agents-feed-tab${
                  feedFilter === 'chats' ? ' is-active' : ''
                }`}
                onClick={() => setFeedFilter('chats')}
              >
                <span>{t('Chats', 'Chats')}</span>
                <span className="agents-feed-tab-count">{chatsCount}</span>
              </button>
            </div>

            <div className="agents-feed-tools">
              <button
                type="button"
                className={`agents-tool-btn${searchOpen ? ' is-active' : ''}`}
                onClick={toggleSearch}
                title={t('Filter agents and chats', 'Filtrar agentes y chats')}
                aria-label={t(
                  'Filter agents and chats',
                  'Filtrar agentes y chats',
                )}
                aria-pressed={searchOpen}
              >
                <Icon name="search" width={13} height={13} />
              </button>
            </div>
          </div>

          {searchOpen && (
            <div className="agents-feed-search">
              <Icon name="search" width={12} height={12} />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }
                }}
                placeholder={t(
                  'Search agents, repos, chats…',
                  'Buscar agentes, repos, chats…',
                )}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="agents-feed-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label={t('Clear search', 'Limpiar búsqueda')}
                >
                  <Icon name="x" width={11} height={11} />
                </button>
              )}
            </div>
          )}

          <div className="agents-sidebar-cta-wrap">
            <button
              type="button"
              className="agents-sidebar-new-sidechat"
              onClick={createSideChat}
            >
              <span className="agents-new-sidechat-icon">
                <Icon name="sparkles" width={13} height={13} />
              </span>
              <span className="agents-new-sidechat-text">
                {t('New side chat', 'Nuevo side chat')}
              </span>
              <span className="agents-new-sidechat-plus" aria-hidden="true">
                <Icon name="plus" width={12} height={12} />
              </span>
            </button>
          </div>

          <div className="agents-sidebar-scroll">
            {(loading || filterLoading) && allListItems.length === 0 ? (
              <div className="agents-sidebar-skeleton">
                <Skeleton lines={2} />
                <Skeleton lines={2} />
                <Skeleton lines={2} />
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="agents-sidebar-empty">
                <span className="agents-sidebar-empty-icon">
                  <Icon
                    name={feedFilter === 'chats' ? 'sparkles' : 'bot'}
                    width={18}
                    height={18}
                  />
                </span>
                <strong>
                  {searchQuery.trim()
                    ? t('No matches found', 'Sin resultados')
                    : error || filterError
                      ? t(
                          'Could not load agents.',
                          'No se pudieron cargar los agentes.',
                        )
                      : feedFilter === 'chats'
                        ? t('No side chats yet', 'Todavía no hay side chats')
                        : t(
                            'No open agents or chats',
                            'No hay agentes ni chats abiertos',
                          )}
                </strong>
                <span>
                  {searchQuery.trim()
                    ? t(
                        'Try a different keyword or clear the filter.',
                        'Probá con otra palabra o limpiá el filtro.',
                      )
                    : feedFilter === 'chats'
                      ? t(
                          'Start a quick side chat without leaving your current view.',
                          'Iniciá un side chat rápido sin salir de tu vista actual.',
                        )
                      : t(
                          'Active agent sessions and side chats will appear here.',
                          'Las sesiones de agentes y side chats aparecerán acá.',
                        )}
                </span>
              </div>
            ) : (
              <div className="agents-sidebar-group">
                <div className="agents-sidebar-group-list">
                  {visibleFeedItems.map(renderFeedItem)}
                </div>
                {!searching && filteredItems.length > recentChatsLimit && (
                  <div className="agents-sidebar-limit-note">
                    {t(
                      'Showing the last {shown} of {total}',
                      'Mostrando los últimos {shown} de {total}',
                      {
                        shown: recentChatsLimit,
                        total: filteredItems.length,
                      },
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
      </div>
    </aside>
  );
}
