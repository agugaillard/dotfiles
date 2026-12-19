import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { AppLogo } from './AppLogo';
import CommandPalette from './CommandPalette';
import { FloatingChatsProvider } from './FloatingChats';
import OrcaAgentsSidebar from './OrcaAgentsSidebar';
import StatusBar from './StatusBar';
import { api, type SettingsProfile } from './lib/api';
import { applyAccent, cacheAccent, profileColorBackground } from './lib/accent';
import { useAppSettings } from './lib/appSettings';
import { useAgentsRailPosition, type AgentsRailPosition } from './lib/agentsRail';
import { useI18n } from './lib/i18n';
import { useNotifications } from './Notifications';
import {
  ADMIN_PROFILE_ID,
  activateProfile,
  activeProfileId,
  profileStorageKey,
  readAdminWriteProfileId,
  setAdminWriteProfileId,
} from './lib/profile';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Jira from './pages/Jira';
import Settings from './pages/Settings';

const DockerPage = lazy(() => import('./pages/Docker'));
const Sql = lazy(() => import('./pages/Sql'));
const RedisPage = lazy(() => import('./pages/Redis'));
const Http = lazy(() => import('./pages/Http'));
const ServicesPage = lazy(() => import('./pages/Services'));
const TasksPage = lazy(() => import('./pages/Tasks'));
const AutomationsPage = lazy(() => import('./pages/Automations'));
const OrcaPage = lazy(() => import('./pages/Agents'));
const DevUtilsPage = lazy(() => import('./pages/DevUtils'));
const TablePage = lazy(() => import('./pages/Table'));

const SIDEBAR_KEY = profileStorageKey('xj-sidebar-collapsed');
const AGENTS_SIDEBAR_KEY = 'xj-agents-sidebar-open';
const IS_MAC =
  typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);
export const MOD_SYMBOL = IS_MAC ? '⌘' : 'Ctrl+';

type NavItem = {
  to: string;
  label: [string, string];
  icon: IconName;
  end?: boolean;
  experimental?: boolean;
};

type NavGroup = {
  title: [string, string];
  items: NavItem[];
};

