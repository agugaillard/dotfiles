import { useEffect, useRef, useState } from 'react';
import { MOD_SYMBOL } from './App';
import { Icon } from './icons';
import { api } from './lib/api';
import { useI18n } from './lib/i18n';
import { MarkdownPreview } from './lib/markdown';
import { profileStorageKey } from './lib/profile';
import { useUI } from './ui';

type ChatRole = 'user' | 'assistant';

type ChatMessage = {
  id: number;
  role: ChatRole;
  text: string;
  error?: boolean;
};

type ChatConversation = {
  id: string;
  title: string;
  sessionId: string | null;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
};

const CONVERSATIONS_KEY = profileStorageKey('xj-opencode-chat-conversations');
const ACTIVE_CONVERSATION_KEY = profileStorageKey('xj-opencode-chat-active');
const LEGACY_SESSION_KEY = profileStorageKey('xj-opencode-chat-session');
const LEGACY_MESSAGES_KEY = profileStorageKey('xj-opencode-chat-messages');

const STARTER_PROMPTS: [string, string][] = [
  [
    'Summarize what I need to unblock today based on my repos and services.',
    'Resumí qué necesito destrabar hoy según mis repos y servicios.',
  ],
  [
    'Help me put together a diagnostic SQL query or curl command.',
    'Ayudame a armar una query SQL o comando curl de diagnóstico.',
  ],
  [
    'Explain common causes for a pod or healthcheck failure.',
    'Explicame causas comunes para un fallo de pod o healthcheck.',
  ],
];

function validMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return (
    typeof message.id === 'number' &&
    (message.role === 'user' || message.role === 'assistant') &&
    typeof message.text === 'string' &&
    message.text.length > 0
  );
}

function validConversation(value: unknown): value is ChatConversation {
  if (!value || typeof value !== 'object') return false;
  const conversation = value as Partial<ChatConversation>;
  return (
    typeof conversation.id === 'string' &&
    typeof conversation.title === 'string' &&
    (conversation.sessionId === null || typeof conversation.sessionId === 'string') &&
    Array.isArray(conversation.messages) &&
    typeof conversation.createdAt === 'number' &&
    typeof conversation.updatedAt === 'number'
  );
}

function readLegacySession(): string | null {
  try {
    return sessionStorage.getItem(LEGACY_SESSION_KEY);
  } catch {
    return null;
  }
}

function readLegacyMessages(): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(LEGACY_MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-100).flatMap((item, index) => {
      if (!item || typeof item !== 'object') return [];
      const value = item as Record<string, unknown>;
      if (value.role !== 'user' && value.role !== 'assistant') return [];
      if (typeof value.text !== 'string' || !value.text) return [];
      return [
        {
          id: index + 1,
          role: value.role,
          text: value.text,
          error: value.error === true,
        },
      ];
    });
  } catch {
    return [];
  }
}

function readConversations(): ChatConversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter(validConversation)
          .map((conversation) => ({
            ...conversation,
            messages: conversation.messages.filter(validMessage),
          }));
      }
    }

    const legacyMessages = readLegacyMessages();
    const legacySession = readLegacySession();
    if (legacyMessages.length === 0 && !legacySession) return [];

    const title =
      legacyMessages.find((message) => message.role === 'user')?.text.slice(0, 80) ??
      '';
    const now = Date.now();
    return [
      {
        id: `chat-legacy-${now}`,
        title,
        sessionId: legacySession,
        messages: legacyMessages,
        createdAt: now,
        updatedAt: now,
      },
    ];
  } catch {
    return [];
  }
}

function readActiveConversationId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_CONVERSATION_KEY);
  } catch {
    return null;
  }
}

function writeConversations(conversations: ChatConversation[]): void {
  try {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations));
  } catch {
    // ignore storage failures
  }
}

function writeActiveConversationId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_CONVERSATION_KEY, id);
    else localStorage.removeItem(ACTIVE_CONVERSATION_KEY);
  } catch {
    // ignore storage failures
  }
}

