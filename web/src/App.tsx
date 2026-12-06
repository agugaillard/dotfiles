import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from 'react-router-dom';
import { Icon, type IconName } from './icons';
import CommandPalette from './CommandPalette';
import OpenCodeChat from './OpenCodeChat';
import StatusBar from './StatusBar';
import { api, type SettingsProfile } from './lib/api';
import { applyAccent, cacheAccent } from './lib/accent';
import { activateProfile, activeProfileId, profileStorageKey } from './lib/profile';
import { useTheme, type ThemeMode } from './theme';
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

const SIDEBAR_KEY = profileStorageKey('xj-sidebar-collapsed');
const IS_MAC =
  typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);
export const MOD_SYMBOL = IS_MAC ? '⌘' : 'Ctrl+';

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
  altShortcut?: string;
};

type NavGroup = {
  title: string;
  items: NavItem[];
};

const navGroups: NavGroup[] = [
  {
    title: 'Workspace',
    items: [
      { to: '/', label: 'Home', icon: 'home', end: true, altShortcut: '1' },
      { to: '/tasks', label: 'Tasks', icon: 'check', altShortcut: '2' },
    ],
  },
  {
    title: 'Delivery',
    items: [
      { to: '/github', label: 'Git', icon: 'git', altShortcut: '3' },
      { to: '/jira', label: 'Jira', icon: 'jira', altShortcut: '4' },
      { to: '/services', label: 'Services', icon: 'catalog', altShortcut: '5' },
    ],
  },
  {
    title: 'Infrastructure & Data',
    items: [
      { to: '/docker', label: 'Docker', icon: 'docker', altShortcut: '6' },
      { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes', altShortcut: '7' },
      { to: '/aws', label: 'AWS', icon: 'aws', altShortcut: '8' },
      { to: '/sql', label: 'SQL', icon: 'database', altShortcut: '9' },
      { to: '/redis', label: 'Redis', icon: 'redis' },
      { to: '/http', label: 'HTTP', icon: 'http' },
    ],
  },
];

const flatNavItems = navGroups.flatMap((group) => group.items);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('.terminal-host') || target.closest('.cm-editor')) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function nextThemeMode(mode: ThemeMode): ThemeMode {
  if (mode === 'system') return 'dark';
  if (mode === 'dark') return 'light';
  return 'system';
}

function themeLabel(mode: ThemeMode): string {
  if (mode === 'dark') return 'Dark';
  if (mode === 'light') return 'Light';
  return 'System';
}

function themeIcon(mode: ThemeMode): IconName {
  if (mode === 'dark') return 'moon';
  if (mode === 'light') return 'sun';
  return 'system';
}

