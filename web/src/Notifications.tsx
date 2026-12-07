import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { api, type NotificationItem } from './lib/api';
import { useI18n, type I18nContextValue } from './lib/i18n';

type NotificationFilter = 'all' | 'unread';

type NotificationsContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  notifications: NotificationItem[];
  unreadCount: number;
  filter: NotificationFilter;
  setFilter: (filter: NotificationFilter) => void;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  markRead: (id: string) => void;
  toggleRead: (id: string) => void;
  markAllRead: () => void;
  dismiss: (id: string) => void;
  reset: () => void;
};

function relativeTime(createdAt: string, t: I18nContextValue['t']): string {
  const timestamp = new Date(createdAt).getTime();
  if (!Number.isFinite(timestamp)) return t('just now', 'recién');
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (minutes < 1) return t('just now', 'recién');
  if (minutes < 60) {
    return t('{count}m ago', 'hace {count}m', { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t('{count}h ago', 'hace {count}h', { count: hours });
  }
  const days = Math.floor(hours / 24);
  return t('{count}d ago', 'hace {count}d', { count: days });
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const items = await api.notifications.list();
      setNotifications(items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const markRead = useCallback(
    (id: string) => {
      setNotifications((current) =>
        current.map((item) => (item.id === id ? { ...item, read: true } : item)),
      );
      void api.notifications.setRead(id, true).catch(() => {
        void refresh();
      });
    },
    [refresh],
  );

  const toggleRead = useCallback(
    (id: string) => {
      const nextRead = !notifications.find((item) => item.id === id)?.read;
      setNotifications((current) =>
        current.map((item) => (item.id === id ? { ...item, read: nextRead } : item)),
      );
      void api.notifications.setRead(id, nextRead).catch(() => {
        void refresh();
      });
    },
    [notifications, refresh],
  );

  const markAllRead = useCallback(() => {
    setNotifications((current) => current.map((item) => ({ ...item, read: true })));
    void api.notifications.readAll().catch(() => {
      void refresh();
    });
  }, [refresh]);

  const dismiss = useCallback(
    (id: string) => {
      setNotifications((current) => current.filter((item) => item.id !== id));
      void api.notifications.dismiss(id).catch(() => {
        void refresh();
      });
    },
    [refresh],
  );

  const reset = useCallback(() => {
    setFilter('all');
    void api.notifications
      .reset()
      .catch(() => undefined)
      .then(() => refresh());
  }, [refresh]);

  const unreadCount = useMemo(
    () => notifications.filter((item) => !item.read).length,
    [notifications],
  );

  const toggle = useCallback(() => setOpen((value) => !value), []);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      open,
      setOpen,
      toggle,
      notifications,
      unreadCount,
      filter,
      setFilter,
      loading,
      error,
      refresh: () => {
        void refresh();
      },
      markRead,
      toggleRead,
      markAllRead,
      dismiss,
      reset,
    }),
    [
      open,
      toggle,
      notifications,
      unreadCount,
      filter,
      loading,
      error,
      refresh,
      markRead,
      toggleRead,
      markAllRead,
      dismiss,
      reset,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) throw new Error('useNotifications must be used within NotificationsProvider');
  return context;
}

export function NotificationBell({ variant = 'icon' }: { variant?: 'icon' | 'status' }) {
  const { t } = useI18n();
  const { open, setOpen, unreadCount } = useNotifications();
  const label =
    unreadCount > 0
      ? t('Notifications ({count} unread)', 'Notificaciones ({count} sin leer)', {
          count: unreadCount,
        })
      : t('Notifications', 'Notificaciones');
  const badge = unreadCount > 9 ? '9+' : String(unreadCount);

  if (variant === 'status') {
    return (
      <button
        type="button"
        className={`status-item notification-status${open ? ' is-open' : ''}`}
        onClick={() => setOpen(!open)}
        title={label}
        aria-label={label}
      >
        <Icon name="bell" width={11} height={11} />
        {unreadCount > 0 && <span className="notification-badge">{badge}</span>}
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`icon-btn sidebar-util-btn notification-bell${open ? ' is-open' : ''}`}
      onClick={() => setOpen(!open)}
      title={label}
      aria-label={label}
    >
      <Icon name="bell" width={14} height={14} />
      {unreadCount > 0 && <span className="notification-badge">{badge}</span>}
    </button>
  );
}

export function NotificationsPanel() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const {
    open,
    setOpen,
    notifications,
    unreadCount,
    filter,
    setFilter,
    loading,
    error,
    refresh,
    markRead,
    toggleRead,
    markAllRead,
    dismiss,
    reset,
  } = useNotifications();

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const visible =
    filter === 'unread' ? notifications.filter((item) => !item.read) : notifications;

  const openNotification = (item: NotificationItem) => {
    markRead(item.id);
    setOpen(false);
    navigate(item.href);
  };

  return (
    <div className="drawer-backdrop notifications-backdrop" onMouseDown={() => setOpen(false)}>
      <aside
        className="drawer notifications-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={t('Notifications', 'Notificaciones')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="drawer-head notifications-head">
          <div>
            <div className="notifications-title-row">
              <span className="notifications-head-icon">
                <Icon name="bell" width={15} height={15} />
              </span>
              <h2>{t('Notifications', 'Notificaciones')}</h2>
              <span className="badge badge-neutral">{t('Demo', 'Demo')}</span>
            </div>
            <p className="muted">
              {unreadCount > 0
                ? t('{count} unread', '{count} sin leer', { count: unreadCount })
                : t('Everything is caught up.', 'Todo al día.')}
            </p>
          </div>
          <div className="drawer-actions notifications-head-actions">
            {unreadCount > 0 && (
              <button className="btn btn-sm" type="button" onClick={markAllRead}>
                {t('Mark all read', 'Marcar todo leído')}
              </button>
            )}
            <button
              className="icon-btn"
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('Close notifications', 'Cerrar notificaciones')}
            >
              <Icon name="x" width={14} height={14} />
            </button>
          </div>
        </header>

        <div className="notifications-toolbar">
          <div
            className="notifications-filters"
            role="tablist"
            aria-label={t('Filter notifications', 'Filtrar notificaciones')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className={`notifications-filter${filter === 'all' ? ' is-active' : ''}`}
              onClick={() => setFilter('all')}
            >
              {t('All', 'Todas')} <span>{notifications.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'unread'}
              className={`notifications-filter${filter === 'unread' ? ' is-active' : ''}`}
              onClick={() => setFilter('unread')}
            >
              {t('Unread', 'Sin leer')} <span>{unreadCount}</span>
            </button>
          </div>
        </div>

        <div className="notifications-list">
          {error ? (
            <div className="notifications-empty">
              <span className="notifications-empty-icon">
                <Icon name="bell" width={20} height={20} />
              </span>
              <strong>
                {t('Could not load notifications.', 'No se pudieron cargar las notificaciones.')}
              </strong>
              <p>{error}</p>
              <button className="btn btn-sm" type="button" onClick={refresh}>
                {t('Retry', 'Reintentar')}
              </button>
            </div>
          ) : loading && notifications.length === 0 ? (
            <div className="notifications-empty">
              <span className="notifications-empty-icon">
                <Icon name="bell" width={20} height={20} />
              </span>
              <strong>{t('Loading notifications…', 'Cargando notificaciones…')}</strong>
            </div>
          ) : visible.length === 0 ? (
            <div className="notifications-empty">
              <span className="notifications-empty-icon">
                <Icon name="bell" width={20} height={20} />
              </span>
              <strong>
                {filter === 'unread'
                  ? t('You are all caught up.', 'Estás al día.')
                  : t('No notifications.', 'No hay notificaciones.')}
              </strong>
              <p>
                {filter === 'unread'
                  ? t('New activity will show up here.', 'La actividad nueva va a aparecer acá.')
                  : t(
                      'Try resetting the demo to see the sample inbox again.',
                      'Probá reiniciar la demo para volver a ver la bandeja de ejemplo.',
                    )}
              </p>
            </div>
          ) : (
            visible.map((item) => (
              <article
                key={item.id}
                className={`notification${item.read ? '' : ' is-unread'}`}
              >
                <button
                  type="button"
                  className="notification-main"
                  onClick={() => openNotification(item)}
                >
                  <span className={`notification-icon is-${item.tone}`}>
                    <Icon name={item.icon as IconName} width={15} height={15} />
                  </span>
                  <span className="notification-content">
                    <span className="notification-topline">
                      <span className="notification-source">
                        {t(item.source.en, item.source.es)}
                      </span>
                      <span className="notification-time">
                        {relativeTime(item.createdAt, t)}
                      </span>
                    </span>
                    <strong>{t(item.title.en, item.title.es)}</strong>
                    <span className="notification-body">{t(item.body.en, item.body.es)}</span>
                  </span>
                  {!item.read && <span className="notification-dot" aria-hidden="true" />}
                </button>
                <div className="notification-actions">
                  <button
                    type="button"
                    className="icon-btn notification-action"
                    title={
                      item.read
                        ? t('Mark as unread', 'Marcar como sin leer')
                        : t('Mark as read', 'Marcar como leída')
                    }
                    aria-label={
                      item.read
                        ? t('Mark as unread', 'Marcar como sin leer')
                        : t('Mark as read', 'Marcar como leída')
                    }
                    onClick={() => toggleRead(item.id)}
                  >
                    <Icon name={item.read ? 'bell' : 'check'} width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn notification-action"
                    title={t('Dismiss notification', 'Descartar notificación')}
                    aria-label={t('Dismiss notification', 'Descartar notificación')}
                    onClick={() => dismiss(item.id)}
                  >
                    <Icon name="x" width={12} height={12} />
                  </button>
                </div>
              </article>
            ))
          )}
        </div>

        <footer className="drawer-foot notifications-foot">
          <span className="muted">
            {t(
              'Sample notifications stored in the local database.',
              'Notificaciones de ejemplo guardadas en la base local.',
            )}
          </span>
          <button className="btn btn-sm" type="button" onClick={reset}>
            {t('Reset demo', 'Reiniciar demo')}
          </button>
        </footer>
      </aside>
    </div>
  );
}
