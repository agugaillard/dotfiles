import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from './icons';
import { useI18n } from './lib/i18n';
import { MarkdownPreview } from './lib/markdown';
import type { useSideChats } from './lib/sideChats';
import { useSideChatContext, viewContextLabel } from './lib/viewContext';

type SideChatsController = ReturnType<typeof useSideChats>;

const STARTER_PROMPTS: [string, string][] = [
  [
    'Summarize the current work and the next steps.',
    'Resumí el trabajo actual y los próximos pasos.',
  ],
  [
    'What should I verify before merging this change?',
    '¿Qué debería verificar antes de mergear este cambio?',
  ],
  [
    'Draft a short status update.',
    'Redactá un update corto de estado.',
  ],
];

export default function SideChatsPanel({
  sideChats,
  conversationId,
  onBack,
  onSelectConversation,
  onNewChat,
  onDeleted,
  floating = false,
  maximized = false,
  minimized = false,
  onMinimize,
  onToggleMaximize,
  onClose,
  onHeaderPointerDown,
}: {
  sideChats: SideChatsController;
  conversationId?: string | null;
  onBack?: () => void;
  onSelectConversation?: (id: string) => void;
  onNewChat?: () => void;
  onDeleted?: () => void;
  floating?: boolean;
  maximized?: boolean;
  minimized?: boolean;
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  onHeaderPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
  const { t } = useI18n();
  const { context, enabled: contextEnabled, setEnabled } =
    useSideChatContext();
  const {
    conversations,
    setActiveId,
    markRead,
    sending,
    sendingConversationId,
    copiedId,
    createConversation,
    deleteConversationById,
    discardEmpty,
    sendText,
    copyMessage,
    titleFor,
  } = sideChats;
  const active = conversationId
    ? (conversations.find((conversation) => conversation.id === conversationId) ??
      null)
    : sideChats.active;
  const messages = active?.messages ?? [];
  const isSending = sending && sendingConversationId === active?.id;
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    setDraft('');
  }, [active?.id]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || minimized) return;
    list.scrollTop = list.scrollHeight;
    nearBottomRef.current = true;
    if (typeof ResizeObserver === 'undefined') return;
    const stick = () => {
      if (minimizedRef.current || !nearBottomRef.current) return;
      list.scrollTop = list.scrollHeight;
    };
    const observer = new ResizeObserver(stick);
    observer.observe(list);
    for (const child of Array.from(list.children)) {
      observer.observe(child);
    }
    return () => observer.disconnect();
  }, [messages.length, isSending, active?.id, minimized]);

  const handleScroll = () => {
    const list = listRef.current;
    if (!list || minimizedRef.current || list.clientHeight === 0) return;
    const distance = list.scrollHeight - list.scrollTop - list.clientHeight;
    nearBottomRef.current = distance < 80;
  };

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [active?.id]);

  // Auto-grow composer textarea smoothly up to 132px.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(132, Math.max(40, el.scrollHeight))}px`;
  }, [draft, active?.id]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        switcherRef.current &&
        !switcherRef.current.contains(event.target as Node)
      ) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen]);

  const remove = async () => {
    setSwitcherOpen(false);
    if (!active) return;
    if (await deleteConversationById(active.id)) {
      if (onDeleted) onDeleted();
      else onBack?.();
    }
  };

  const handleNewChat = () => {
    setSwitcherOpen(false);
    if (active && active.messages.length === 0 && !active.sessionId) {
      inputRef.current?.focus();
      return;
    }
    if (onNewChat) {
      onNewChat();
      return;
    }
    createConversation();
  };

  const switchConversation = (id: string) => {
    setSwitcherOpen(false);
    if (!onSelectConversation && active && active.id !== id) {
      discardEmpty(active.id);
    }
    markRead(id);
    if (onSelectConversation) onSelectConversation(id);
    else setActiveId(id);
  };

  const submitDraft = () => {
    const text = draft.trim();
    if (!text || sending || !active) return;
    setDraft('');
    void sendText(text, active.id);
  };

  const hasMultiple = conversations.length > 1;
  const contextLabel = viewContextLabel(context);

  return (
    <div className={`side-chats-panel${floating ? ' is-floating' : ''}`}>
      <header
        className={`side-chat-head${floating ? ' is-floating' : ''}`}
        onPointerDown={floating ? onHeaderPointerDown : undefined}
      >
        {onBack && !floating && (
          <button
            type="button"
            className="side-chat-icon-btn side-chat-back"
            onClick={onBack}
            title={t('Back to the panel', 'Volver al panel')}
            aria-label={t('Back to the panel', 'Volver al panel')}
          >
            <Icon name="chevron-left" width={14} height={14} />
          </button>
        )}

        <div className="side-chat-head-center" ref={switcherRef}>
          {hasMultiple ? (
            <button
              type="button"
              className={`side-chat-switcher-btn${
                switcherOpen ? ' is-open' : ''
              }`}
              onClick={() => setSwitcherOpen((open) => !open)}
              aria-expanded={switcherOpen}
              title={t('Switch side chat', 'Cambiar de side chat')}
            >
              <span className="side-chat-head-badge" aria-hidden="true">
                <Icon name="sparkles" width={12} height={12} />
              </span>
              <span className="side-chat-head-title">
                {active ? titleFor(active) : t('Side chats', 'Side chats')}
              </span>
              <Icon
                name="chevron-down"
                width={12}
                height={12}
                className="side-chat-switcher-chevron"
              />
            </button>
          ) : (
            <div className="side-chat-head-static">
              <span className="side-chat-head-badge" aria-hidden="true">
                <Icon name="sparkles" width={12} height={12} />
              </span>
              <span className="side-chat-head-title">
                {active ? titleFor(active) : t('Side chats', 'Side chats')}
              </span>
            </div>
          )}

          {switcherOpen && hasMultiple && (
            <div className="side-chat-switcher-popover" role="menu">
              <div className="side-chat-switcher-head">
                <span>{t('Side chats', 'Side chats')}</span>
                <span className="side-chat-switcher-count">
                  {conversations.length}
                </span>
              </div>
              <div className="side-chat-switcher-list">
                {conversations.map((conversation) => {
                  const isCurrent = conversation.id === active?.id;
                  return (
                    <button
                      key={conversation.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className={`side-chat-switcher-item${
                        isCurrent ? ' is-active' : ''
                      }`}
                      onClick={() => switchConversation(conversation.id)}
                    >
                      <span className="side-chat-switcher-item-title">
                        {titleFor(conversation)}
                      </span>
                      <span className="side-chat-switcher-item-meta">
                        {conversation.unread && (
                          <span className="agents-unread-dot" />
                        )}
                        {conversation.messages.length > 0 && (
                          <span>{conversation.messages.length}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="side-chat-head-actions">
          <button
            type="button"
            className="side-chat-icon-btn"
            onClick={handleNewChat}
            title={t('New side chat', 'Nuevo side chat')}
            aria-label={t('New side chat', 'Nuevo side chat')}
          >
            <Icon name="plus" width={13} height={13} />
          </button>
          {active && (
            <button
              type="button"
              className="side-chat-icon-btn side-chat-delete"
              onClick={() => void remove()}
              title={t('Delete side chat', 'Eliminar side chat')}
              aria-label={t('Delete side chat', 'Eliminar side chat')}
            >
              <Icon name="trash" width={13} height={13} />
            </button>
          )}
          {floating && (
            <>
              <span className="floating-chat-head-sep" aria-hidden="true" />
              <button
                type="button"
                className="side-chat-icon-btn"
                onClick={onMinimize}
                title={t('Minimize', 'Minimizar')}
                aria-label={t('Minimize', 'Minimizar')}
              >
                <Icon name="minus" width={13} height={13} />
              </button>
              <button
                type="button"
                className="side-chat-icon-btn"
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
                className="side-chat-icon-btn side-chat-close"
                onClick={onClose}
                title={t('Close window', 'Cerrar ventana')}
                aria-label={t('Close window', 'Cerrar ventana')}
              >
                <Icon name="x" width={13} height={13} />
              </button>
            </>
          )}
        </div>
      </header>

      <div className="opencode-chat-messages" ref={listRef} onScroll={handleScroll}>
        {!active ? (
          <div className="opencode-chat-empty">
            <span className="opencode-empty-icon">
              <Icon name="sparkles" width={20} height={20} />
            </span>
            <strong>
              {t('No side chat selected', 'No hay side chat seleccionado')}
            </strong>
            <p>
              {t(
                'Create a side chat to ask something without leaving this panel.',
                'Creá un side chat para preguntar algo sin salir de este panel.',
              )}
            </p>
          </div>
        ) : messages.length === 0 ? (
          <div className="opencode-chat-empty">
            <span className="opencode-empty-icon">
              <Icon name="sparkles" width={20} height={20} />
            </span>
            <strong>{t('Side chat', 'Side chat')}</strong>
            <p>
              {t(
                'Ask a quick question without leaving what you are working on.',
                'Hacé una pregunta rápida sin salir de lo que estás trabajando.',
              )}
            </p>
            <div className="opencode-starters">
              {STARTER_PROMPTS.map(([promptEn, promptEs]) => (
                <button
                  key={promptEs}
                  type="button"
                  className="opencode-starter-chip"
                  onClick={() => {
                    if (active) {
                      void sendText(t(promptEn, promptEs), active.id);
                    }
                  }}
                >
                  <span className="opencode-starter-text">
                    {t(promptEn, promptEs)}
                  </span>
                  <Icon
                    name="chevron-right"
                    width={13}
                    height={13}
                    className="opencode-starter-arrow"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={`opencode-msg is-${message.role}${
                message.error ? ' is-error' : ''
              }`}
            >
              {message.role === 'assistant' && !message.error ? (
                <>
                  <MarkdownPreview content={message.text} />
                  <button
                    type="button"
                    className={`opencode-copy-btn${
                      copiedId === message.id ? ' is-copied' : ''
                    }`}
                    onClick={() => void copyMessage(message)}
                    title={
                      copiedId === message.id
                        ? t('Copied', 'Copiado')
                        : t('Copy response', 'Copiar respuesta')
                    }
                    aria-label={t('Copy response', 'Copiar respuesta')}
                  >
                    <Icon
                      name={copiedId === message.id ? 'check' : 'copy'}
                      width={12}
                      height={12}
                    />
                  </button>
                </>
              ) : (
                <p>{message.text}</p>
              )}
            </div>
          ))
        )}
        {isSending && (
          <div
            className="opencode-typing"
            aria-label={t(
              'The side chat is responding',
              'El side chat está respondiendo',
            )}
          >
            <span className="opencode-typing-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="opencode-typing-label">
              {t('Thinking…', 'Pensando…')}
            </span>
          </div>
        )}
      </div>

      {active && (
        <div className="side-chat-composer-dock">
          <form
            className="side-chat-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submitDraft();
            }}
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              placeholder={t(
                'Ask a side question…',
                'Hacé una pregunta aparte…',
              )}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  submitDraft();
                }
              }}
            />
            <div className="side-chat-composer-bar">
              <button
                type="button"
                className={`side-chat-context-toggle${
                  contextEnabled ? ' is-on' : ''
                }`}
                onClick={() => setEnabled(!contextEnabled)}
                title={
                  contextEnabled
                    ? t(
                        'The current view is shared with each message. Click to stop sharing it.',
                        'La vista actual se comparte con cada mensaje. Hacé clic para dejar de compartirla.',
                      )
                    : t(
                        'Share the current view with each message.',
                        'Compartir la vista actual con cada mensaje.',
                      )
                }
                aria-pressed={contextEnabled}
              >
                <span className="side-chat-context-switch" aria-hidden />
                <span className="side-chat-context-label">
                  {t('Context', 'Contexto')}
                </span>
                <span className="side-chat-context-value">
                  {contextEnabled ? contextLabel : t('Off', 'Off')}
                </span>
              </button>

              <div className="side-chat-composer-right">
                {draft.trim().length > 0 && !sending && (
                  <span className="side-chat-enter-hint" aria-hidden="true">
                    ↵
                  </span>
                )}
                <button
                  className="side-chat-send-btn"
                  type="submit"
                  disabled={sending || !draft.trim()}
                  title={t('Send message (Enter)', 'Enviar mensaje (Enter)')}
                  aria-label={t('Send', 'Enviar')}
                >
                  <Icon name="send" width={14} height={14} />
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
