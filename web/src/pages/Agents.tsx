import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  formatAge,
  type OrcaAgent,
  type OrcaAgentConversation,
  type OrcaAgentEntry,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { MarkdownPreview } from '../lib/markdown';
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
  const [listCollapsed, setListCollapsed] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(
    () => new Set(),
  );
  const [collapsedWorkspaces, setCollapsedWorkspaces] = useState<Set<string>>(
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
    return agents.filter((agent) => {
      if (filter === 'working') return agent.state === 'working';
      if (filter === 'done') return agent.state !== 'working';
      return true;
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

  const toggleProject = (project: string) => {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(project)) next.delete(project);
      else next.add(project);
      return next;
    });
  };

  const toggleWorkspace = (key: string) => {
    setCollapsedWorkspaces((current) => {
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
          if (window.matchMedia('(max-width: 860px)').matches) {
            setListCollapsed(true);
          }
        }}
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
        icon="bot"
        title={t('Agents', 'Agentes')}
        subtitle={t(
          'AI agents working across your Orca workspaces.',
          'Agentes de IA trabajando en tus workspaces de Orca.',
        )}
        actions={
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
        }
      />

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
                groups.map((project) => {
                  const projectCollapsed = collapsedProjects.has(project.project);
                  return (
                    <section className="agent-project-group" key={project.project}>
                      <button
                        className="agent-project-head"
                        type="button"
                        onClick={() => toggleProject(project.project)}
                      >
                        <Icon
                          name={projectCollapsed ? 'chevron-right' : 'chevron-down'}
                          width={12}
                          height={12}
                        />
                        <Icon name="git" width={12} height={12} />
                        <span className="agent-project-name">{project.project}</span>
                        <span className="tab-count">{project.count}</span>
                      </button>
                      {!projectCollapsed && (
                        <div className="agent-project-body">
                          {project.workspaces.map((group) => {
                            const key = `${project.project}::${group.workspace}`;
                            const workspaceCollapsed = collapsedWorkspaces.has(key);
                            return (
                              <section className="agent-workspace-group" key={key}>
                                <button
                                  className="agent-workspace-head"
                                  type="button"
                                  onClick={() => toggleWorkspace(key)}
                                >
                                  <Icon
                                    name={
                                      workspaceCollapsed
                                        ? 'chevron-right'
                                        : 'chevron-down'
                                    }
                                    width={11}
                                    height={11}
                                  />
                                  <Icon name="folder" width={12} height={12} />
                                  <span className="agent-workspace-name">
                                    {group.workspace}
                                  </span>
                                  <span className="tab-count">
                                    {group.agents.length}
                                  </span>
                                </button>
                                {!workspaceCollapsed && (
                                  <div className="agent-list">
                                    {group.agents.map(renderAgentRow)}
                                  </div>
                                )}
                              </section>
                            );
                          })}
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
                <span className={`agent-avatar ${stateTone(selected.state)}`}>
                  <Icon name="bot" width={17} height={17} />
                </span>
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
    </div>
  );
}
