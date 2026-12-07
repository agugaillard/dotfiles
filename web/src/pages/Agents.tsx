import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import { currentAccent } from '../lib/accent';
import {
  api,
  formatAge,
  type OrcaAgent,
  type OrcaAgentConversation,
  type OrcaAgentEntry,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { MarkdownPreview } from '../lib/markdown';
import { useTheme } from '../theme';
import { useUI } from '../ui';
import OrcaWorkspaces from './OrcaWorkspaces';

const MUTED_ACCENT = '#94a3b8';

function parseHex(value: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const valueInt = Number.parseInt(match[1] ?? '', 16);
  return [
    (valueInt >> 16) & 255,
    (valueInt >> 8) & 255,
    valueInt & 255,
  ];
}

function mixHex(from: string, to: string, amount: number): string {
  const a = parseHex(from);
  const b = parseHex(to);
  if (!a || !b) return from;
  const channel = (index: number) =>
    Math.round((a[index] ?? 0) * (1 - amount) + (b[index] ?? 0) * amount)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

function agentDotColor(accent: string, updatedAt: string | null): string {
  if (!updatedAt) return mixHex(accent, MUTED_ACCENT, 0.72);
  const age = Date.now() - new Date(updatedAt).getTime();
  const day = 86_400_000;
  if (!Number.isFinite(age) || age > 7 * day) {
    return mixHex(accent, '#b9c2cf', 0.62);
  }
  if (age > day) return mixHex(accent, '#ffffff', 0.38);
  return accent;
}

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

export default function Orca() {
  const { t } = useI18n();
  const { resolved } = useTheme();
  const ui = useUI();
  const [searchParams, setSearchParams] = useSearchParams();
  const agentParam = searchParams.get('id');
  const accent = useMemo(() => currentAccent(), [resolved]);
  const [agents, setAgents] = useState<OrcaAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AgentFilter>('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<'chats' | 'workspaces'>('chats');
  const [selected, setSelected] = useState<OrcaAgent | null>(null);
  const [listCollapsed, setListCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );
  const [conversation, setConversation] = useState<OrcaAgentConversation | null>(
    null,
  );
  const [conversationLoading, setConversationLoading] = useState(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);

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

  const loadConversation = useCallback(
    async (id: string, silent = false) => {
      if (!silent) setConversationLoading(true);
      try {
        const result = await api.agents.messages(id);
        setConversation(result.conversation);
        setConversationError(result.error ?? null);
      } catch (err) {
        setConversationError(
          err instanceof Error
            ? err.message
            : t('Could not load the chat', 'No se pudo cargar el chat'),
        );
      } finally {
        if (!silent) setConversationLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const selectedId = selected?.id ?? null;

  useEffect(() => {
    setSelected((current) =>
      current ? agents.find((agent) => agent.id === current.id) ?? null : null,
    );
  }, [agents]);

  useEffect(() => {
    if (!agentParam) return;
    const agent = agents.find((item) => item.id === agentParam);
    if (!agent) return;
    setSelected(agent);
    if (window.matchMedia('(max-width: 860px)').matches) {
      setListCollapsed(true);
    }
  }, [agents, agentParam]);

  useEffect(() => {
    if (!selectedId) {
      setConversation(null);
      setConversationError(null);
      return;
    }
    setConversation(null);
    void loadConversation(selectedId);
    const timer = window.setInterval(
      () => void loadConversation(selectedId, true),
      4_000,
    );
    return () => window.clearInterval(timer);
  }, [selectedId, loadConversation]);

  useEffect(() => {
    const list = messagesRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [conversation?.entries.length, selectedId]);

  const working = agents.filter((agent) => agent.state === 'working').length;
  const done = agents.length - working;

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return agents.filter((agent) => {
      if (filter === 'working') return agent.state === 'working';
      if (filter === 'done') return agent.state !== 'working';
      if (!query) return true;
      return `${agentTitle(agent)} ${agent.agent} ${agent.repo} ${agent.workspace} ${agent.lastMessage ?? ''}`
        .toLowerCase()
        .includes(query);
    });
  }, [agents, filter, search]);

  const groups = useMemo(() => {
    const byGroup = new Map<
      string,
      { project: string; workspace: string; agents: OrcaAgent[] }
    >();
    for (const agent of visible) {
      const project = agent.repo || t('No project', 'Sin proyecto');
      const workspace = agent.workspace || t('No workspace', 'Sin workspace');
      const key = `${project}::${workspace}`;
      let group = byGroup.get(key);
      if (!group) {
        group = { project, workspace, agents: [] };
        byGroup.set(key, group);
      }
      group.agents.push(agent);
    }
    return [...byGroup.entries()]
      .sort(
        ([, a], [, b]) =>
          a.project.localeCompare(b.project) ||
          a.workspace.localeCompare(b.workspace),
      )
      .map(([key, group]) => ({
        key,
        label:
          group.project === group.workspace
            ? group.project
            : `${group.project} / ${group.workspace}`,
        agents: [...group.agents].sort((a, b) => {
          const aWorking = a.state === 'working';
          const bWorking = b.state === 'working';
          if (aWorking !== bWorking) return aWorking ? -1 : 1;
          return (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
        }),
      }));
  }, [visible, t]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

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

  const sendMessage = async () => {
    const text = draft.trim();
    if (!text || !selected || selected.kind !== 'chat' || sending) return;
    setSending(true);
    try {
      const result = await api.agents.send(selected.id, text);
      if (!result.sent) {
        throw new Error(
          result.error ||
            t('Could not send the message', 'No se pudo enviar el mensaje'),
        );
      }
      setDraft('');
      ui.toast(t('Message sent', 'Mensaje enviado'), 'ok');
      window.setTimeout(() => void loadConversation(selected.id, true), 900);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not send the message', 'No se pudo enviar el mensaje'),
        'danger',
      );
    } finally {
      setSending(false);
    }
  };

  const renderAgentRow = (agent: OrcaAgent) => {
    const tone = stateTone(agent.state);
    return (
      <button
        key={agent.id}
        type="button"
        className={`agent-row${selected?.id === agent.id ? ' is-selected' : ''}`}
        onClick={() => {
          setSelected(agent);
          if (agentParam) setSearchParams({}, { replace: true });
          if (window.matchMedia('(max-width: 860px)').matches) {
            setListCollapsed(true);
          }
        }}
      >
        <span
          className={`agent-dot ${tone}`}
          style={{ background: agentDotColor(accent, agent.updatedAt) }}
          title={stateLabel(agent.state, t)}
        />
        <span className="agent-row-body">
          <span className="agent-row-top">
            <span className="agent-row-title-wrap">
              <strong>{agentTitle(agent)}</strong>
            </span>
            <span className="agent-row-time">{agentAge(agent, t)}</span>
          </span>
          <span className="agent-row-preview">
            {agent.agent} ·{' '}
            {agent.lastMessage || t('No messages yet.', 'Sin mensajes todavía.')}
          </span>
        </span>
      </button>
    );
  };

  const renderEntry = (entry: OrcaAgentEntry, index: number) => {
    if (entry.kind === 'tool') {
      return (
        <div className="agent-tool-row" key={`tool-${index}`}>
          <Icon name="terminal" width={12} height={12} />
          <span className="agent-tool-name">
            {entry.name || t('Tool call', 'Llamada a herramienta')}
          </span>
          {entry.state && (
            <span className="badge badge-neutral">{entry.state}</span>
          )}
        </div>
      );
    }
    if (entry.kind === 'message') {
      const isUser = entry.role === 'user';
      return (
        <div
          key={`msg-${index}`}
          className={`agent-msg ${isUser ? 'is-user' : 'is-assistant'}`}
        >
          <span className="agent-msg-role">
            {isUser ? t('You', 'Vos') : selected?.agent || entry.role || 'agent'}
          </span>
          {isUser ? <p>{entry.text}</p> : <MarkdownPreview content={entry.text} />}
        </div>
      );
    }
    if (!entry.text) return null;
    return (
      <div key={`other-${index}`} className="agent-msg is-system">
        <p>{entry.text}</p>
      </div>
    );
  };

  return (
    <div className="agents-page">
      <PageHeader
        icon="orca"
        title={t('Orca', 'Orca')}
        subtitle={t(
          'Agents and workspaces managed by Orca.',
          'Agentes y workspaces administrados por Orca.',
        )}
        actions={
          <>
            <button
              className="btn"
              type="button"
              onClick={() =>
                setView((current) =>
                  current === 'chats' ? 'workspaces' : 'chats',
                )
              }
            >
              <Icon
                name={view === 'chats' ? 'folder' : 'bot'}
                width={13}
                height={13}
              />
              {view === 'chats'
                ? t('Workspaces', 'Workspaces')
                : t('Chats', 'Chats')}
            </button>
            {view === 'chats' && (
              <>
                <button
                  className="btn"
                  type="button"
                  onClick={() => setListCollapsed((value) => !value)}
                >
                  <Icon name="sidebar" width={13} height={13} />
                  {listCollapsed
                    ? t('Show chats', 'Mostrar chats')
                    : t('Hide chats', 'Ocultar chats')}
                </button>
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
              </>
            )}
          </>
        }
      />

      {view === 'workspaces' ? (
        <OrcaWorkspaces onChanged={() => void load(true)} />
      ) : (
        <>
          {error && <div className="alert">{error}</div>}

          {!listCollapsed && (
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
      )}

      <div
        className={`agents-layout mt${listCollapsed ? ' is-list-collapsed' : ''}`}
      >
        {!listCollapsed && (
          <aside className="agents-sidebar">
            <div className="agents-sidebar-head">
              <strong>{t('Chats', 'Chats')}</strong>
              <span className="muted">{visible.length}</span>
            </div>
            <div className="agents-search">
              <Icon name="search" width={12} height={12} />
              <input
                value={search}
                placeholder={t('Search chats…', 'Buscar chats…')}
                aria-label={t('Search chats', 'Buscar chats')}
                onChange={(event) => setSearch(event.target.value)}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label={t('Clear search', 'Limpiar búsqueda')}
                >
                  <Icon name="x" width={10} height={10} />
                </button>
              )}
            </div>
            <div className="agents-sidebar-scroll">
              {loading ? (
                <div className="agent-list">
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
              ) : groups.length === 0 ? (
                <p className="agents-sidebar-empty">
                  {agents.length === 0
                    ? t('No agents found.', 'No se encontraron agentes.')
                    : t('No agents match this filter.', 'Ningún agente coincide con este filtro.')}
                </p>
              ) : (
                groups.map((group) => {
                  const collapsed = collapsedGroups.has(group.key);
                  return (
                    <section className="agent-group" key={group.key}>
                      <button
                        className="agent-group-head"
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                      >
                        <Icon
                          name={collapsed ? 'chevron-right' : 'chevron-down'}
                          width={11}
                          height={11}
                        />
                        <Icon name="folder" width={12} height={12} />
                        <span className="agent-group-name">{group.label}</span>
                        <span className="tab-count">{group.agents.length}</span>
                      </button>
                      {!collapsed && (
                        <div className="agent-list">
                          {group.agents.map(renderAgentRow)}
                        </div>
                      )}
                    </section>
                  );
                })
              )}
            </div>
          </aside>
        )}

        <section className="agent-chat-panel">
          {selected ? (
            <>
              <header className="agent-chat-head">
                <span
                  className={`agent-dot agent-dot-lg ${stateTone(selected.state)}`}
                  style={{ background: agentDotColor(accent, selected.updatedAt) }}
                  title={stateLabel(selected.state, t)}
                />
                <div className="agent-chat-title">
                  <strong>{agentTitle(selected)}</strong>
                  <span>
                    {selected.agent} · {stateLabel(selected.state, t)}
                    {selected.repo ? ` · ${selected.repo}` : ''}
                    {selected.workspace ? ` · ${selected.workspace}` : ''}
                  </span>
                </div>
                <div className="agent-chat-actions">
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Copy session ID', 'Copiar ID de sesión')}
                    aria-label={t('Copy session ID', 'Copiar ID de sesión')}
                    onClick={() => void copy(selected.id, t('Session ID', 'ID de sesión'))}
                  >
                    <Icon name="copy" width={13} height={13} />
                  </button>
                  {selected.worktreePath && (
                    <button
                      className="icon-btn"
                      type="button"
                      title={t('Copy workspace path', 'Copiar ruta del workspace')}
                      aria-label={t('Copy workspace path', 'Copiar ruta del workspace')}
                      onClick={() =>
                        void copy(
                          selected.worktreePath,
                          t('Workspace path', 'Ruta del workspace'),
                        )
                      }
                    >
                      <Icon name="folder" width={13} height={13} />
                    </button>
                  )}
                </div>
              </header>

              <div className="agent-chat-messages" ref={messagesRef}>
                {conversationLoading && !conversation ? (
                  <Skeleton lines={5} />
                ) : conversationError ? (
                  <div className="alert">{conversationError}</div>
                ) : conversation && conversation.entries.length > 0 ? (
                  conversation.entries.map(renderEntry)
                ) : (
                  <div className="agent-chat-empty">
                    <Icon name="bot" width={20} height={20} />
                    <strong>{t('No messages yet.', 'Sin mensajes todavía.')}</strong>
                    <span>
                      {t(
                        'Send a message to start the conversation.',
                        'Mandá un mensaje para empezar la conversación.',
                      )}
                    </span>
                  </div>
                )}
              </div>

              {conversation?.limited && (
                <div className="agent-chat-limited">
                  {t(
                    'Showing the latest 100 entries.',
                    'Mostrando las últimas 100 entradas.',
                  )}
                </div>
              )}

              <form
                className="agent-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage();
                }}
              >
                <textarea
                  rows={2}
                  value={draft}
                  disabled={sending || selected.kind !== 'chat'}
                  placeholder={
                    selected.kind === 'chat'
                      ? t('Message {agent}…', 'Mensaje para {agent}…', {
                          agent: selected.agent,
                        })
                      : t(
                          'This agent does not accept messages.',
                          'Este agente no acepta mensajes.',
                        )
                  }
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendMessage();
                    }
                  }}
                />
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={sending || !draft.trim() || selected.kind !== 'chat'}
                >
                  {sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')}
                </button>
              </form>
            </>
          ) : (
            <div className="agent-chat-placeholder">
              <EmptyState
                icon="bot"
                title={
                  agents.length === 0
                    ? t('No agents found', 'No se encontraron agentes')
                    : t('Select a chat', 'Elegí un chat')
                }
                description={
                  agents.length === 0
                    ? t(
                        'Orca reports no running or recent agents on this host.',
                        'Orca no reporta agentes activos o recientes en este host.',
                      )
                    : t(
                        'Choose an agent on the left to read its conversation and send messages.',
                        'Elegí un agente a la izquierda para leer la conversación y mandar mensajes.',
                      )
                }
              />
            </div>
          )}
        </section>
      </div>
        </>
      )}
    </div>
  );
}
