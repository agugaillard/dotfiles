import { useEffect, useRef } from 'react';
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
  onBack,
}: {
  sideChats: SideChatsController;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const { context, enabled: contextEnabled, setEnabled } =
    useSideChatContext();
  const {
    active,
    messages,
    draft,
    setDraft,
    sending,
    copiedId,
    deleteConversation,
    sendText,
    copyMessage,
    titleFor,
  } = sideChats;
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, sending, active?.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [active?.id]);

  const remove = async () => {
    if (await deleteConversation()) onBack();
  };

  return (
    <div className="side-chats-panel">
      <header className="side-chat-head">
        <button
          type="button"
          className="icon-btn side-chat-back"
          onClick={onBack}
          title={t('Back to the panel', 'Volver al panel')}
          aria-label={t('Back to the panel', 'Volver al panel')}
        >
          <Icon name="chevron-left" width={14} height={14} />
        </button>
        <span className="side-chat-head-title">
          {active ? titleFor(active) : t('Side chats', 'Side chats')}
        </span>
        {active && (
          <button
            type="button"
            className="icon-btn side-chat-delete"
            onClick={() => void remove()}
            title={t('Delete side chat', 'Eliminar side chat')}
            aria-label={t('Delete side chat', 'Eliminar side chat')}
          >
            <Icon name="trash" width={13} height={13} />
          </button>
        )}
      </header>

      <div className="opencode-chat-messages" ref={listRef}>
        {!active ? (
          <div className="opencode-chat-empty">
            <span className="opencode-empty-icon">
              <Icon name="sparkles" width={20} height={20} />
            </span>
            <strong>{t('No side chat selected', 'No hay side chat seleccionado')}</strong>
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
            aria-label={t(
              'The side chat is responding',
              'El side chat está respondiendo',
            )}
          >
            <span />
            <span />
            <span />
          </div>
        )}
      </div>

      {active && (
        <div className="side-chat-context">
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
              {contextEnabled
                ? viewContextLabel(context)
                : t('Off', 'Desactivado')}
            </span>
          </button>
        </div>
      )}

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
            placeholder={t('Ask a side question…', 'Hacé una pregunta aparte…')}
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
