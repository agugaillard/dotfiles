import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { Icon, type IconName } from './icons';
import CommandPalette from './CommandPalette';
import StatusBar from './StatusBar';
import { api } from './lib/api';
import { applyAccent, cacheAccent } from './lib/accent';
import { activeProfileId } from './lib/profile';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Jira from './pages/Jira';
import Settings from './pages/Settings';
import { profileStorageKey } from './lib/profile';

const TerminalPage = lazy(() => import('./pages/Terminal'));
const DockerPage = lazy(() => import('./pages/Docker'));
const Sql = lazy(() => import('./pages/Sql'));
const RedisPage = lazy(() => import('./pages/Redis'));
const Http = lazy(() => import('./pages/Http'));
const ServicesPage = lazy(() => import('./pages/Services'));
const Scratchpad = lazy(() => import('./pages/Scratchpad'));
const TasksPage = lazy(() => import('./pages/Tasks'));
const SIDEBAR_KEY = profileStorageKey('xj-sidebar-collapsed');

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
};

const navItems: NavItem[] = [
  { to: '/', label: 'Overview', icon: 'home', end: true },
  { to: '/terminal', label: 'Terminal', icon: 'terminal' },
  { to: '/docker', label: 'Docker', icon: 'docker' },
  { to: '/github', label: 'GitHub', icon: 'github' },
  { to: '/jira', label: 'Jira', icon: 'jira' },
  { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes' },
  { to: '/aws', label: 'AWS', icon: 'aws' },
  { to: '/sql', label: 'SQL', icon: 'database' },
  { to: '/redis', label: 'Redis', icon: 'redis' },
  { to: '/http', label: 'HTTP', icon: 'http' },
  { to: '/services', label: 'Services', icon: 'catalog' },
  { to: '/scratchpad', label: 'Scratchpad', icon: 'note' },
  { to: '/tasks', label: 'Tareas', icon: 'check' },
];

function Shell({
  children,
  collapsed,
}: {
  children: ReactNode;
  collapsed: boolean;
}) {
  return (
    <div className={`shell${collapsed ? ' is-sidebar-collapsed' : ''}`}>
      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`}>
        <nav className="nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              <span className="nav-icon">
                <Icon name={item.icon} />
              </span>
              <span className="nav-text">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <NavLink
            to="/settings"
            title={collapsed ? 'Settings' : undefined}
            className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
          >
            <span className="nav-icon">
              <Icon name="settings" />
            </span>
            <span className="nav-text">Settings</span>
          </NavLink>
        </div>
      </aside>

      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });
  const navigate = useNavigate();
  const location = useLocation();
  const previousLocation = useRef(
    location.pathname === '/terminal'
      ? '/'
      : `${location.pathname}${location.search}${location.hash}`,
  );

  // Remember the last non-terminal page so Ctrl+` can toggle back to it.
  useEffect(() => {
    if (location.pathname !== '/terminal') {
      previousLocation.current = `${location.pathname}${location.search}${location.hash}`;
    }
  }, [location]);

  // Keep the profile accent in sync with the server (it is cached for the
  // pre-flight paint in index.html).
  useEffect(() => {
    let alive = true;
    api.settings.profiles
      .list()
      .then((profiles) => {
        if (!alive) return;
        const current = profiles.find((profile) => profile.id === activeProfileId);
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
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === 'Backquote'
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (location.pathname === '/terminal') {
          navigate(previousLocation.current || '/');
        } else {
          navigate('/terminal');
        }
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'b'
      ) {
        event.preventDefault();
        event.stopPropagation();
        setSidebarCollapsed((value) => !value);
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === 'p'
      ) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'k' &&
        !(event.target instanceof HTMLElement && event.target.closest('.terminal-host'))
      ) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [navigate, location.pathname]);

  return (
    <>
      <Shell collapsed={sidebarCollapsed}>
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
            <Route path="/scratchpad" element={<Scratchpad />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/terminal" element={<TerminalPage />} />
            <Route path="/docker" element={<DockerPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
      <StatusBar />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  );
}
