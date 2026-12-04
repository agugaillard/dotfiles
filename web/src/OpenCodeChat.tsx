import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { api } from './lib/api';
import { MarkdownPreview } from './lib/markdown';
import { profileStorageKey } from './lib/profile';

type ChatRole = 'user' | 'assistant';

type ChatMessage = {
  id: number;
  role: ChatRole;
  text: string;
  error?: boolean;
};

const SESSION_KEY = profileStorageKey('xj-opencode-chat-session');
const MESSAGES_KEY = profileStorageKey('xj-opencode-chat-messages');

function readSession(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function writeSession(sessionId: string | null): void {
  try {
    if (sessionId) sessionStorage.setItem(SESSION_KEY, sessionId);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage failures
  }
}

function readMessages(): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(MESSAGES_KEY);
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

function writeMessages(messages: ChatMessage[]): void {
  try {
    sessionStorage.setItem(
      MESSAGES_KEY,
      JSON.stringify(
        messages.map((message) => ({
          role: message.role,
          text: message.text,
          error: message.error === true,
        })),
      ),
    );
  } catch {
    // ignore storage failures
  }
}

export default function OpenCodeChat() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => readMessages());
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(() => readSession());
  const nextId = useRef(messages.length + 1);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    writeMessages(messages);
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    document.body.classList.toggle('opencode-chat-open', open);
    return () => document.body.classList.remove('opencode-chat-open');
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, sending, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setMessages((current) => [
      ...current,
      { id: nextId.current++, role: 'user', text },
    ]);
    setDraft('');
    setSending(true);
    try {
      const result = await api.opencode.chat({ message: text, sessionId });
      if (result.sessionId) {
        setSessionId(result.sessionId);
        writeSession(result.sessionId);
      }
      const answer =
        [result.text, result.error].filter(Boolean).join('\n\n') ||
        'OpenCode no devolvió respuesta.';
      setMessages((current) => [
        ...current,
        {
          id: nextId.current++,
          role: 'assistant',
          text: answer,
          error: Boolean(result.error),
        },
      ]);
    } catch (err) {
      setMessages((current) => [
        ...current,
        {
          id: nextId.current++,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'No se pudo contactar a OpenCode.',
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const reset = () => {
    setMessages([]);
    setDraft('');
    setSessionId(null);
    writeSession(null);
    writeMessages([]);
    nextId.current = 1;
    inputRef.current?.focus();
  };

  return (
    <>
      {open ? (
        <aside className="opencode-sidebar" aria-label="Chat con OpenCode">
          <header className="opencode-chat-head">
            <span className="opencode-chat-title">
              <Icon name="terminal" width={15} height={15} />
              OpenCode
            </span>
            <div className="opencode-chat-actions">
              <button
                className="icon-btn"
                type="button"
                onClick={reset}
                title="Nueva conversación"
                aria-label="Nueva conversación"
              >
                <Icon name="plus" width={14} height={14} />
              </button>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setOpen(false)}
                title="Cerrar"
                aria-label="Cerrar"
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>
          </header>

          <div className="opencode-chat-messages" ref={listRef}>
            {messages.length === 0 && (
              <p className="opencode-chat-empty">
                Preguntale algo a OpenCode sobre el proyecto.
              </p>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`opencode-msg is-${message.role}${
                  message.error ? ' is-error' : ''
                }`}
              >
                {message.role === 'assistant' && !message.error ? (
                  <MarkdownPreview content={message.text} />
                ) : (
                  <p>{message.text}</p>
                )}
              </div>
            ))}
            {sending && (
              <div className="opencode-typing" aria-label="OpenCode respondiendo">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>

          <form
            className="opencode-chat-input"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              placeholder="Preguntale a OpenCode… (Enter para enviar)"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <button
              className="btn btn-primary"
              type="submit"
              disabled={sending || !draft.trim()}
            >
              Enviar
            </button>
          </form>
        </aside>
      ) : (
        <button
          className="opencode-sidebar-toggle"
          type="button"
          onClick={() => setOpen(true)}
          title="Chat con OpenCode"
          aria-label="Abrir chat con OpenCode"
        >
          <Icon name="terminal" width={16} height={16} />
          <span>OpenCode</span>
        </button>
      )}
    </>
  );
}
