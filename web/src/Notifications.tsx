import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, type NotificationItem } from './lib/api';
import { profileStorageKey } from './lib/profile';

type NotificationsContextValue = {
  notifications: NotificationItem[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  dismiss: (id: string) => void;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(
  null,
);

const CACHE_KEY = profileStorageKey('xj-notifications-cache-v1');
const READS_KEY = profileStorageKey('xj-notifications-read-v1');
const REFRESH_MS = 2_000;

function validNotification(value: unknown): value is NotificationItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<NotificationItem>;
  return (
    typeof item.id === 'string' &&
    typeof item.read === 'boolean' &&
    typeof item.createdAt === 'string' &&
    !!item.title &&
    typeof item.title.en === 'string' &&
    !!item.body &&
    typeof item.body.en === 'string'
  );
}

function readCachedNotifications(): NotificationItem[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(validNotification) : [];
  } catch {
    return [];
  }
}

function writeCachedNotifications(items: NotificationItem[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage failures
  }
}

function readReadOverrides(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(READS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) => key && typeof value === 'boolean',
      ),
    ) as Record<string, boolean>;
  } catch {
    return {};
  }
}

function writeReadOverrides(overrides: Record<string, boolean>): void {
  try {
    localStorage.setItem(READS_KEY, JSON.stringify(overrides));
  } catch {
    // ignore storage failures
  }
}

function applyReadOverrides(
  items: NotificationItem[],
  overrides: Record<string, boolean>,
): NotificationItem[] {
  return items.map((item) =>
    item.id in overrides ? { ...item, read: overrides[item.id] } : item,
  );
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [readOverrides, setReadOverrides] =
    useState<Record<string, boolean>>(readReadOverrides);
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    applyReadOverrides(readCachedNotifications(), readReadOverrides()),
  );
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem(CACHE_KEY);
    } catch {
      return true;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const readOverridesRef = useRef(readOverrides);
  const notificationsRef = useRef(notifications);
  const inFlightRef = useRef(false);
  const lastPayloadRef = useRef('');
  readOverridesRef.current = readOverrides;
  notificationsRef.current = notifications;

  const refresh = useCallback(async (background = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (!background) setLoading(true);
    try {
      const items = await api.notifications.list();
      const merged = applyReadOverrides(items, readOverridesRef.current);
      const payload = JSON.stringify(merged);
      if (payload !== lastPayloadRef.current) {
        lastPayloadRef.current = payload;
        setNotifications(merged);
      }
      setError(null);
      setReadOverrides((current) => {
        let changed = false;
        const next = { ...current };
        for (const item of items) {
          if (item.id in next && next[item.id] === item.read) {
            delete next[item.id];
            changed = true;
          }
        }
        return changed ? next : current;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!background) setLoading(false);
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, REFRESH_MS);
    const onVisibility = () => {
      if (!document.hidden) void refresh(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    writeCachedNotifications(notifications);
  }, [notifications]);

  useEffect(() => {
    writeReadOverrides(readOverrides);
  }, [readOverrides]);

  const markRead = useCallback(
    (id: string) => {
      setReadOverrides((current) => ({ ...current, [id]: true }));
      setNotifications((current) =>
        current.map((item) =>
          item.id === id ? { ...item, read: true } : item,
        ),
      );
      void api.notifications.setRead(id, true).catch(() => {
        setReadOverrides((current) => {
          const next = { ...current };
          delete next[id];
          return next;
        });
        void refresh(true);
      });
    },
    [refresh],
  );

  const markAllRead = useCallback(() => {
    const ids = notificationsRef.current.map((item) => item.id);
    setReadOverrides((current) => {
      const next = { ...current };
      for (const id of ids) next[id] = true;
      return next;
    });
    setNotifications((current) =>
      current.map((item) => ({ ...item, read: true })),
    );
    void api.notifications.readAll().catch(() => {
      setReadOverrides((current) => {
        const next = { ...current };
        for (const id of ids) {
          if (next[id] === true) delete next[id];
        }
        return next;
      });
      void refresh(true);
    });
  }, [refresh]);

  const dismiss = useCallback(
    (id: string) => {
      setNotifications((current) => current.filter((item) => item.id !== id));
      setReadOverrides((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      void api.notifications.dismiss(id).catch(() => {
        void refresh(true);
      });
    },
    [refresh],
  );

  const unreadCount = useMemo(
    () => notifications.filter((item) => !item.read).length,
    [notifications],
  );

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      unreadCount,
      loading,
      error,
      refresh: () => {
        void refresh(true);
      },
      markRead,
      markAllRead,
      dismiss,
    }),
    [
      notifications,
      unreadCount,
      loading,
      error,
      refresh,
      markRead,
      markAllRead,
      dismiss,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error('useNotifications must be used within NotificationsProvider');
  }
  return context;
}
