import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import FloatingAgentChat from './FloatingAgentChat';
import SideChatsPanel from './SideChatsPanel';
import { BrandIcon } from './brandIcons';
import { Icon } from './icons';
import { api, type OrcaAgent } from './lib/api';
import { useI18n } from './lib/i18n';
import { profileStorageKey } from './lib/profile';
import { useSideChats } from './lib/sideChats';
import { agentTitle, providerMeta } from './orca/agentChatParts';

export type FloatingChatWindow = {
  id: string;
  kind: 'sidechat' | 'agent';
  refId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  maximized: boolean;
  agent: OrcaAgent | null;
  createdAt: number;
};

type WindowRectPatch = {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

type FloatingChatsContextValue = {
  sideChats: ReturnType<typeof useSideChats>;
  windows: FloatingChatWindow[];
  stackOrder: string[];
  focusedWindowId: string | null;
  sideChatWindowIds: Set<string>;
  agentWindowIds: Set<string>;
  visibleAgentWindowIds: Set<string>;
  openSideChat: (conversationId: string) => void;
  newSideChat: () => string;
  openAgentChat: (agent: OrcaAgent) => void;
  minimizeWindow: (id: string) => void;
  restoreWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  focusWindow: (id: string) => void;
  toggleMaximizeWindow: (id: string) => void;
  updateWindowRect: (id: string, rect: WindowRectPatch) => void;
  setWindowConversation: (windowId: string, conversationId: string) => void;
  openAgentInPage: (windowId: string) => void;
};

const STORAGE_KEY = profileStorageKey('xj-floating-chats-v1');
const STATUS_BAR_HEIGHT = 30;
const VIEWPORT_MARGIN = 12;

const FloatingChatsContext = createContext<FloatingChatsContextValue | null>(
  null,
);

export function useFloatingChats(): FloatingChatsContextValue {
  const context = useContext(FloatingChatsContext);
  if (!context) {
    throw new Error('useFloatingChats must be used inside FloatingChatsProvider');
  }
  return context;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isOrcaAgent(value: unknown): value is OrcaAgent {
  if (!value || typeof value !== 'object') return false;
  const agent = value as Partial<OrcaAgent>;
  return (
    typeof agent.id === 'string' &&
    typeof agent.agent === 'string' &&
    typeof agent.state === 'string'
  );
}

function readWindows(): FloatingChatWindow[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const windows: FloatingChatWindow[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Partial<FloatingChatWindow>;
      if (
        typeof item.id !== 'string' ||
        (item.kind !== 'sidechat' && item.kind !== 'agent') ||
        typeof item.refId !== 'string' ||
        !isFiniteNumber(item.x) ||
        !isFiniteNumber(item.y) ||
        !isFiniteNumber(item.width) ||
        !isFiniteNumber(item.height)
      ) {
        continue;
      }
      if (item.kind === 'agent' && !isOrcaAgent(item.agent)) continue;
      windows.push({
        id: item.id,
        kind: item.kind,
        refId: item.refId,
        x: item.x,
        y: item.y,
        width: Math.max(300, item.width),
        height: Math.max(280, item.height),
        minimized: Boolean(item.minimized),
        maximized: Boolean(item.maximized),
        agent: item.kind === 'agent' ? (item.agent as OrcaAgent) : null,
        createdAt: isFiniteNumber(item.createdAt) ? item.createdAt : Date.now(),
      });
    }
    return windows;
  } catch {
    return [];
  }
}

function newWindowId(): string {
  return `fw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createWindowRect(kind: 'sidechat' | 'agent', existingCount: number) {
  const vw = window.innerWidth;
  const vh = Math.max(420, window.innerHeight - STATUS_BAR_HEIGHT);
  const maxWidth = Math.max(320, vw - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(320, vh - VIEWPORT_MARGIN * 2);
  const width = Math.min(kind === 'agent' ? 560 : 440, maxWidth);
  const height = Math.min(kind === 'agent' ? 700 : 600, maxHeight);
  const hasRightAgentsSidebar = Boolean(
    document.querySelector('.shell.has-agents-sidebar.is-agents-rail-right'),
  );
  const rightInset =
    hasRightAgentsSidebar && vw > 1160 ? 372 : VIEWPORT_MARGIN;
  const baseX = vw - rightInset - width;
  const baseY = vh - height - VIEWPORT_MARGIN;
  const shift = (existingCount % 6) * 26;
  const x = Math.min(
    Math.max(VIEWPORT_MARGIN, baseX - shift),
    Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN),
  );
  const y = Math.min(
    Math.max(VIEWPORT_MARGIN, baseY + shift),
    Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN),
  );
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function emitAgentRead(id: string, updatedAt?: string | null): void {
  window.dispatchEvent(
    new CustomEvent('xj-orca-agent-read', {
      detail: {
        id,
        updatedAt: updatedAt ?? new Date().toISOString(),
      },
    }),
  );
}

function revealWindow(
  windows: FloatingChatWindow[],
  id: string,
  patch?: Partial<FloatingChatWindow>,
): FloatingChatWindow[] {
  let found = false;
  const next = windows.map((item) => {
    if (item.id !== id) return item;
    found = true;
    return { ...item, minimized: false, ...patch };
  });
  return found ? next : windows;
}

export function FloatingChatsProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [windows, setWindows] = useState<FloatingChatWindow[]>(readWindows);
  const [stackOrder, setStackOrder] = useState<string[]>(() =>
    windows.map((item) => item.id),
  );
  const [focusedWindowId, setFocusedWindowId] = useState<string | null>(null);
  const windowsRef = useRef(windows);
  windowsRef.current = windows;

  const bringWindowToFront = (id: string) => {
    setStackOrder((current) => {
      if (!current.includes(id)) return [...current, id];
      if (current[current.length - 1] === id) return current;
      return [...current.filter((item) => item !== id), id];
    });
  };

  useEffect(() => {
    setStackOrder((current) => {
      const ids = new Set(windows.map((item) => item.id));
      const next = current.filter((id) => ids.has(id));
      const missing = windows
        .filter((item) => !next.includes(item.id))
        .map((item) => item.id);
      if (next.length === current.length && missing.length === 0) {
        return current;
      }
      return [...next, ...missing];
    });
  }, [windows]);

  useEffect(() => {
    if (!focusedWindowId) return;
    const target = windows.find((item) => item.id === focusedWindowId);
    if (!target || target.minimized) {
      setFocusedWindowId(null);
    }
  }, [windows, focusedWindowId]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest('.floating-chat-window')
      ) {
        return;
      }
      setFocusedWindowId(null);
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      const win =
        target instanceof Element
          ? target.closest<HTMLElement>('.floating-chat-window')
          : null;
      const id = win?.dataset.windowId ?? '';
      if (!id) {
        setFocusedWindowId(null);
        return;
      }
      bringWindowToFront(id);
      setFocusedWindowId(id);
    };
    const onWindowBlur = () => setFocusedWindowId(null);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  const visibleSideChatIds = useMemo(
    () =>
      new Set(
        windows
          .filter((item) => item.kind === 'sidechat' && !item.minimized)
          .map((item) => item.refId),
      ),
    [windows],
  );
  const visibleSideChatIdsRef = useRef(visibleSideChatIds);
  visibleSideChatIdsRef.current = visibleSideChatIds;
  const isSideChatViewing = useCallback(
    (conversationId: string) =>
      visibleSideChatIdsRef.current.has(conversationId),
    [],
  );
  const sideChats = useSideChats(isSideChatViewing);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(windows));
    } catch {
      // ignore storage failures
    }
  }, [windows]);

  useEffect(() => {
    const clampWindows = () => {
      const vw = window.innerWidth;
      const vh = Math.max(420, window.innerHeight - STATUS_BAR_HEIGHT);
      setWindows((current) => {
        let changed = false;
        const next = current.map((item) => {
          const width = Math.min(
            Math.max(320, item.width),
            Math.max(320, vw - 16),
          );
          const height = Math.min(
            Math.max(320, item.height),
            Math.max(320, vh - 16),
          );
          const x = Math.min(Math.max(0, item.x), Math.max(0, vw - width));
          const y = Math.min(Math.max(0, item.y), Math.max(0, vh - height));
          if (
            x === item.x &&
            y === item.y &&
            width === item.width &&
            height === item.height
          ) {
            return item;
          }
          changed = true;
          return { ...item, x, y, width, height };
        });
        return changed ? next : current;
      });
    };
    clampWindows();
    window.addEventListener('resize', clampWindows);
    return () => window.removeEventListener('resize', clampWindows);
  }, []);

  const conversationIds = useMemo(
    () => new Set(sideChats.conversations.map((item) => item.id)),
    [sideChats.conversations],
  );

  useEffect(() => {
    setWindows((current) => {
      const next = current.filter(
        (item) => item.kind !== 'sidechat' || conversationIds.has(item.refId),
      );
      return next.length === current.length ? current : next;
    });
  }, [conversationIds]);

  const hasAgentWindows = windows.some((item) => item.kind === 'agent');

  useEffect(() => {
    if (!hasAgentWindows) return;
    let alive = true;
    const refresh = async () => {
      try {
        const result = await api.agents.list();
        if (!alive) return;
        const byId = new Map(result.agents.map((item) => [item.id, item]));
        setWindows((current) => {
          let changed = false;
          const next = current.map((item) => {
            if (item.kind !== 'agent' || !item.agent) return item;
            const fresh = byId.get(item.refId);
            if (!fresh) return item;
            if (JSON.stringify(fresh) === JSON.stringify(item.agent)) {
              return item;
            }
            changed = true;
            return { ...item, agent: fresh };
          });
          return changed ? next : current;
        });
        for (const item of windowsRef.current) {
          if (item.kind !== 'agent' || item.minimized) continue;
          const fresh = byId.get(item.refId);
          if (fresh) emitAgentRead(fresh.id, fresh.updatedAt);
        }
      } catch {
        // Keep the last known agent snapshots when the refresh fails.
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [hasAgentWindows]);

  const openSideChat = (conversationId: string) => {
    sideChats.markRead(conversationId);
    sideChats.setActiveId(conversationId);
    const existing = windowsRef.current.find(
      (item) =>
        item.kind === 'sidechat' && item.refId === conversationId,
    );
    if (existing) {
      setWindows((current) => revealWindow(current, existing.id));
      bringWindowToFront(existing.id);
      setFocusedWindowId(existing.id);
      return;
    }
    const rect = createWindowRect('sidechat', windowsRef.current.length);
    const win: FloatingChatWindow = {
      id: newWindowId(),
      kind: 'sidechat',
      refId: conversationId,
      ...rect,
      minimized: false,
      maximized: false,
      agent: null,
      createdAt: Date.now(),
    };
    setWindows((current) => [...current, win]);
    bringWindowToFront(win.id);
    setFocusedWindowId(win.id);
  };

  const newSideChat = (): string => {
    const conversationId = sideChats.createConversation();
    const rect = createWindowRect('sidechat', windowsRef.current.length);
    const win: FloatingChatWindow = {
      id: newWindowId(),
      kind: 'sidechat',
      refId: conversationId,
      ...rect,
      minimized: false,
      maximized: false,
      agent: null,
      createdAt: Date.now(),
    };
    setWindows((current) => [...current, win]);
    bringWindowToFront(win.id);
    setFocusedWindowId(win.id);
    return conversationId;
  };

  const openAgentChat = (agent: OrcaAgent) => {
    emitAgentRead(agent.id, agent.updatedAt);
    const existing = windowsRef.current.find(
      (item) => item.kind === 'agent' && item.refId === agent.id,
    );
    if (existing) {
      setWindows((current) =>
        revealWindow(current, existing.id, { agent }),
      );
      bringWindowToFront(existing.id);
      setFocusedWindowId(existing.id);
      return;
    }
    const rect = createWindowRect('agent', windowsRef.current.length);
    const win: FloatingChatWindow = {
      id: newWindowId(),
      kind: 'agent',
      refId: agent.id,
      ...rect,
      minimized: false,
      maximized: false,
      agent,
      createdAt: Date.now(),
    };
    setWindows((current) => [...current, win]);
    bringWindowToFront(win.id);
    setFocusedWindowId(win.id);
  };

  const minimizeWindow = (id: string) => {
    setWindows((current) =>
      current.map((item) =>
        item.id === id ? { ...item, minimized: true } : item,
      ),
    );
    setFocusedWindowId((current) => (current === id ? null : current));
  };

  const restoreWindow = (id: string) => {
    const target = windowsRef.current.find((item) => item.id === id);
    if (!target) return;
    if (target.kind === 'sidechat') sideChats.markRead(target.refId);
    else if (target.kind === 'agent') {
      emitAgentRead(target.refId, target.agent?.updatedAt);
    }
    setWindows((current) => revealWindow(current, id));
    bringWindowToFront(id);
    setFocusedWindowId(id);
  };

  const closeWindow = (id: string) => {
    const target = windowsRef.current.find((item) => item.id === id);
    if (!target) return;
    setWindows((current) => current.filter((item) => item.id !== id));
    setFocusedWindowId((current) => (current === id ? null : current));
    if (target.kind === 'sidechat') sideChats.discardEmpty(target.refId);
  };

  const focusWindow = (id: string) => {
    bringWindowToFront(id);
    setFocusedWindowId(id);
  };

  const toggleMaximizeWindow = (id: string) => {
    setWindows((current) => {
      let found = false;
      const next = current.map((item) => {
        if (item.id !== id) return item;
        found = true;
        return {
          ...item,
          maximized: !item.maximized,
          minimized: false,
        };
      });
      return found ? next : current;
    });
    bringWindowToFront(id);
    setFocusedWindowId(id);
  };

  const updateWindowRect = (id: string, rect: WindowRectPatch) => {
    setWindows((current) => {
      let changed = false;
      const next = current.map((item) => {
        if (item.id !== id) return item;
        const x = rect.x ?? item.x;
        const y = rect.y ?? item.y;
        const width = rect.width ?? item.width;
        const height = rect.height ?? item.height;
        if (
          x === item.x &&
          y === item.y &&
          width === item.width &&
          height === item.height
        ) {
          return item;
        }
        changed = true;
        return { ...item, x, y, width, height };
      });
      return changed ? next : current;
    });
  };

  const setWindowConversation = (
    windowId: string,
    conversationId: string,
  ) => {
    const target = windowsRef.current.find((item) => item.id === windowId);
    if (!target || target.kind !== 'sidechat') return;
    sideChats.markRead(conversationId);
    if (target.refId !== conversationId) {
      sideChats.discardEmpty(target.refId);
    }
    sideChats.setActiveId(conversationId);
    const duplicate = windowsRef.current.find(
      (item) =>
        item.id !== windowId &&
        item.kind === 'sidechat' &&
        item.refId === conversationId,
    );
    if (duplicate) {
      setWindows((current) =>
        revealWindow(
          current.filter((item) => item.id !== windowId),
          duplicate.id,
        ),
      );
      setStackOrder((current) => [
        ...current.filter(
          (item) => item !== windowId && item !== duplicate.id,
        ),
        duplicate.id,
      ]);
      setFocusedWindowId(duplicate.id);
      return;
    }
    setWindows((current) =>
      current.map((item) =>
        item.id === windowId ? { ...item, refId: conversationId } : item,
      ),
    );
  };

  const openAgentInPage = (windowId: string) => {
    const target = windowsRef.current.find((item) => item.id === windowId);
    if (!target || target.kind !== 'agent') return;
    setWindows((current) => current.filter((item) => item.id !== windowId));
    setFocusedWindowId((current) => (current === windowId ? null : current));
    navigate(`/orca?id=${encodeURIComponent(target.refId)}`);
  };

  const sideChatWindowIds = useMemo(
    () =>
      new Set(
        windows
          .filter((item) => item.kind === 'sidechat')
          .map((item) => item.refId),
      ),
    [windows],
  );
  const agentWindowIds = useMemo(
    () =>
      new Set(
        windows
          .filter((item) => item.kind === 'agent')
          .map((item) => item.refId),
      ),
    [windows],
  );
  const visibleAgentWindowIds = useMemo(
    () =>
      new Set(
        windows
          .filter((item) => item.kind === 'agent' && !item.minimized)
          .map((item) => item.refId),
      ),
    [windows],
  );

  const value: FloatingChatsContextValue = {
    sideChats,
    windows,
    stackOrder,
    focusedWindowId,
    sideChatWindowIds,
    agentWindowIds,
    visibleAgentWindowIds,
    openSideChat,
    newSideChat,
    openAgentChat,
    minimizeWindow,
    restoreWindow,
    closeWindow,
    focusWindow,
    toggleMaximizeWindow,
    updateWindowRect,
    setWindowConversation,
    openAgentInPage,
  };

  return (
    <FloatingChatsContext.Provider value={value}>
      {children}
      <FloatingChatsLayer />
    </FloatingChatsContext.Provider>
  );
}

function FloatingChatsLayer() {
  const { t } = useI18n();
  const {
    sideChats,
    windows,
    stackOrder,
    focusedWindowId,
    minimizeWindow,
    restoreWindow,
    closeWindow,
    focusWindow,
    toggleMaximizeWindow,
    updateWindowRect,
    setWindowConversation,
    openAgentInPage,
  } = useFloatingChats();

  const sideChatConversationById = useMemo(
    () =>
      new Map(
        sideChats.conversations.map(
          (conversation) => [conversation.id, conversation] as const,
        ),
      ),
    [sideChats.conversations],
  );

  const minimizedWindows = windows.filter((item) => item.minimized);
  const openWindowIds = useMemo(
    () =>
      new Set(
        windows
          .filter((item) => !item.minimized)
          .map((item) => item.id),
      ),
    [windows],
  );
  const activeFocusId =
    openWindowIds.size > 1 &&
    focusedWindowId &&
    openWindowIds.has(focusedWindowId)
      ? focusedWindowId
      : null;
  const zIndexFor = (id: string, fallbackIndex: number) => {
    const stackIndex = stackOrder.indexOf(id);
    return 60 + Math.min(stackIndex === -1 ? fallbackIndex : stackIndex, 28);
  };

  return (
    <>
      {windows.map((win, index) => {
        if (win.kind === 'sidechat') {
          if (!sideChatConversationById.has(win.refId)) return null;
          return (
            <FloatingWindowFrame
              key={win.id}
              win={win}
              zIndex={zIndexFor(win.id, index)}
              focused={win.id === activeFocusId}
              onFocus={() => focusWindow(win.id)}
              onMove={(x, y) => updateWindowRect(win.id, { x, y })}
              onResize={(width, height) =>
                updateWindowRect(win.id, { width, height })
              }
            >
              {(drag) => (
                <SideChatsPanel
                  sideChats={sideChats}
                  conversationId={win.refId}
                  floating
                  maximized={win.maximized}
                  minimized={win.minimized}
                  onHeaderPointerDown={drag.onHeaderPointerDown}
                  onMinimize={() => minimizeWindow(win.id)}
                  onToggleMaximize={() => toggleMaximizeWindow(win.id)}
                  onClose={() => closeWindow(win.id)}
                  onDeleted={() => closeWindow(win.id)}
                  onSelectConversation={(id) =>
                    setWindowConversation(win.id, id)
                  }
                  onNewChat={() => {
                    const conversationId = sideChats.createConversation();
                    setWindowConversation(win.id, conversationId);
                  }}
                />
              )}
            </FloatingWindowFrame>
          );
        }
        if (!win.agent) return null;
        const agent = win.agent;
        return (
          <FloatingWindowFrame
            key={win.id}
            win={win}
            zIndex={zIndexFor(win.id, index)}
            focused={win.id === activeFocusId}
            onFocus={() => focusWindow(win.id)}
            onMove={(x, y) => updateWindowRect(win.id, { x, y })}
            onResize={(width, height) =>
              updateWindowRect(win.id, { width, height })
            }
          >
            {(drag) => (
              <FloatingAgentChat
                agent={agent}
                minimized={win.minimized}
                maximized={win.maximized}
                onHeaderPointerDown={drag.onHeaderPointerDown}
                onMinimize={() => minimizeWindow(win.id)}
                onToggleMaximize={() => toggleMaximizeWindow(win.id)}
                onClose={() => closeWindow(win.id)}
                onOpenFull={() => openAgentInPage(win.id)}
                onRead={() =>
                  emitAgentRead(agent.id, new Date().toISOString())
                }
              />
            )}
          </FloatingWindowFrame>
        );
      })}

      {minimizedWindows.length > 0 && (
        <div
          className="floating-chat-dock"
          role="region"
          aria-label={t('Minimized chats', 'Chats minimizados')}
        >
          {minimizedWindows.map((win) => {
            let title = t('Chat', 'Chat');
            let icon = <Icon name="sparkles" width={13} height={13} />;
            let working = false;
            if (win.kind === 'sidechat') {
              const conversation = sideChatConversationById.get(win.refId);
              title = conversation
                ? sideChats.titleFor(conversation)
                : t('Side chat', 'Side chat');
              working = sideChats.sendingConversationId === win.refId;
            } else if (win.agent) {
              const agent = win.agent;
              title = agentTitle(agent);
              working = agent.state === 'working';
              const meta = providerMeta(agent.agent);
              icon = meta.brand ? (
                <BrandIcon name={meta.brand} width={13} height={13} />
              ) : (
                <Icon name="bot" width={13} height={13} />
              );
            }
            return (
              <div
                className={`floating-chat-dock-item is-${win.kind}`}
                key={win.id}
              >
                <button
                  type="button"
                  className="floating-chat-dock-restore"
                  onClick={() => restoreWindow(win.id)}
                  title={`${t('Open', 'Abrir')} ${title}`}
                >
                  <span className="floating-chat-dock-icon" aria-hidden="true">
                    {icon}
                  </span>
                  <span className="floating-chat-dock-title">{title}</span>
                  {working && (
                    <span className="floating-chat-dock-live" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="floating-chat-dock-close"
                  onClick={() => closeWindow(win.id)}
                  title={t('Close window', 'Cerrar ventana')}
                  aria-label={t('Close window', 'Cerrar ventana')}
                >
                  <Icon name="x" width={11} height={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function FloatingWindowFrame({
  win,
  zIndex,
  focused,
  onFocus,
  onMove,
  onResize,
  children,
}: {
  win: FloatingChatWindow;
  zIndex: number;
  focused: boolean;
  onFocus: () => void;
  onMove: (x: number, y: number) => void;
  onResize: (width: number, height: number) => void;
  children: (drag: {
    onHeaderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  }) => ReactNode;
}) {
  const frameRef = useRef<HTMLElement | null>(null);

  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || win.maximized) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, textarea, select, [role="button"], [role="menu"]',
      )
    ) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = win.x;
    const originY = win.y;
    const width = win.width;
    const height = win.height;
    const maxX = Math.max(0, window.innerWidth - width);
    const maxY = Math.max(
      0,
      window.innerHeight - STATUS_BAR_HEIGHT - height,
    );
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    let rafId = 0;
    let lastX = originX;
    let lastY = originY;
    let offsetX = 0;
    let offsetY = 0;
    const apply = () => {
      rafId = 0;
      const node = frameRef.current;
      if (!node) return;
      node.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0)`;
    };
    const move = (moveEvent: PointerEvent) => {
      const x = Math.round(
        Math.min(
          Math.max(0, originX + moveEvent.clientX - startX),
          maxX,
        ),
      );
      const y = Math.round(
        Math.min(
          Math.max(0, originY + moveEvent.clientY - startY),
          maxY,
        ),
      );
      lastX = x;
      lastY = y;
      offsetX = x - originX;
      offsetY = y - originY;
      if (rafId) return;
      rafId = window.requestAnimationFrame(apply);
    };
    const stop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const node = frameRef.current;
      const changed = lastX !== originX || lastY !== originY;
      if (node) {
        node.style.transform = '';
        if (changed) {
          node.style.left = `${lastX}px`;
          node.style.top = `${lastY}px`;
        }
      }
      if (changed) onMove(lastX, lastY);
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || win.maximized) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const originW = win.width;
    const originH = win.height;
    const originX = win.x;
    const originY = win.y;
    const minW = win.kind === 'agent' ? 380 : 340;
    const minH = 360;
    const maxW = Math.max(minW, window.innerWidth - originX - 8);
    const maxH = Math.max(
      minH,
      window.innerHeight - STATUS_BAR_HEIGHT - originY - 8,
    );
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    let rafId = 0;
    let lastW = originW;
    let lastH = originH;
    let pendingW = originW;
    let pendingH = originH;
    const apply = () => {
      rafId = 0;
      const node = frameRef.current;
      if (!node) return;
      node.style.width = `${pendingW}px`;
      node.style.height = `${pendingH}px`;
    };
    const move = (moveEvent: PointerEvent) => {
      const width = Math.round(
        Math.min(
          Math.max(minW, originW + moveEvent.clientX - startX),
          maxW,
        ),
      );
      const height = Math.round(
        Math.min(
          Math.max(minH, originH + moveEvent.clientY - startY),
          maxH,
        ),
      );
      lastW = width;
      lastH = height;
      pendingW = width;
      pendingH = height;
      if (rafId) return;
      rafId = window.requestAnimationFrame(apply);
    };
    const stop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const node = frameRef.current;
      const changed = lastW !== originW || lastH !== originH;
      if (node && changed) {
        node.style.width = `${lastW}px`;
        node.style.height = `${lastH}px`;
      }
      if (changed) onResize(lastW, lastH);
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const style: CSSProperties = {
    zIndex,
    ...(win.maximized
      ? {}
      : {
          left: win.x,
          top: win.y,
          width: win.width,
          height: win.height,
        }),
  };

  return (
    <section
      ref={frameRef}
      className={`floating-chat-window is-${win.kind}${
        win.maximized ? ' is-maximized' : ''
      }${win.minimized ? ' is-minimized' : ''}${focused ? ' is-focused' : ''}`}
      style={style}
      data-window-id={win.id}
      aria-hidden={win.minimized ? true : undefined}
      onPointerDownCapture={() => {
        if (!win.minimized) onFocus();
      }}
    >
      {children({ onHeaderPointerDown: startDrag })}
      {!win.maximized && (
        <div
          className="floating-chat-resize"
          onPointerDown={startResize}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
