import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Skeleton } from './components';
import { Icon } from './icons';
import { AgentMessageContent } from './AgentMessage';
import {
  SkillComposer,
  type SkillComposerHandle,
} from './orca/SkillComposer';
import { useSkillSlashAutocomplete } from './orca/SkillSlashMenu';
import {
  cleanComposerText,
  extractSkillReferences,
} from './orca/skillTokens';
import {
  api,
  type OrcaAgent,
  type OrcaAgentConversation,
  type OrcaQueuedMessage,
} from './lib/api';
import { useAppSettings } from './lib/appSettings';
import { useI18n } from './lib/i18n';
import {
  AgentPromptCard,
  LiveDiffSummary,
  ProviderBadge,
  RunningCommands,
  ToolCallGroup,
  agentTitle,
  groupConversationEntries,
  providerMeta,
} from './orca/agentChatParts';
import { useUI } from './ui';

export default function FloatingAgentChat({
  agent,
  minimized,
  maximized,
  onHeaderPointerDown,
  onMinimize,
  onToggleMaximize,
  onClose,
  onOpenFull,
  onRead,
}: {
  agent: OrcaAgent;
  minimized: boolean;
  maximized: boolean;
  onHeaderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  onOpenFull: () => void;
  onRead?: () => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const { orcaShowToolCalls } = useAppSettings();
  const [conversation, setConversation] = useState<OrcaAgentConversation | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [editingQueuedId, setEditingQueuedId] = useState<string | null>(null);
  const [editingQueuedText, setEditingQueuedText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<SkillComposerHandle | null>(null);
  const nearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;
  const activeAgentIdRef = useRef(agent.id);
  activeAgentIdRef.current = agent.id;
  const conversationRequestSeqRef = useRef(0);
  const lastAppliedConversationSeqRef = useRef(0);
  const skillAutocomplete = useSkillSlashAutocomplete({
    value: draft,
    setValue: setDraft,
    inputRef: composerRef,
  });

  const loadConversation = useCallback(
    async (silent = false) => {
      if (activeAgentIdRef.current !== agent.id) return;
      const requestSeq = ++conversationRequestSeqRef.current;
      const isStale = () =>
        activeAgentIdRef.current !== agent.id ||
        requestSeq < lastAppliedConversationSeqRef.current;
      if (!silent) setLoading(true);
      try {
        const result = await api.agents.messages(
          agent.id,
          100,
          agent.environment,
        );
        if (isStale()) return;
        lastAppliedConversationSeqRef.current = requestSeq;
        setConversation(result.conversation);
        setError(result.error ?? null);
      } catch (err) {
        if (isStale()) return;
        setError(
          err instanceof Error
            ? err.message
            : t(
                'Could not load the conversation',
                'No se pudo cargar la conversación',
              ),
        );
      } finally {
        if (
          !silent &&
          activeAgentIdRef.current === agent.id &&
          requestSeq === conversationRequestSeqRef.current
        ) {
          setLoading(false);
        }
      }
    },
    [agent.id, agent.environment, t],
  );

  useEffect(() => {
    setConversation(null);
    setError(null);
    setDraft('');
    setEditingQueuedId(null);
    setEditingQueuedText('');
    nearBottomRef.current = true;
    lastScrollTopRef.current = 0;
    setShowScrollBottom(false);
    void loadConversation(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadConversation(true);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [loadConversation]);

  const entryCount = conversation?.entries.length ?? 0;

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || minimized) return;
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    } else if (lastScrollTopRef.current > 0) {
      el.scrollTop = lastScrollTopRef.current;
    }
  }, [entryCount, minimized, loading]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const stick = () => {
      if (minimizedRef.current || !nearBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
    };
    const observer = new ResizeObserver(stick);
    observer.observe(el);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!minimized) onReadRef.current?.();
  }, [minimized, entryCount]);

  const groupedEntries = useMemo(
    () =>
      groupConversationEntries(
        conversation?.entries ?? [],
        orcaShowToolCalls,
      ),
    [conversation?.entries, orcaShowToolCalls],
  );

  const pendingPrompt = useMemo(() => {
    const entries = conversation?.entries ?? [];
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (!entry || (entry.kind !== 'question' && entry.kind !== 'approval')) {
        continue;
      }
      const resolution =
        entry.question?.resolution ?? entry.approval?.resolution;
      if (!resolution || resolution.state === 'pending') return entry;
    }
    return null;
  }, [conversation?.entries]);

  const isAgentWorking =
    conversation?.runtime?.working ?? (agent.state === 'working');
  const diffStats = conversation?.diffStats ?? null;
  const runningCommands = conversation?.runningCommands ?? [];
  const queuedMessages = conversation?.runtime?.queuedMessages ?? [];
  const queuePaused = conversation?.runtime?.queuePaused === true;

  useEffect(() => {
    if (!editingQueuedId) return;
    if (queuedMessages.some((message) => message.messageId === editingQueuedId)) {
      return;
    }
    setEditingQueuedId(null);
    setEditingQueuedText('');
  }, [queuedMessages, editingQueuedId]);
  const meta = providerMeta(agent.agent);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el || minimizedRef.current || el.clientHeight === 0) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 80;
    nearBottomRef.current = near;
    lastScrollTopRef.current = el.scrollTop;
    setShowScrollBottom(!near);
  };

  const scrollToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    nearBottomRef.current = true;
    setShowScrollBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(
        () => setCopiedKey((current) => (current === key ? null : current)),
        1500,
      );
    } catch {
      // ignore clipboard restrictions
    }
  };

  const sendMessage = async () => {
    const text = cleanComposerText(draft);
    const skills = extractSkillReferences(draft, skillAutocomplete.skills);
    if (!text || agent.kind !== 'chat' || sending) return;
    setSending(true);
    try {
      const result = await api.agents.send(
        agent.id,
        text,
        agent.environment,
        skills.length > 0 ? skills : undefined,
      );
      if (!result.sent) {
        throw new Error(
          result.error ||
            t('Could not send the message', 'No se pudo enviar el mensaje'),
        );
      }
      setDraft('');
      nearBottomRef.current = true;
      window.setTimeout(() => void loadConversation(true), 500);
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

  const stopAgent = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      const result = await api.agents.stop(agent.id, agent.environment);
      if (!result.stopped) {
        if (result.error) throw new Error(result.error);
        ui.toast(
          t('The agent is not working.', 'El agente no está trabajando.'),
        );
        return;
      }
      if (activeAgentIdRef.current === agent.id) {
        setConversation((current) =>
          current?.runtime
            ? {
                ...current,
                runtime: { ...current.runtime, working: false },
              }
            : current,
        );
      }
      await loadConversation(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not stop the agent', 'No se pudo detener el agente'),
        'danger',
      );
    } finally {
      setStopping(false);
    }
  };

  const sendQueuedNow = async (messageId: string) => {
    if (queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.sendQueued(
        agent.id,
        messageId,
        agent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not send the queued message',
              'No se pudo enviar el mensaje encolado',
            ),
        );
      }
      ui.toast(t('Queued message sent', 'Mensaje encolado enviado'), 'ok');
      await loadConversation(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not send the queued message',
              'No se pudo enviar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const startQueuedEdit = (message: OrcaQueuedMessage) => {
    if (queueBusyId) return;
    setEditingQueuedId(message.messageId);
    setEditingQueuedText(message.text);
  };

  const cancelQueuedEdit = () => {
    if (queueBusyId) return;
    setEditingQueuedId(null);
    setEditingQueuedText('');
  };

  const saveQueuedEdit = async (messageId: string) => {
    const text = editingQueuedText.trim();
    if (!text || queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.updateQueued(
        agent.id,
        messageId,
        text,
        agent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not edit the queued message',
              'No se pudo editar el mensaje encolado',
            ),
        );
      }
      setEditingQueuedId(null);
      setEditingQueuedText('');
      await loadConversation(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not edit the queued message',
              'No se pudo editar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const removeQueued = async (messageId: string) => {
    if (queueBusyId) return;
    setQueueBusyId(messageId);
    try {
      const result = await api.agents.deleteQueued(
        agent.id,
        messageId,
        agent.environment,
      );
      if (!result.ok) {
        throw new Error(
          result.error ||
            t(
              'Could not remove the queued message',
              'No se pudo quitar el mensaje encolado',
            ),
        );
      }
      await loadConversation(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t(
              'Could not remove the queued message',
              'No se pudo quitar el mensaje encolado',
            ),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const resumeQueue = async () => {
    if (queueBusyId) return;
    setQueueBusyId('resume');
    try {
      const result = await api.agents.resumeQueue(agent.id, agent.environment);
      if (!result.ok) {
        throw new Error(
          result.error ||
            t('Could not resume the queue', 'No se pudo reanudar la cola'),
        );
      }
      await loadConversation(true);
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not resume the queue', 'No se pudo reanudar la cola'),
        'danger',
      );
    } finally {
      setQueueBusyId(null);
    }
  };

  const handlePromptResponded = useCallback(() => {
    void loadConversation(true);
  }, [loadConversation]);

  return (
    <>
      <header className="floating-chat-head" onPointerDown={onHeaderPointerDown}>
        <span className="floating-chat-head-badge" aria-hidden="true">
          <ProviderBadge agent={agent.agent} size="sm" />
        </span>
        <div className="floating-chat-head-main">
          <span className="floating-chat-head-title">{agentTitle(agent)}</span>
          {(agent.repo || agent.workspace) && (
            <span className="floating-chat-head-sub">
              {[agent.repo, agent.workspace].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        {isAgentWorking && (
          <span className="agents-live-pill">
            <span className="agents-live-pill-dot" />
            {pendingPrompt
              ? t('Waiting', 'Esperando')
              : t('Running', 'En curso')}
          </span>
        )}
        <div className="floating-chat-controls">
          <button
            type="button"
            className="floating-chat-ctrl"
            onClick={onOpenFull}
            title={t('Open in Agents page', 'Abrir en la página de Agentes')}
            aria-label={t('Open in Agents page', 'Abrir en la página de Agentes')}
          >
            <Icon name="external" width={13} height={13} />
          </button>
          <button
            type="button"
            className="floating-chat-ctrl"
            onClick={onMinimize}
            title={t('Minimize', 'Minimizar')}
            aria-label={t('Minimize', 'Minimizar')}
          >
            <Icon name="minus" width={13} height={13} />
          </button>
          <button
            type="button"
            className="floating-chat-ctrl"
            onClick={onToggleMaximize}
            title={
              maximized
                ? t('Restore window', 'Restaurar ventana')
                : t('Maximize', 'Maximizar')
            }
            aria-label={
              maximized
                ? t('Restore window', 'Restaurar ventana')
                : t('Maximize', 'Maximizar')
            }
          >
            <Icon
              name={maximized ? 'minimize' : 'maximize'}
              width={13}
              height={13}
            />
          </button>
          <button
            type="button"
            className="floating-chat-ctrl is-close"
            onClick={onClose}
            title={t('Close window', 'Cerrar ventana')}
            aria-label={t('Close window', 'Cerrar ventana')}
          >
            <Icon name="x" width={13} height={13} />
          </button>
        </div>
      </header>

      <div className="floating-agent-chat">
        <div className="orca-chat-scroll-wrap">
          <div
            className="orca-chat-stream"
            ref={listRef}
            onScroll={handleScroll}
          >
            <div className="orca-chat-column" ref={contentRef}>
              {loading && !conversation ? (
                <div className="orca-chat-skeleton">
                  <Skeleton lines={3} />
                  <Skeleton lines={5} />
                  <Skeleton lines={2} />
                </div>
              ) : error ? (
                <div className="alert">{error}</div>
              ) : groupedEntries.length > 0 ? (
                <>
                  {conversation?.limited && (
                    <div className="orca-chat-limited-pill">
                      <Icon name="clock" width={11} height={11} />
                      <span>
                        {t(
                          'Showing partial history',
                          'Mostrando historial parcial',
                        )}
                      </span>
                    </div>
                  )}
                  {groupedEntries.map((item, index) => {
                    if (item.kind === 'tool-group') {
                      return (
                        <ToolCallGroup
                          key={item.key}
                          items={item.items}
                          defaultExpanded={false}
                        />
                      );
                    }
                    if (item.kind === 'interrupted') {
                      return (
                        <div className="orca-msg-interrupted-row" key={item.key}>
                          <span className="orca-msg-interrupted-pill">
                            <Icon name="stop" width={9} height={9} />
                            {t('Response interrupted', 'Respuesta interrumpida')}
                          </span>
                        </div>
                      );
                    }
                    if (item.kind === 'prompt') {
                      return (
                        <AgentPromptCard
                          key={item.key}
                          entry={item.entry}
                          agentId={agent.id}
                          environment={agent.environment}
                          onResponded={handlePromptResponded}
                        />
                      );
                    }
                    if (item.kind === 'other') {
                      return (
                        <div className="orca-msg-system" key={item.key}>
                          {item.entry.text}
                        </div>
                      );
                    }
                    const isUser = item.entry.role === 'user';
                    const isCopied = copiedKey === item.key;
                    if (isUser) {
                      const isCancelledPrompt = Boolean(
                        item.cancelledWithoutReply,
                      );
                      return (
                        <div
                          className={`orca-msg-user-turn${
                            isCancelledPrompt ? ' is-interrupted' : ''
                          }`}
                          key={item.key}
                        >
                          <div className="orca-msg-user-card">
                            <p>{item.entry.text}</p>
                            <button
                              type="button"
                              className={`orca-msg-copy-btn orca-msg-user-copy${
                                isCopied ? ' is-copied' : ''
                              }`}
                              onClick={() => {
                                void copyText(item.key, item.entry.text);
                              }}
                            >
                              <Icon
                                name={isCopied ? 'check' : 'copy'}
                                width={11}
                                height={11}
                              />
                              {isCopied
                                ? t('Copied', 'Copiado')
                                : t('Copy', 'Copiar')}
                            </button>
                          </div>
                          {isCancelledPrompt && (
                            <div className="orca-msg-user-status">
                              <span className="orca-msg-interrupted-pill">
                                <Icon name="stop" width={8} height={8} />
                                {t('Interrupted', 'Interrumpido')}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    }
                    const prev = index > 0 ? groupedEntries[index - 1] : null;
                    const isTurnStart =
                      !prev ||
                      prev.kind === 'interrupted' ||
                      (prev.kind === 'message' &&
                        prev.entry.role === 'user');
                    return (
                      <article
                        className={`orca-msg-assistant${
                          isTurnStart ? ' is-turn-start' : ' is-continuation'
                        }`}
                        key={item.key}
                      >
                        <div className="orca-msg-assistant-head">
                          {isTurnStart ? (
                            <div className="orca-msg-assistant-author">
                              <ProviderBadge
                                agent={agent.agent}
                                size="xs"
                              />
                              <span className="orca-msg-author-name">
                                {meta.label}
                              </span>
                            </div>
                          ) : (
                            <span />
                          )}
                          <button
                            type="button"
                            className={`orca-msg-copy-btn${
                              isCopied ? ' is-copied' : ''
                            }`}
                            onClick={() => {
                              void copyText(item.key, item.entry.text);
                            }}
                          >
                            <Icon
                              name={isCopied ? 'check' : 'copy'}
                              width={11}
                              height={11}
                            />
                            {isCopied
                              ? t('Copied', 'Copiado')
                              : t('Copy', 'Copiar')}
                          </button>
                        </div>
                        <div className="orca-msg-assistant-body">
                          <AgentMessageContent
                            content={item.entry.text}
                            images={item.entry.images}
                            agentId={agent.id}
                            environment={agent.environment}
                          />
                        </div>
                      </article>
                    );
                  })}
                  {(isAgentWorking || runningCommands.length > 0) && (
                    <div className="orca-working-row">
                      {isAgentWorking && (
                        <div
                          className={`orca-working-indicator${
                            pendingPrompt ? ' is-waiting' : ''
                          }`}
                        >
                          <ProviderBadge agent={agent.agent} size="xs" />
                          <span className="orca-working-text">
                            {pendingPrompt
                              ? t(
                                  'Waiting for your answer',
                                  'Esperando tu respuesta',
                                )
                              : t(
                                  '{name} is working',
                                  '{name} está trabajando',
                                  { name: meta.label },
                                )}
                          </span>
                          {!pendingPrompt && (
                            <span className="orca-typing-dots" aria-hidden="true">
                              <span />
                              <span />
                              <span />
                            </span>
                          )}
                        </div>
                      )}
                      {isAgentWorking &&
                        diffStats &&
                        diffStats.files.length > 0 && (
                          <LiveDiffSummary stats={diffStats} />
                        )}
                      <RunningCommands commands={runningCommands} />
                    </div>
                  )}
                </>
              ) : (
                <div className="orca-chat-empty">
                  <div className="orca-chat-empty-avatar">
                    <ProviderBadge agent={agent.agent} size="lg" />
                  </div>
                  <strong>
                    {t('Ready to collaborate', 'Listo para trabajar')}
                  </strong>
                  <p>
                    {t(
                      'Send a message below to start working with {name}.',
                      'Mandá un mensaje abajo para empezar a trabajar con {name}.',
                      { name: meta.label },
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
          {showScrollBottom && (
            <button
              type="button"
              className="orca-scroll-bottom-btn"
              onClick={scrollToBottom}
            >
              <Icon name="chevron-down" width={13} height={13} />
              {t('Jump to latest', 'Ir al final')}
            </button>
          )}
        </div>

        <div className="orca-composer-dock">
          {(queuedMessages.length > 0 || queuePaused) && (
            <div className="orca-queue">
              <div className="orca-queue-head">
                <div className="orca-queue-title">
                  <Icon name="clock" width={12} height={12} />
                  <span>{t('Queued messages', 'Mensajes en cola')}</span>
                  <span className="orca-queue-count">
                    {queuedMessages.length}
                  </span>
                  {queuePaused && (
                    <span className="orca-queue-paused-pill">
                      {t('Paused', 'Pausada')}
                    </span>
                  )}
                </div>
                {queuePaused && (
                  <button
                    type="button"
                    className="orca-queue-resume"
                    onClick={() => void resumeQueue()}
                    disabled={queueBusyId !== null}
                  >
                    <Icon name="play" width={10} height={10} />
                    {t('Resume queue', 'Reanudar cola')}
                  </button>
                )}
              </div>
              <div className="orca-queue-list">
                {queuedMessages.map((message, idx) => {
                  if (editingQueuedId === message.messageId) {
                    return (
                      <div
                        className="orca-queue-item is-editing"
                        key={message.messageId}
                      >
                        <span className="orca-queue-index">{idx + 1}</span>
                        <textarea
                          className="orca-queue-edit-input"
                          value={editingQueuedText}
                          onChange={(event) =>
                            setEditingQueuedText(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey) {
                              event.preventDefault();
                              void saveQueuedEdit(message.messageId);
                            } else if (event.key === 'Escape') {
                              cancelQueuedEdit();
                            }
                          }}
                          rows={2}
                          autoFocus
                          disabled={queueBusyId !== null}
                          aria-label={t(
                            'Edit queued message',
                            'Editar mensaje encolado',
                          )}
                        />
                        <div className="orca-queue-actions">
                          <button
                            type="button"
                            className="orca-queue-action"
                            onClick={() => void saveQueuedEdit(message.messageId)}
                            disabled={
                              queueBusyId !== null ||
                              !editingQueuedText.trim()
                            }
                            title={t('Save changes', 'Guardar cambios')}
                          >
                            <Icon name="check" width={10} height={10} />
                            {t('Save', 'Guardar')}
                          </button>
                          <button
                            type="button"
                            className="orca-queue-action"
                            onClick={cancelQueuedEdit}
                            disabled={queueBusyId !== null}
                            title={t('Cancel', 'Cancelar')}
                          >
                            {t('Cancel', 'Cancelar')}
                          </button>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="orca-queue-item" key={message.messageId}>
                      <span className="orca-queue-index">{idx + 1}</span>
                      <span className="orca-queue-text">
                        {message.text ||
                          (message.kind === 'command'
                            ? t('Command', 'Comando')
                            : t('Queued message', 'Mensaje encolado'))}
                      </span>
                      <div className="orca-queue-actions">
                        <button
                          type="button"
                          className="orca-queue-edit"
                          onClick={() => startQueuedEdit(message)}
                          disabled={queueBusyId !== null}
                          title={t(
                            'Edit queued message',
                            'Editar mensaje encolado',
                          )}
                          aria-label={t(
                            'Edit queued message',
                            'Editar mensaje encolado',
                          )}
                        >
                          <Icon name="edit" width={11} height={11} />
                        </button>
                        <button
                          type="button"
                          className="orca-queue-action"
                          onClick={() => void sendQueuedNow(message.messageId)}
                          disabled={queueBusyId !== null}
                          title={t('Send now', 'Enviar ahora')}
                        >
                          <Icon name="send" width={11} height={11} />
                          {t('Send now', 'Enviar ahora')}
                        </button>
                        <button
                          type="button"
                          className="icon-btn orca-queue-remove"
                          onClick={() => void removeQueued(message.messageId)}
                          disabled={queueBusyId !== null}
                          title={t('Remove from queue', 'Quitar de la cola')}
                          aria-label={t(
                            'Remove from queue',
                            'Quitar de la cola',
                          )}
                        >
                          <Icon name="trash" width={12} height={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <form
            className="orca-composer-wrap"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage();
            }}
          >
            <div
              className={`orca-composer-box${
                isAgentWorking ? ' is-working' : ''
              }${agent.kind !== 'chat' ? ' is-disabled' : ''}`}
            >
              {skillAutocomplete.menu}
              <SkillComposer
                ref={composerRef}
                value={draft}
                skills={skillAutocomplete.skills}
                minHeight={46}
                maxHeight={180}
                placeholder={
                  agent.kind === 'chat'
                    ? isAgentWorking
                      ? t(
                          'Queue a follow-up message…',
                          'Encolá un mensaje de seguimiento…',
                        )
                      : t(
                          'Ask {name} anything…',
                          'Escribile a {name}…',
                          { name: meta.label },
                        )
                    : t(
                        'This terminal agent does not accept chat messages.',
                        'Este agente de terminal no acepta mensajes de chat.',
                      )
                }
                disabled={sending || agent.kind !== 'chat'}
                ariaExpanded={skillAutocomplete.open}
                onChange={(next, caret) => {
                  setDraft(next);
                  skillAutocomplete.handleChange(next, caret);
                }}
                onSelect={skillAutocomplete.handleSelect}
                onBlur={skillAutocomplete.close}
                onKeyDown={(event) => {
                  if (skillAutocomplete.handleKeyDown(event)) return;
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
              />
              <div className="orca-composer-foot">
                <span className="orca-composer-hint">
                  {isAgentWorking && (
                    <span className="orca-composer-live-hint">
                      <span
                        className={`orca-status-dot sm ${
                          pendingPrompt ? 'is-waiting' : 'is-working'
                        }`}
                        aria-hidden="true"
                      />
                      {pendingPrompt
                        ? t(
                            'Waiting for your answer · new messages are queued',
                            'Esperando tu respuesta · los mensajes se encolan',
                          )
                        : t(
                            'Working · new messages are queued',
                            'Trabajando · los mensajes se encolan',
                          )}
                    </span>
                  )}
                </span>
                <div className="orca-composer-actions">
                  {isAgentWorking && (
                    <button
                      className="btn orca-stop-btn"
                      type="button"
                      onClick={() => void stopAgent()}
                      disabled={stopping}
                    >
                      <Icon name="stop" width={11} height={11} />
                      {stopping
                        ? t('Stopping…', 'Deteniendo…')
                        : t('Stop', 'Detener')}
                    </button>
                  )}
                  <button
                    className="btn btn-primary orca-send-btn"
                    type="submit"
                    disabled={
                      sending ||
                      !cleanComposerText(draft) ||
                      agent.kind !== 'chat'
                    }
                  >
                    <Icon name="send" width={13} height={13} />
                    {sending
                      ? t('Sending…', 'Enviando…')
                      : isAgentWorking
                        ? t('Queue', 'Encolar')
                        : t('Send', 'Enviar')}
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
