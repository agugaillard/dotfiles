import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useI18n } from './i18n';
import { profileStorageKey } from './profile';
import { formatViewContext, useSideChatContext } from './viewContext';
import { useUI } from '../ui';

export type SideChatRole = 'user' | 'assistant';

export type SideChatMessage = {
  id: number;
  role: SideChatRole;
  text: string;
  error?: boolean;
};

export type SideChatConversation = {
  id: string;
  title: string;
  sessionId: string | null;
  messages: SideChatMessage[];
  createdAt: number;
  updatedAt: number;
  unread?: boolean;
};

const CONVERSATIONS_KEY = profileStorageKey('xj-opencode-chat-conversations');
const ACTIVE_CONVERSATION_KEY = profileStorageKey('xj-opencode-chat-active');
const LEGACY_SESSION_KEY = profileStorageKey('xj-opencode-chat-session');
const LEGACY_MESSAGES_KEY = profileStorageKey('xj-opencode-chat-messages');

function validMessage(value: unknown): value is SideChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<SideChatMessage>;
  return (
    typeof message.id === 'number' &&
    (message.role === 'user' || message.role === 'assistant') &&
    typeof message.text === 'string' &&
    (message.error === undefined || typeof message.error === 'boolean')
  );
}

function validConversation(value: unknown): value is SideChatConversation {
  if (!value || typeof value !== 'object') return false;
  const conversation = value as Partial<SideChatConversation>;
  return (
    typeof conversation.id === 'string' &&
    typeof conversation.title === 'string' &&
    (conversation.sessionId === null ||
      typeof conversation.sessionId === 'string') &&
    Array.isArray(conversation.messages) &&
    conversation.messages.every(validMessage) &&
    typeof conversation.createdAt === 'number' &&
    typeof conversation.updatedAt === 'number' &&
    (conversation.unread === undefined ||
      typeof conversation.unread === 'boolean')
  );
}

function readLegacySession(): string | null {
  try {
    return sessionStorage.getItem(LEGACY_SESSION_KEY);
  } catch {
    return null;
  }
}

function readLegacyMessages(): SideChatMessage[] {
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

function readConversations(): SideChatConversation[] {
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

function writeConversations(conversations: SideChatConversation[]): void {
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

export function useSideChats(viewing = false) {
  const { t, locale } = useI18n();
  const ui = useUI();
  const { context: viewContext, enabled: contextEnabled } = useSideChatContext();
  const [conversations, setConversations] = useState<SideChatConversation[]>(
    readConversations,
  );
  const [activeId, setActiveId] = useState<string | null>(
    readActiveConversationId,
  );
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingConversationId, setSendingConversationId] = useState<
    string | null
  >(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const nextId = useRef(Date.now());
  const activeIdRef = useRef(activeId);
  const viewingRef = useRef(viewing);
  activeIdRef.current = activeId;
  viewingRef.current = viewing;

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
    setDraft('');
  }, [activeId]);

  const createConversation = () => {
    const now = Date.now();
    const id = `chat-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const conversation: SideChatConversation = {
      id,
      title: '',
      sessionId: null,
      messages: [],
      createdAt: now,
      updatedAt: now,
      unread: false,
    };
    setConversations((current) => [conversation, ...current]);
    setActiveId(id);
    setDraft('');
    return id;
  };

  const deleteConversationById = async (id: string): Promise<boolean> => {
    const conversation = conversations.find((item) => item.id === id);
    if (!conversation) return false;
    const title = conversation.title || t('New side chat', 'Nuevo side chat');
    const confirmed = await ui.confirm({
      title: t('Delete side chat', 'Eliminar side chat'),
      message: t('Delete "{title}"?', '¿Eliminar "{title}"?', { title }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return false;
    setConversations((current) =>
      current.filter((item) => item.id !== id),
    );
    if (activeId === id) {
      setDraft('');
      setActiveId(null);
    }
    if (conversation.sessionId) {
      void api.opencode.deleteSession(conversation.sessionId).catch(() => {
        // deleting the local conversation is still useful
      });
    }
    return true;
  };

  const deleteConversation = async (): Promise<boolean> =>
    active ? deleteConversationById(active.id) : false;

  const discardEmpty = (id: string | null = activeId) => {
    if (!id) return;
    const conversation = conversations.find((item) => item.id === id);
    if (
      !conversation ||
      conversation.messages.length > 0 ||
      conversation.sessionId
    ) {
      return;
    }
    setConversations((current) =>
      current.filter((item) => item.id !== id),
    );
    if (activeId === id) {
      setDraft('');
      setActiveId(null);
    }
  };

  const markRead = (id: string) => {
    setConversations((current) => {
      if (
        !current.some(
          (conversation) => conversation.id === id && conversation.unread,
        )
      ) {
        return current;
      }
      return current.map((conversation) =>
        conversation.id === id
          ? { ...conversation, unread: false }
          : conversation,
      );
    });
  };

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending || !active) return;
    const conversationId = active.id;
    const userMessage: SideChatMessage = {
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
              unread: false,
            }
          : conversation,
      ),
    );
    setDraft('');
    setSending(true);
    setSendingConversationId(conversationId);
    try {
      const result = await api.opencode.chat({
        message: text,
        sessionId: active.sessionId,
        ...(contextEnabled
          ? { context: formatViewContext(viewContext) }
          : {}),
      });
      const answer =
        [result.text, result.error].filter(Boolean).join('\n\n') ||
        t(
          'The side chat did not return a response.',
          'El side chat no devolvió respuesta.',
        );
      const assistantMessage: SideChatMessage = {
        id: nextId.current++,
        role: 'assistant',
        text: answer,
        error: Boolean(result.error),
      };
      const unread = !(
        viewingRef.current && activeIdRef.current === conversationId
      );
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                sessionId: result.sessionId ?? conversation.sessionId,
                messages: [...conversation.messages, assistantMessage],
                updatedAt: Date.now(),
                unread,
              }
            : conversation,
        ),
      );
    } catch (err) {
      const errorMessage: SideChatMessage = {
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
      const unread = !(
        viewingRef.current && activeIdRef.current === conversationId
      );
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                messages: [...conversation.messages, errorMessage],
                updatedAt: Date.now(),
                unread,
              }
            : conversation,
        ),
      );
    } finally {
      setSending(false);
      setSendingConversationId(null);
    }
  };

  const copyMessage = async (message: SideChatMessage) => {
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

  const titleFor = (conversation: SideChatConversation) =>
    conversation.title ||
    `${t('New side chat', 'Nuevo side chat')} · ${new Date(
      conversation.createdAt,
    ).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

  return {
    conversations,
    activeId,
    setActiveId,
    active,
    messages,
    draft,
    setDraft,
    sending,
    sendingConversationId,
    copiedId,
    createConversation,
    deleteConversation,
    deleteConversationById,
    discardEmpty,
    markRead,
    sendText,
    copyMessage,
    titleFor,
  };
}
