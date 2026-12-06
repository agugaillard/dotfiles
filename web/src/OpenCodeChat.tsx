import { useEffect, useRef, useState } from 'react';
import { MOD_SYMBOL } from './App';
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

const STARTER_PROMPTS = [
  'Resumí qué necesito destrabar hoy según mis repos y servicios.',
  'Ayudame a armar una query SQL o comando curl de diagnóstico.',
  'Explicame causas comunes para un fallo de pod o healthcheck.',
];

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

export default function OpenCodeChat({
  open: controlledOpen,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };

  const [messages, setMessages] = useState<ChatMessage[]>(() => readMessages());
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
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
  });

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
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

  const copyMessage = async (message: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === message.id ? null : curr)), 1500);
    } catch {
      // ignore clipboard restrictions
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
            <div className="opencode-chat-title-wrap">
              <span className="opencode-chat-badge">
                <Icon name="sparkles" width={13} height={13} />
              </span>
              <span className="opencode-chat-title">OpenCode</span>
              {sessionId && (
                <span className="opencode-session-pill" title={`Session ${sessionId}`}>
                  active
                </span>
              )}
            </div>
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
                title={`Cerrar (${MOD_SYMBOL}I / Esc)`}
                aria-label="Cerrar"
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </div>
          </header>

          <div className="opencode-chat-messages" ref={listRef}>
            {messages.length === 0 && (
              <div className="opencode-chat-empty">
                <span className="opencode-empty-icon">
                  <Icon name="sparkles" width={20} height={20} />
                </span>
                <strong>OpenCode Assistant</strong>
                <p>Consultá sobre tu código, PRs, queries o infraestructura sin salir del dashboard.</p>
                <div className="opencode-starters">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="opencode-starter-chip"
                      onClick={() => void sendText(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message) => (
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
                      title="Copiar respuesta"
                      aria-label="Copiar respuesta"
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
              void sendText(draft);
            }}
          >
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              placeholder="Preguntale a OpenCode… (Enter envía · Shift+Enter salta línea)"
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
              Enviar
            </button>
          </form>
        </aside>
      ) : (
        <button
          className={`opencode-fab${messages.length > 0 ? ' has-session' : ''}`}
          type="button"
          onClick={() => setOpen(true)}
          title={`Abrir OpenCode AI (${MOD_SYMBOL}I)`}
          aria-label="Abrir chat con OpenCode"
        >
          <Icon name="sparkles" width={15} height={15} />
          <span>OpenCode</span>
          <kbd className="opencode-fab-kbd">{MOD_SYMBOL}I</kbd>
        </button>
      )}
    </>
  );
}
