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
import { useI18n, type I18nContextValue } from './lib/i18n';
import { profileStorageKey } from './lib/profile';

type NotificationTone = 'info' | 'warn' | 'danger' | 'ok';

type NotificationSeed = {
  id: string;
  source: [string, string];
  tone: NotificationTone;
  icon: IconName;
  title: [string, string];
  body: [string, string];
  minutesAgo: number;
  href: string;
  readByDefault?: boolean;
};

type NotificationItem = NotificationSeed & { read: boolean };

type NotificationFilter = 'all' | 'unread';

type NotificationsContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  notifications: NotificationItem[];
  unreadCount: number;
  filter: NotificationFilter;
  setFilter: (filter: NotificationFilter) => void;
  markRead: (id: string) => void;
  toggleRead: (id: string) => void;
  markAllRead: () => void;
  dismiss: (id: string) => void;
  reset: () => void;
};

const READ_KEY = profileStorageKey('xj-notifications-read');
const DISMISSED_KEY = profileStorageKey('xj-notifications-dismissed');

// Proof-of-concept inbox: the items are static, but read/dismiss state behaves
// like a real notification center and is remembered per profile.
const NOTIFICATIONS: NotificationSeed[] = [
  {
    id: 'pr-review-requested',
    source: ['GitHub', 'GitHub'],
    tone: 'info',
    icon: 'git',
    title: ['Review requested on payments-api#482', 'Review solicitado en payments-api#482'],
    body: [
      'Micaela requested your review on the retry-policy changes.',
      'Micaela pidió tu review de los cambios de retry policy.',
    ],
    minutesAgo: 6,
    href: '/github',
  },
  {
    id: 'ci-main-failed',
    source: ['CI', 'CI'],
    tone: 'danger',
    icon: 'refresh',
    title: ['CI failed on main', 'CI falló en main'],
    body: [
      'The build for payments-api failed at the test step.',
      'El build de payments-api falló en el paso de tests.',
    ],
    minutesAgo: 18,
    href: '/github',
  },
  {
    id: 'jira-moved-qa',
    source: ['Jira', 'Jira'],
    tone: 'warn',
    icon: 'jira',
    title: ['PAY-231 moved to QA', 'PAY-231 pasó a QA'],
    body: [
      'The ticket is ready for verification.',
      'El ticket está listo para verificar.',
    ],
    minutesAgo: 42,
    href: '/jira',
  },
  {
    id: 'kube-tunnel-lost',
    source: ['Kubernetes', 'Kubernetes'],
    tone: 'warn',
    icon: 'kubernetes',
    title: ['Tunnel disconnected', 'Túnel desconectado'],
    body: ['payments-db :5432 stopped responding.', 'payments-db :5432 dejó de responder.'],
    minutesAgo: 80,
    href: '/kubernetes',
  },
  {
    id: 'aws-saml-expiring',
    source: ['AWS', 'AWS'],
    tone: 'danger',
    icon: 'aws',
    title: ['SAML session expires soon', 'La sesión SAML vence pronto'],
    body: [
      'Renew your production session to keep deploying.',
      'Renová tu sesión de producción para seguir deployando.',
    ],
    minutesAgo: 140,
    href: '/aws',
  },
  {
    id: 'docker-container-restarted',
    source: ['Docker', 'Docker'],
    tone: 'ok',
    icon: 'docker',
    title: ['Container restarted', 'Contenedor reiniciado'],
    body: [
      'redis-cache restarted after a failed healthcheck.',
      'redis-cache se reinició tras un healthcheck fallido.',
    ],
    minutesAgo: 190,
    href: '/docker',
    readByDefault: true,
  },
  {
    id: 'jira-new-comment',
    source: ['Jira', 'Jira'],
    tone: 'info',
    icon: 'jira',
    title: ['New comment from Sofía', 'Nuevo comentario de Sofía'],
    body: ['She asked for a change in PAY-198.', 'Pidió un cambio en PAY-198.'],
    minutesAgo: 320,
    href: '/jira',
    readByDefault: true,
  },
  {
    id: 'services-runbook',
    source: ['Services', 'Servicios'],
    tone: 'info',
    icon: 'catalog',
    title: ['New runbook added', 'Nuevo runbook agregado'],
    body: [
      'payments-api now links to the incident runbook.',
      'payments-api ahora enlaza al runbook de incidentes.',
    ],
    minutesAgo: 1500,
    href: '/services',
    readByDefault: true,
  },
];

const DEFAULT_READ_IDS = NOTIFICATIONS.filter((item) => item.readByDefault).map(
  (item) => item.id,
);

function readIds(key: string, fallback: string[]): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return new Set(fallback);
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
      : new Set();
  } catch {
    return new Set(fallback);
  }
}

function writeIds(key: string, ids: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // ignore storage failures
  }
}

function relativeTime(minutes: number, t: I18nContextValue['t']): string {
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
  const [read, setRead] = useState<Set<string>>(() =>
    readIds(READ_KEY, DEFAULT_READ_IDS),
  );
  const [dismissed, setDismissed] = useState<Set<string>>(() =>
    readIds(DISMISSED_KEY, []),
  );

  useEffect(() => writeIds(READ_KEY, read), [read]);
  useEffect(() => writeIds(DISMISSED_KEY, dismissed), [dismissed]);

  const notifications = useMemo<NotificationItem[]>(
    () =>
      NOTIFICATIONS.filter((item) => !dismissed.has(item.id)).map((item) => ({
        ...item,
        read: read.has(item.id),
      })),
    [dismissed, read],
  );

  const unreadCount = useMemo(
    () => notifications.filter((item) => !item.read).length,
    [notifications],
  );

  const markRead = useCallback((id: string) => {
    setRead((current) => new Set(current).add(id));
  }, []);

  const toggleRead = useCallback((id: string) => {
    setRead((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const markAllRead = useCallback(() => {
    setRead((current) => {
      const next = new Set(current);
      for (const item of NOTIFICATIONS) next.add(item.id);
      return next;
    });
  }, []);

  const dismiss = useCallback((id: string) => {
    setDismissed((current) => new Set(current).add(id));
  }, []);

  const reset = useCallback(() => {
    setRead(new Set(DEFAULT_READ_IDS));
    setDismissed(new Set());
    setFilter('all');
  }, []);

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
          {visible.length === 0 ? (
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
                    <Icon name={item.icon} width={15} height={15} />
                  </span>
                  <span className="notification-content">
                    <span className="notification-topline">
                      <span className="notification-source">
                        {t(item.source[0], item.source[1])}
                      </span>
                      <span className="notification-time">
                        {relativeTime(item.minutesAgo, t)}
                      </span>
                    </span>
                    <strong>{t(item.title[0], item.title[1])}</strong>
                    <span className="notification-body">{t(item.body[0], item.body[1])}</span>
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
              'Sample notifications for the UI preview.',
              'Notificaciones de ejemplo para la vista previa de UI.',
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