function ShortcutsModal({ onClose }: { onClose: () => void }) {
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
      title: 'Global',
      rows: [
        { label: 'Command palette & global search', keys: [`${MOD_SYMBOL}K`] },
        { label: 'Toggle OpenCode AI assistant', keys: [`${MOD_SYMBOL}I`] },
        { label: 'Collapse / expand sidebar', keys: [`${MOD_SYMBOL}B`] },
        { label: 'Show keyboard shortcuts', keys: ['?'] },
      ],
    },
    {
      title: 'Navigation',
      rows: [
        { label: 'Go to Home', keys: ['Alt', '1'] },
        { label: 'Go to Tasks', keys: ['Alt', '2'] },
        { label: 'Go to Git PRs & Actions', keys: ['Alt', '3'] },
        { label: 'Go to Jira', keys: ['Alt', '4'] },
        { label: 'Go to Service Catalog', keys: ['Alt', '5'] },
        { label: 'Go to Docker', keys: ['Alt', '6'] },
      ],
    },
    {
      title: 'Home & Workbenches',
      rows: [
        { label: 'Navigate Home queue items', keys: ['J', '/', 'K'] },
        { label: 'Open selected ticket or PR in Home', keys: ['Enter'] },
        { label: 'Open embedded tmux drawer (PR Review / Task)', keys: ['Ctrl', '`'] },
        { label: 'Run SQL query in editor', keys: [`${MOD_SYMBOL}Enter`] },
      ],
    },
  ];

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="move-dialog shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>Keyboard shortcuts</strong>
            <span className="muted">Navigate and operate xj without leaving the keyboard</span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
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
  onToggleCollapse,
  onOpenPalette,
  onOpenShortcuts,
}: {
  children: ReactNode;
  collapsed: boolean;
  profiles: SettingsProfile[];
  onToggleCollapse: () => void;
  onOpenPalette: () => void;
  onOpenShortcuts: () => void;
}) {
  const { mode, setMode } = useTheme();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileWrapRef = useRef<HTMLDivElement>(null);

  const currentProfile =
    profiles.find((profile) => profile.id === activeProfileId) ??
    profiles[0] ?? {
      id: activeProfileId,
      name: 'Workspace',
      color: null,
      isWork: false,
    };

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
    <div className={`shell${collapsed ? ' is-sidebar-collapsed' : ''}`}>
      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`}>
        <div className="sidebar-top">
          <div className="sidebar-brand-row" ref={profileWrapRef}>
            <button
              type="button"
              className={`sidebar-profile-btn${profileMenuOpen ? ' is-open' : ''}`}
              onClick={() => setProfileMenuOpen((open) => !open)}
              title={
                collapsed
                  ? `${currentProfile.name} (${currentProfile.isWork ? 'Trabajo' : 'Personal'})`
                  : 'Switch workspace profile'
              }
            >
              <span
                className="sidebar-profile-avatar"
                style={
                  currentProfile.color
                    ? { background: currentProfile.color, color: '#111318' }
                    : undefined
                }
              >
                {currentProfile.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="sidebar-profile-meta">
                <span className="sidebar-profile-name">{currentProfile.name}</span>
                <span className="sidebar-profile-kind">
                  {currentProfile.isWork ? 'Trabajo' : 'Personal'}
                </span>
              </span>
              <Icon
                name="chevron-down"
                width={12}
                height={12}
                className="sidebar-profile-chevron"
              />
            </button>

            {!collapsed && (
              <button
                type="button"
                className="icon-btn sidebar-collapse-btn"
                onClick={onToggleCollapse}
                title={`Collapse sidebar (${MOD_SYMBOL}B)`}
                aria-label="Collapse sidebar"
              >
                <Icon name="sidebar" width={14} height={14} />
              </button>
            )}

            {profileMenuOpen && (
              <div className="sidebar-profile-popover" role="menu">
                <div className="sidebar-profile-popover-head">Profiles</div>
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
                            background: profile.color ?? 'var(--accent)',
                          }}
                        />
                        <span className="sidebar-profile-option-text">
                          <strong>{profile.name}</strong>
                          <small>{profile.isWork ? 'Trabajo' : 'Personal'}</small>
                        </span>
                        {active && <span className="sidebar-profile-check">✓</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="sidebar-profile-popover-foot">
                  <Link
                    to="/settings"
                    className="sidebar-profile-manage"
                    onClick={() => setProfileMenuOpen(false)}
                  >
                    <Icon name="settings" width={13} height={13} />
                    Manage profiles
                  </Link>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sidebar-search-btn"
            onClick={onOpenPalette}
            title={`Search & commands (${MOD_SYMBOL}K)`}
          >
            <Icon name="search" width={14} height={14} />
            <span className="sidebar-search-label">Search or jump…</span>
            <kbd className="sidebar-search-kbd">{MOD_SYMBOL}K</kbd>
          </button>
        </div>

        <nav className="nav" aria-label="Main navigation">
          {navGroups.map((group) => (
            <div key={group.title} className="nav-group">
              <div className="nav-group-label">{group.title}</div>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={
                    collapsed
                      ? item.altShortcut
                        ? `${item.label} (Alt+${item.altShortcut})`
                        : item.label
                      : undefined
                  }
                  className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
                >
                  <span className="nav-icon">
                    <Icon name={item.icon} />
                  </span>
                  <span className="nav-text">{item.label}</span>
                  {item.altShortcut && (
                    <span className="nav-shortcut" aria-hidden="true">
                      ⌥{item.altShortcut}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-bottom-row">
            <NavLink
              to="/settings"
              title={collapsed ? 'Settings' : undefined}
              className={({ isActive }) =>
                `nav-link sidebar-settings-link${isActive ? ' is-active' : ''}`
              }
            >
              <span className="nav-icon">
                <Icon name="settings" />
              </span>
              <span className="nav-text">Settings</span>
            </NavLink>

            <div className="sidebar-utility-btns">
              <button
                type="button"
                className="icon-btn sidebar-util-btn"
                onClick={() => setMode(nextThemeMode(mode))}
                title={`Theme: ${themeLabel(mode)} (click to switch)`}
                aria-label={`Theme: ${themeLabel(mode)}`}
              >
                <Icon name={themeIcon(mode)} width={14} height={14} />
              </button>
              {collapsed ? (
                <button
                  type="button"
                  className="icon-btn sidebar-util-btn"
                  onClick={onToggleCollapse}
                  title={`Expand sidebar (${MOD_SYMBOL}B)`}
                  aria-label="Expand sidebar"
                >
                  <Icon name="sidebar" width={14} height={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn sidebar-util-btn"
                  onClick={onOpenShortcuts}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                >
                  <Icon name="keyboard" width={14} height={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>

      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  const navigate = useNavigate();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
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
        setProfiles(list);
        const current = list.find((profile) => profile.id === activeProfileId);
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
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [sidebarCollapsed]);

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

      if (mod && event.shiftKey && key === 'p') {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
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
        setChatOpen((open) => !open);
        return;
      }

      if (
        event.altKey &&
        !mod &&
        !event.shiftKey &&
        /^[1-9]$/.test(event.code.replace(/^Digit/, '')) &&
        !(event.target instanceof HTMLElement && event.target.closest('.terminal-host'))
      ) {
        const digit = event.code.replace(/^Digit/, '');
        const match = flatNavItems.find((item) => item.altShortcut === digit);
        if (match) {
          event.preventDefault();
          event.stopPropagation();
          navigate(match.to);
          return;
        }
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
  }, [navigate, paletteOpen]);

  return (
    <>
      <Shell
        collapsed={sidebarCollapsed}
        profiles={profiles}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      >
        <Suspense fallback={<p className="connection-empty">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/kubernetes" element={<Kubernetes />} />
            <Route path="/aws" element={<Aws />} />
            <Route path="/github" element={<Github />} />
            <Route path="/jira" element={<Jira />} />
            <Route path="/sql" element={<Sql />} />
            <Route path="/redis" element={<RedisPage />} />
            <Route path="/http" element={<Http />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/docker" element={<DockerPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
      <StatusBar
        onOpenPalette={() => setPaletteOpen(true)}
        onToggleChat={() => setChatOpen((open) => !open)}
        chatOpen={chatOpen}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
        onToggleChat={() => setChatOpen((open) => !open)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        profiles={profiles}
      />
      <OpenCodeChat open={chatOpen} onOpenChange={setChatOpen} />
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
    </>
  );
}