const navGroups: NavGroup[] = [
  {
    title: ['Workspace', 'Espacio de trabajo'],
    items: [
      { to: '/tasks', label: ['Tasks', 'Tareas'], icon: 'check' },
    ],
  },
  {
    title: ['Delivery', 'Entrega'],
    items: [
      { to: '/orca', label: ['Agents', 'Agentes'], icon: 'sparkles' },
      { to: '/github', label: ['Git', 'Git'], icon: 'github' },
      { to: '/jira', label: ['Jira', 'Jira'], icon: 'jira' },
      { to: '/services', label: ['Services', 'Servicios'], icon: 'catalog' },
    ],
  },
  {
    title: ['Infrastructure & Data', 'Infraestructura y datos'],
    items: [
      { to: '/docker', label: ['Docker', 'Docker'], icon: 'docker' },
      {
        to: '/kubernetes',
        label: ['Kubernetes', 'Kubernetes'],
        icon: 'kubernetes',
      },
      { to: '/aws', label: ['AWS', 'AWS'], icon: 'aws' },
      { to: '/sql', label: ['SQL', 'SQL'], icon: 'database' },
      { to: '/redis', label: ['Redis', 'Redis'], icon: 'redis' },
      { to: '/http', label: ['HTTP', 'HTTP'], icon: 'http' },
      { to: '/devutils', label: ['DevUtils', 'DevUtils'], icon: 'code' },
      { to: '/table', label: ['Table', 'Table'], icon: 'table', experimental: true },
    ],
  },
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('.terminal-host') || target.closest('.cm-editor')) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sections: { title: string; rows: { label: string; keys: string[] }[] }[] = [
    {
      title: t('Global', 'Global'),
      rows: [
        {
          label: t('Command palette & global search', 'Paleta de comandos y búsqueda global'),
          keys: [`${MOD_SYMBOL}K`],
        },
        {
          label: t('Collapse / expand agents & chats', 'Contraer o expandir agentes y chats'),
          keys: [`${MOD_SYMBOL}I`],
        },
        {
          label: t('Collapse / expand sidebar', 'Contraer o expandir la barra lateral'),
          keys: [`${MOD_SYMBOL}B`],
        },
        {
          label: t('Show keyboard shortcuts', 'Mostrar atajos de teclado'),
          keys: ['?'],
        },
      ],
    },
    {
      title: t('Home & Workbenches', 'Inicio y bancos de trabajo'),
      rows: [
        {
          label: t('Navigate Home queue items', 'Navegar los ítems de la cola de Inicio'),
          keys: ['J', '/', 'K'],
        },
        {
          label: t('Open selected ticket or PR in Home', 'Abrir el ticket o PR seleccionado en Inicio'),
          keys: ['Enter'],
        },
        {
          label: t(
            'Open embedded tmux drawer (PR Review / Task)',
            'Abrir el panel tmux integrado (revisión de PR o tarea)',
          ),
          keys: ['Ctrl', '`'],
        },
        {
          label: t('Run SQL query in editor', 'Ejecutar la consulta SQL del editor'),
          keys: [`${MOD_SYMBOL}Enter`],
        },
      ],
    },
  ];

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="move-dialog shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Keyboard shortcuts', 'Atajos de teclado')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>{t('Keyboard shortcuts', 'Atajos de teclado')}</strong>
            <span className="muted">
              {t(
                'Navigate and operate xj without leaving the keyboard',
                'Navegá y operá xj sin soltar el teclado',
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label={t('Close shortcuts', 'Cerrar atajos')}
          >
            <Icon name="x" width={14} height={14} />
          </button>
        </div>

        <div className="move-dialog-body shortcuts-dialog-body">
          {sections.map((section) => (
            <div key={section.title} className="shortcuts-section">
              <h3>{section.title}</h3>
              <div className="shortcuts-rows">
                {section.rows.map((row) => (
                  <div key={row.label} className="shortcuts-row">
                    <span>{row.label}</span>
                    <span className="shortcuts-keys">
                      {row.keys.map((key, idx) => (
                        <kbd key={`${row.label}-${idx}`} className="kbd">
                          {key}
                        </kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Shell({
  children,
  collapsed,
  profiles,
  agentsSidebarOpen,
  agentsRailPosition,
  onToggleSidebar,
  onToggleAgentsSidebar,
  onOpenPalette,
}: {
  children: ReactNode;
  collapsed: boolean;
  profiles: SettingsProfile[];
  agentsSidebarOpen: boolean;
  agentsRailPosition: AgentsRailPosition;
  onToggleSidebar: () => void;
  onToggleAgentsSidebar: () => void;
  onOpenPalette: () => void;
}) {
  const { t } = useI18n();
  const { unreadCount } = useNotifications();
  const { pathname } = useLocation();
  const { tasksEnabled, tableEnabled, ready: settingsReady } = useAppSettings();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [adminWriteId, setAdminWriteId] = useState(readAdminWriteProfileId);
  const profileWrapRef = useRef<HTMLDivElement>(null);
  const adminMode = activeProfileId === ADMIN_PROFILE_ID;
  const realProfiles = profiles.filter((profile) => !profile.isAdmin);
  const adminWriteProfile =
    realProfiles.find((profile) => profile.id === adminWriteId) ??
    realProfiles[0] ??
    null;
  const profileKindLabel = (profile: SettingsProfile) =>
    profile.isAdmin
      ? t('All profiles', 'Todos los profiles')
      : profile.isWork
        ? t('Work', 'Trabajo')
        : t('Personal', 'Personal');

  const currentProfile =
    profiles.find((profile) => profile.id === activeProfileId) ??
    profiles[0] ?? {
      id: activeProfileId,
      name: t('Workspace', 'Espacio'),
      color: null,
      isWork: false,
      isAdmin: false,
    };

  const currentRouteLabel = (() => {
    if (pathname === '/') return 'xj';
    for (const group of navGroups) {
      for (const item of group.items) {
        if (item.end ? pathname === item.to : pathname.startsWith(item.to)) {
          return t(item.label[0], item.label[1]);
        }
      }
    }
    if (pathname.startsWith('/automations')) return t('Automations & Skills', 'Automatizaciones y Skills');
    if (pathname.startsWith('/settings')) return t('Settings', 'Configuración');
    return 'xj';
  })();

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (profileWrapRef.current && !profileWrapRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [profileMenuOpen]);

  return (
    <div
      className={`shell${agentsSidebarOpen ? ` has-agents-sidebar is-agents-rail-${agentsRailPosition}` : ''}${
        collapsed ? ' is-sidebar-collapsed' : ''
      }${mobileNavOpen ? ' is-mobile-nav-open' : ''}`}
    >
      <header className="mobile-topbar" aria-label={t('Mobile navigation', 'Navegación móvil')}>
        <button
          type="button"
          className="icon-btn mobile-menu-btn"
          onClick={() => setMobileNavOpen(true)}
          aria-label={t('Open navigation menu', 'Abrir menú de navegación')}
          aria-expanded={mobileNavOpen}
        >
          <Icon name="menu" width={16} height={16} />
        </button>
        <Link to="/" className="mobile-topbar-brand" aria-label={t('Go to Home', 'Ir a Inicio')}>
          <AppLogo size={18} accentMiddle />
          <span>{currentRouteLabel}</span>
        </Link>
        <div className="mobile-topbar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenPalette}
            aria-label={t('Open command palette', 'Abrir paleta de comandos')}
          >
            <Icon name="search" width={15} height={15} />
          </button>
        </div>
      </header>

      {mobileNavOpen && (
        <div
          className="mobile-nav-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}${mobileNavOpen ? ' is-mobile-open' : ''}`}>
        <div className="sidebar-top">
          <div className="sidebar-brand-header">
            <NavLink
              to="/"
              end
              className={({ isActive }) => `sidebar-logo-link${isActive ? ' is-active' : ''}`}
              title={collapsed ? t('Home', 'Inicio') : t('Go to Home', 'Ir a Inicio')}
              onClick={() => setMobileNavOpen(false)}
            >
              <span className="sidebar-logo-mark">
                <AppLogo size={16} accentMiddle />
              </span>
              <span className="sidebar-logo-text">xj</span>
            </NavLink>
            <div className="sidebar-head-actions">
              <button
                type="button"
                className="sidebar-head-btn"
                onClick={onToggleSidebar}
                title={`${collapsed ? t('Expand sidebar', 'Expandir barra lateral') : t('Collapse sidebar', 'Contraer barra lateral')} (${MOD_SYMBOL}B)`}
                aria-label={collapsed ? t('Expand sidebar', 'Expandir barra lateral') : t('Collapse sidebar', 'Contraer barra lateral')}
              >
                <Icon name="sidebar" width={14} height={14} />
              </button>
              <button
                type="button"
                className="sidebar-head-btn mobile-nav-close"
                onClick={() => setMobileNavOpen(false)}
                aria-label={t('Close navigation menu', 'Cerrar menú de navegación')}
              >
                <Icon name="x" width={15} height={15} />
              </button>
            </div>
          </div>

          <button
            type="button"
            className="sidebar-search-btn"
            onClick={() => {
              setMobileNavOpen(false);
              onOpenPalette();
            }}
            title={`${t('Search or jump…', 'Buscar o ir…')} (${MOD_SYMBOL}K)`}
            aria-label={t('Open command palette', 'Abrir paleta de comandos')}
          >
            <Icon name="search" width={13} height={13} />
            <span className="sidebar-search-label">{t('Search…', 'Buscar…')}</span>
            <kbd className="sidebar-search-kbd">{MOD_SYMBOL}K</kbd>
          </button>
        </div>

        <nav className="nav" aria-label={t('Main navigation', 'Navegación principal')}>
          {navGroups.map((group) => {
            const items = group.items.filter((item) => {
              if (item.to === '/tasks') return settingsReady && tasksEnabled;
              if (item.to === '/table') return settingsReady && tableEnabled;
              return true;
            });
            if (items.length === 0) return null;
            return (
              <div key={group.title[0]} className="nav-group">
                <div className="nav-group-label">{t(group.title[0], group.title[1])}</div>
                {items.map((item) => {
                  const itemLabel = t(item.label[0], item.label[1]);
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      title={collapsed ? itemLabel : undefined}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
                    >
                      <span className="nav-icon">
                        <Icon name={item.icon} />
                      </span>
                      <span className="nav-text">{itemLabel}</span>
                      {item.experimental && (
                        <span className="nav-tag">{t('Experimental', 'Experimental')}</span>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-bottom-row">
            <NavLink
              to="/automations"
              title={collapsed ? t('Automations & Skills', 'Automatizaciones y Skills') : undefined}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `nav-link sidebar-settings-link${isActive ? ' is-active' : ''}`
              }
            >
              <span className="nav-icon">
                <Icon name="clock" />
              </span>
              <span className="nav-text">{t('Automations & Skills', 'Automatizaciones y Skills')}</span>
            </NavLink>
          </div>
          <div className="sidebar-bottom-row">
            <NavLink
              to="/settings"
              title={collapsed ? t('Settings', 'Configuración') : undefined}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `nav-link sidebar-settings-link${isActive ? ' is-active' : ''}`
              }
            >
              <span className="nav-icon">
                <Icon name="settings" />
              </span>
              <span className="nav-text">{t('Settings', 'Configuración')}</span>
            </NavLink>
            <div className="sidebar-utility-btns">
              <button
                type="button"
                className={`icon-btn sidebar-util-btn${agentsSidebarOpen ? ' is-active' : ''}`}
                onClick={onToggleAgentsSidebar}
                title={`${agentsSidebarOpen ? t('Hide agents rail', 'Ocultar panel de agentes') : t('Show agents rail', 'Mostrar panel de agentes')}${unreadCount > 0 ? ` · ${t('{count} unread', '{count} sin leer', { count: unreadCount })}` : ''} (${MOD_SYMBOL}I)`}
                aria-label={`${agentsSidebarOpen ? t('Hide agents rail', 'Ocultar panel de agentes') : t('Show agents rail', 'Mostrar panel de agentes')}${unreadCount > 0 ? ` (${t('{count} unread', '{count} sin leer', { count: unreadCount })})` : ''}`}
              >
                <Icon name="bell" width={14} height={14} />
                {unreadCount > 0 && (
                  <span className="sidebar-util-dot" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          <div className="sidebar-brand-row" ref={profileWrapRef}>
            <button
              type="button"
              className={`sidebar-profile-btn${profileMenuOpen ? ' is-open' : ''}`}
              onClick={() => setProfileMenuOpen((open) => !open)}
              title={
                collapsed
                  ? `${currentProfile.name} (${profileKindLabel(currentProfile)})`
                  : t('Switch workspace profile', 'Cambiar de perfil')
              }
            >
              <span
                className="sidebar-profile-avatar"
                style={
                  currentProfile.color
                    ? {
                        background: profileColorBackground(currentProfile.color),
                        color: 'var(--accent-contrast)',
                      }
                    : undefined
                }
              >
                {currentProfile.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="sidebar-profile-meta">
                <span className="sidebar-profile-name">{currentProfile.name}</span>
                <span className="sidebar-profile-kind">
                  {profileKindLabel(currentProfile)}
                </span>
              </span>
              <Icon
                name="chevron-down"
                width={12}
                height={12}
                className="sidebar-profile-chevron"
              />
            </button>

            {profileMenuOpen && (
              <div className="sidebar-profile-popover" role="menu">
                <div className="sidebar-profile-popover-head">
                  {t('Profiles', 'Perfiles')}
                </div>
                <div className="sidebar-profile-list">
                  {profiles.map((profile) => {
                    const active = profile.id === activeProfileId;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        className={`sidebar-profile-option${active ? ' is-active' : ''}`}
                        onClick={() => {
                          setProfileMenuOpen(false);
                          if (!active) activateProfile(profile.id);
                        }}
                      >
                        <span
                          className="sidebar-profile-dot"
                          style={{
                            background: profileColorBackground(profile.color),
                          }}
                        />
                        <span className="sidebar-profile-option-text">
                          <strong>{profile.name}</strong>
                          <small>{profileKindLabel(profile)}</small>
                        </span>
                        {active && <span className="sidebar-profile-check">✓</span>}
                      </button>
                    );
                  })}
                </div>
                {currentProfile.isAdmin && realProfiles.length > 0 && (
                  <div className="sidebar-profile-admin-write">
                    <span>{t('Write to', 'Escribir en')}</span>
                    <select
                      value={adminWriteProfile?.id ?? ''}
                      onChange={(event) => {
                        const id = Number(event.target.value);
                        setAdminWriteProfileId(id);
                        setAdminWriteId(id);
                        window.location.reload();
                      }}
                    >
                      {realProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="sidebar-profile-popover-foot">
                  <Link
                    to="/settings"
                    className="sidebar-profile-manage"
                    onClick={() => setProfileMenuOpen(false)}
                  >
                    <Icon name="settings" width={13} height={13} />
                    {t('Manage profiles', 'Administrar perfiles')}
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {agentsSidebarOpen && <OrcaAgentsSidebar />}

      <main className={`content${pathname === '/orca' ? ' is-orca' : ''}`}>
        {adminMode && (
          <div className="admin-mode-bar">
            <span className="admin-mode-title">
              <Icon name="user" width={12} height={12} />
              {t('Admin mode', 'Modo admin')}
            </span>
            <span className="admin-mode-copy">
              {t('Showing all profiles', 'Mostrando todos los profiles')}
            </span>
            {adminWriteProfile && (
              <label className="admin-mode-target">
                <span>{t('Write to', 'Escribir en')}</span>
                <select
                  value={adminWriteProfile.id}
                  onChange={(event) => {
                    const id = Number(event.target.value);
                    setAdminWriteProfileId(id);
                    setAdminWriteId(id);
                    window.location.reload();
                  }}
                >
                  {realProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

export default function App() {
  const { t } = useI18n();
  const { tasksEnabled, tableEnabled, ready: settingsReady } = useAppSettings();
  const [agentsRailPosition] = useAgentsRailPosition();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [agentsSidebarOpen, setAgentsSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(AGENTS_SIDEBAR_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [profiles, setProfiles] = useState<SettingsProfile[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Keep the profile accent in sync with the server (it is cached for the
  // pre-flight paint in index.html).
  useEffect(() => {
    let alive = true;
    api.settings.profiles
      .list()
      .then((list) => {
        if (!alive) return;
        const profilesWithAdmin = [
          ...list.filter((profile) => profile.id !== ADMIN_PROFILE_ID),
          {
            id: ADMIN_PROFILE_ID,
            name: t('Admin', 'Admin'),
            color: 'mono',
            isWork: false,
            isAdmin: true,
          },
        ];
        setProfiles(profilesWithAdmin);
        const current = profilesWithAdmin.find(
          (profile) => profile.id === activeProfileId,
        );
        const color = current?.color ?? null;
        applyAccent(color);
        cacheAccent(activeProfileId, color);
      })
      .catch(() => {
        // Offline: keep whatever the bootstrap applied from the cache.
      });
    return () => {
      alive = false;
    };
  }, [t]);

  useEffect(() => {
    const reloadProfiles = () => {
      void api.settings.profiles
        .list()
        .then((list) =>
          setProfiles([
            ...list.filter((profile) => profile.id !== ADMIN_PROFILE_ID),
            {
              id: ADMIN_PROFILE_ID,
              name: t('Admin', 'Admin'),
              color: 'mono',
              isWork: false,
              isAdmin: true,
            },
          ]),
        )
        .catch(() => {
          // Keep the current names when the server is unavailable.
        });
    };
    window.addEventListener('xj-profiles-changed', reloadProfiles);
    return () => window.removeEventListener('xj-profiles-changed', reloadProfiles);
  }, [t]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(AGENTS_SIDEBAR_KEY, agentsSidebarOpen ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [agentsSidebarOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault();
        event.stopPropagation();
        setSidebarCollapsed((value) => !value);
        return;
      }

      if (
        mod &&
        !event.shiftKey &&
        !event.altKey &&
        key === 'k' &&
        !(event.target instanceof HTMLElement && event.target.closest('.terminal-host'))
      ) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
        return;
      }

      if (
        mod &&
        !event.shiftKey &&
        !event.altKey &&
        key === 'i' &&
        !(event.target instanceof HTMLElement && event.target.closest('.terminal-host'))
      ) {
        event.preventDefault();
        event.stopPropagation();
        setAgentsSidebarOpen((open) => !open);
        return;
      }

      if (
        event.key === '?' &&
        !mod &&
        !event.altKey &&
        !paletteOpen &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [paletteOpen]);

  return (
    <FloatingChatsProvider>
      <Shell
        collapsed={sidebarCollapsed}
        profiles={profiles}
        agentsSidebarOpen={agentsSidebarOpen}
        agentsRailPosition={agentsRailPosition}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        onToggleAgentsSidebar={() => setAgentsSidebarOpen((open) => !open)}
        onOpenPalette={() => setPaletteOpen(true)}
      >
        <Suspense
          fallback={
            <div className="route-loading" role="status" aria-live="polite">
              <span className="route-loading-dot" />
              <span>{t('Loading…', 'Cargando…')}</span>
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/orca" element={<OrcaPage />} />
            <Route path="/agents" element={<Navigate to="/orca" replace />} />
            <Route path="/kubernetes" element={<Kubernetes />} />
            <Route path="/aws" element={<Aws />} />
            <Route path="/github" element={<Github />} />
            <Route path="/jira" element={<Jira />} />
            <Route path="/sql" element={<Sql />} />
            <Route path="/redis" element={<RedisPage />} />
            <Route path="/http" element={<Http />} />
            <Route path="/devutils" element={<DevUtilsPage />} />
            <Route
              path="/table"
              element={
                !settingsReady ? (
                  <p className="connection-empty">{t('Loading…', 'Cargando…')}</p>
                ) : tableEnabled ? (
                  <TablePage />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route path="/services" element={<ServicesPage />} />
            <Route
              path="/tasks"
              element={
                !settingsReady ? (
                  <p className="connection-empty">{t('Loading…', 'Cargando…')}</p>
                ) : tasksEnabled ? (
                  <TasksPage />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route path="/automations" element={<AutomationsPage />} />
            <Route path="/docker" element={<DockerPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
      <StatusBar onOpenShortcuts={() => setShortcutsOpen(true)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        onToggleAgentsSidebar={() => setAgentsSidebarOpen((open) => !open)}
        agentsSidebarOpen={agentsSidebarOpen}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        profiles={profiles}
      />
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </FloatingChatsProvider>
  );
}