export default function OpenCodeChat({
  open: controlledOpen,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const ui = useUI();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };

  const [maximized, setMaximized] = useState(false);
  const [conversations, setConversations] = useState<ChatConversation[]>(() =>
    readConversations(),
  );
  const [activeId, setActiveId] = useState<string | null>(() =>
    readActiveConversationId(),
  );
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const nextId = useRef(Date.now());
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const active =
    conversations.find((conversation) => conversation.id === activeId) ??
    conversations[0] ??
    null;
  const messages = active?.messages ?? [];
  const sessionId = active?.sessionId ?? null;

  useEffect(() => {
    if (conversations.some((conversation) => conversation.id === activeId)) return;
    setActiveId(conversations[0]?.id ?? null);
  }, [activeId, conversations]);

  useEffect(() => {
    writeConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    writeActiveConversationId(activeId);
  }, [activeId]);

  useEffect(() => {
    if (!open) setMaximized(false);
  }, [open]);

  useEffect(() => {
    document.body.classList.toggle('opencode-chat-open', open && !maximized);
    document.body.classList.toggle('opencode-chat-maximized', open && maximized);
    return () => {
      document.body.classList.remove('opencode-chat-open');
      document.body.classList.remove('opencode-chat-maximized');
    };
  }, [open, maximized]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open, activeId]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, sending, open, activeId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (maximized) setMaximized(false);
      else setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  useEffect(() => {
    setDraft('');
  }, [activeId]);

  const createConversation = () => {
    const now = Date.now();
    const id = `chat-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const conversation: ChatConversation = {
      id,
      title: '',
      sessionId: null,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    setConversations((current) => [conversation, ...current]);
    setActiveId(id);
    setDraft('');
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const deleteConversation = async () => {
    if (!active) return;
    const title = active.title || t('New chat', 'Nuevo chat');
    const confirmed = await ui.confirm({
      title: t('Delete conversation', 'Eliminar conversación'),
      message: t('Delete "{title}"?', '¿Eliminar "{title}"?', { title }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return;
    const session = active.sessionId;
    setConversations((current) =>
      current.filter((conversation) => conversation.id !== active.id),
    );
    if (session) {
      void api.opencode.deleteSession(session).catch(() => {
        // deleting the local conversation is still useful
      });
    }
  };

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending || !active) return;
    const conversationId = active.id;
    const userMessage: ChatMessage = {
      id: nextId.current++,
      role: 'user',
      text,
    };
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              title: conversation.title || text.slice(0, 80),
              messages: [...conversation.messages, userMessage],
              updatedAt: Date.now(),
            }
          : conversation,
      ),
    );
    setDraft('');
    setSending(true);
    try {
      const result = await api.opencode.chat({
        message: text,
        sessionId: active.sessionId,
      });
      const answer =
        [result.text, result.error].filter(Boolean).join('\n\n') ||
        t('OpenCode did not return a response.', 'OpenCode no devolvió respuesta.');
      const assistantMessage: ChatMessage = {
        id: nextId.current++,
        role: 'assistant',
        text: answer,
        error: Boolean(result.error),
      };
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                sessionId: result.sessionId ?? conversation.sessionId,
                messages: [...conversation.messages, assistantMessage],
                updatedAt: Date.now(),
              }
            : conversation,
        ),
      );
    } catch (err) {
      const errorMessage: ChatMessage = {
        id: nextId.current++,
        role: 'assistant',
        text:
          err instanceof Error
            ? err.message
            : t('Could not reach OpenCode.', 'No se pudo contactar a OpenCode.'),
        error: true,
      };
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                messages: [...conversation.messages, errorMessage],
                updatedAt: Date.now(),
              }
            : conversation,
        ),
      );
    } finally {
      setSending(false);
    }
  };

  const copyMessage = async (message: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      window.setTimeout(
        () => setCopiedId((current) => (current === message.id ? null : current)),
        1500,
      );
    } catch {
      // ignore clipboard restrictions
    }
  };

  const titleFor = (conversation: ChatConversation) =>
    conversation.title ||
    `${t('New chat', 'Nuevo chat')} · ${new Date(
      conversation.createdAt,
    ).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

  return (
    <>
      {open ? (
        <>
          {maximized && (
            <div
              className="opencode-chat-backdrop"
              onClick={() => setMaximized(false)}
            />
          )}
          <aside
            className={`opencode-sidebar${maximized ? ' is-maximized' : ''}`}
            aria-label={t('Chat with OpenCode', 'Chat con OpenCode')}
          >
            <header className="opencode-chat-head">
              <div className="opencode-chat-title-wrap">
                <span className="opencode-chat-badge">
                  <Icon name="sparkles" width={13} height={13} />
                </span>
                <span className="opencode-chat-title">OpenCode</span>
                {sessionId && (
                  <span
                    className="opencode-session-pill"
                    title={t('Session {sessionId}', 'Sesión {sessionId}', { sessionId })}
                  >
                    {t('active', 'activa')}
                  </span>
                )}
              </div>
              <div className="opencode-chat-actions">
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setMaximized((value) => !value)}
                  title={
                    maximized
                      ? t('Restore panel', 'Restaurar panel')
                      : t('Open large', 'Abrir en grande')
                  }
                  aria-label={
                    maximized
                      ? t('Restore panel', 'Restaurar panel')
                      : t('Open large', 'Abrir en grande')
                  }
                >
                  <Icon
                    name={maximized ? 'minimize' : 'maximize'}
                    width={14}
                    height={14}
                  />
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setOpen(false)}
                  title={t('Close ({shortcut} / Esc)', 'Cerrar ({shortcut} / Esc)', {
                    shortcut: `${MOD_SYMBOL}I`,
                  })}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            <div className="opencode-conversations">
              <select
                className="opencode-conversation-select"
                value={active?.id ?? ''}
                aria-label={t('Conversations', 'Conversaciones')}
                onChange={(event) => setActiveId(event.target.value)}
              >
                {conversations.length === 0 && (
                  <option value="">{t('No conversations', 'Sin conversaciones')}</option>
                )}
                {conversations.map((conversation) => (
                  <option key={conversation.id} value={conversation.id}>
                    {titleFor(conversation)}
                  </option>
                ))}
              </select>
              <button
                className="icon-btn opencode-conversation-btn"
                type="button"
                onClick={createConversation}
                title={t('New conversation', 'Nueva conversación')}
                aria-label={t('New conversation', 'Nueva conversación')}
              >
                <Icon name="plus" width={13} height={13} />
              </button>
              <button
                className="icon-btn opencode-conversation-btn"
                type="button"
                onClick={() => void deleteConversation()}
                disabled={!active}
                title={t('Delete conversation', 'Eliminar conversación')}
                aria-label={t('Delete conversation', 'Eliminar conversación')}
              >
                <Icon name="x" width={13} height={13} />
              </button>
            </div>

            <div className="opencode-chat-messages" ref={listRef}>
              {!active ? (
                <div className="opencode-chat-empty">
                  <span className="opencode-empty-icon">
                    <Icon name="sparkles" width={20} height={20} />
                  </span>
                  <strong>{t('No conversations yet', 'Aún no hay conversaciones')}</strong>
                  <p>
                    {t(
                      'Create a conversation to start chatting with OpenCode.',
                      'Creá una conversación para empezar a chatear con OpenCode.',
                    )}
                  </p>
                  <button className="btn btn-primary" type="button" onClick={createConversation}>
                    {t('New conversation', 'Nueva conversación')}
                  </button>
                </div>
              ) : messages.length === 0 ? (
                <div className="opencode-chat-empty">
                  <span className="opencode-empty-icon">
                    <Icon name="sparkles" width={20} height={20} />
                  </span>
                  <strong>{t('OpenCode Assistant', 'Asistente OpenCode')}</strong>
                  <p>
                    {t(
                      'Ask about your code, PRs, queries, or infrastructure without leaving the dashboard.',
                      'Consultá sobre tu código, PRs, queries o infraestructura sin salir del dashboard.',
                    )}
                  </p>
                  <div className="opencode-starters">
                    {STARTER_PROMPTS.map(([promptEn, promptEs]) => (
                      <button
                        key={promptEs}
                        type="button"
                        className="opencode-starter-chip"
                        onClick={() => void sendText(t(promptEn, promptEs))}
                      >
                        {t(promptEn, promptEs)}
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
                          className="opencode-copy-btn"
                          onClick={() => void copyMessage(message)}
                          title={t('Copy response', 'Copiar respuesta')}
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
              {sending && (
                <div
                  className="opencode-typing"
                  aria-label={t('OpenCode is responding', 'OpenCode respondiendo')}
                >
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>

            {active && (
              <form
                className="opencode-chat-input"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendText(draft);
                }}
              >
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={draft}
                  placeholder={t(
                    'Ask OpenCode… (Enter sends · Shift+Enter adds a line break)',
                    'Preguntale a OpenCode… (Enter envía · Shift+Enter salta línea)',
                  )}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendText(draft);
                    }
                  }}
                />
                <button
                  className="btn btn-primary opencode-send-btn"
                  type="submit"
                  disabled={sending || !draft.trim()}
                >
                  {t('Send', 'Enviar')}
                </button>
              </form>
            )}
          </aside>
        </>
      ) : (
        <button
          className={`opencode-fab${
            conversations.some((conversation) => conversation.sessionId || conversation.messages.length > 0)
              ? ' has-session'
              : ''
          }`}
          type="button"
          onClick={() => setOpen(true)}
          title={t('Open OpenCode AI ({shortcut})', 'Abrir OpenCode AI ({shortcut})', {
            shortcut: `${MOD_SYMBOL}I`,
          })}
          aria-label={t('Open chat with OpenCode', 'Abrir chat con OpenCode')}
        >
          <Icon name="sparkles" width={15} height={15} />
          <span>OpenCode</span>
          <kbd className="opencode-fab-kbd">{MOD_SYMBOL}I</kbd>
        </button>
      )}
    </>
  );
}
