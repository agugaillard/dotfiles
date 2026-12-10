import { useEffect, useRef, useState } from 'react';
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

function validMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return (
    typeof message.id === 'number' &&
    (message.role === 'user' || message.role === 'assistant') &&
    typeof message.text === 'string' &&
    (message.error === undefined || typeof message.error === 'boolean')
  );
}

function validConversation(value: unknown): value is ChatConversation {
  if (!value || typeof value !== 'object') return false;
  const conversation = value as Partial<ChatConversation>;
  return (
    typeof conversation.id === 'string' &&
    typeof conversation.title === 'string' &&
    (conversation.sessionId === null ||
      typeof conversation.sessionId === 'string') &&
    Array.isArray(conversation.messages) &&
    conversation.messages.every(validMessage) &&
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
    return Array.isArray(parsed)
      ? parsed.filter(validMessage).slice(-200)
      : [];
  } catch {
    return [];
  }
}

function readConversations(): ChatConversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed.filter(validConversation);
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
        id: `chat-${now}-legacy`,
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

export default function SideChatsPanel() {
  const { t, locale } = useI18n();
  const ui = useUI();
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
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, sending, activeId]);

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
    const title = active.title || t('New side chat', 'Nuevo side chat');
    const confirmed = await ui.confirm({
      title: t('Delete side chat', 'Eliminar side chat'),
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
        t(
          'The side chat did not return a response.',
          'El side chat no devolvió respuesta.',
        );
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
            : t(
                'Could not reach the side chat assistant.',
                'No se pudo contactar al asistente del side chat.',
              ),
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
    `${t('New side chat', 'Nuevo side chat')} · ${new Date(
      conversation.createdAt,
    ).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

  return (
    <div className="side-chats-panel">
      <div className="opencode-conversations">
        <select
          className="opencode-conversation-select"
          value={active?.id ?? ''}
          aria-label={t('Side chats', 'Side chats')}
          onChange={(event) => setActiveId(event.target.value)}
        >
          {conversations.length === 0 && (
            <option value="">{t('No side chats', 'Sin side chats')}</option>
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
          title={t('New side chat', 'Nuevo side chat')}
          aria-label={t('New side chat', 'Nuevo side chat')}
        >
          <Icon name="plus" width={13} height={13} />
        </button>
        <button
          className="icon-btn opencode-conversation-btn"
          type="button"
          onClick={() => void deleteConversation()}
          disabled={!active}
          title={t('Delete side chat', 'Eliminar side chat')}
          aria-label={t('Delete side chat', 'Eliminar side chat')}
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
            <strong>{t('No side chats yet', 'Aún no hay side chats')}</strong>
            <p>
              {t(
                'Create a side chat to ask something without leaving this panel.',
                'Creá un side chat para preguntar algo sin salir de este panel.',
              )}
            </p>
            <button className="btn btn-primary" type="button" onClick={createConversation}>
              {t('New side chat', 'Nuevo side chat')}
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="opencode-chat-empty">
            <span className="opencode-empty-icon">
              <Icon name="sparkles" width={20} height={20} />
            </span>
            <strong>{t('Side chat', 'Side chat')}</strong>
            <p>
              {t(
                'Ask a side question without leaving what you are working on.',
                'Hacé una pregunta aparte sin salir de lo que estás trabajando.',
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
            aria-label={t('The side chat is responding', 'El side chat está respondiendo')}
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
              'Ask a side question…',
              'Hacé una pregunta aparte…',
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
    </div>
  );
}
