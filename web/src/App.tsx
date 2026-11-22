import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import CommandPalette from './CommandPalette';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Jira from './pages/Jira';
import Orca from './pages/Orca';
import Settings from './pages/Settings';

const TerminalPage = lazy(() => import('./pages/Terminal'));
const Sql = lazy(() => import('./pages/Sql'));
const Http = lazy(() => import('./pages/Http'));
const Scratchpad = lazy(() => import('./pages/Scratchpad'));

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
};

const navItems: NavItem[] = [
  { to: '/', label: 'Resumen', icon: 'home', end: true },
  { to: '/terminal', label: 'Terminal', icon: 'terminal' },
  { to: '/orca', label: 'Orca', icon: 'orca' },
  { to: '/github', label: 'GitHub', icon: 'github' },
  { to: '/jira', label: 'Jira', icon: 'jira' },
  { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes' },
  { to: '/aws', label: 'AWS', icon: 'aws' },
  { to: '/sql', label: 'SQL', icon: 'database' },
  { to: '/http', label: 'HTTP', icon: 'http' },
  { to: '/scratchpad', label: 'Scratchpad', icon: 'note' },
];

function Shell({
  children,
  collapsed,
  onToggle,
}: {
  children: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={`shell${collapsed ? ' is-sidebar-collapsed' : ''}`}>
      <aside className={`sidebar${collapsed ? ' is-collapsed' : ''}`}>
        <div className="sidebar-head">
          <button
            className="sidebar-toggle"
            type="button"
            onClick={onToggle}
            title={collapsed ? 'Mostrar menú' : 'Ocultar menú'}
            aria-label={collapsed ? 'Mostrar menú' : 'Ocultar menú'}
            aria-expanded={!collapsed}
          >
            <Icon name={collapsed ? 'chevron-right' : 'chevron-left'} />
          </button>
        </div>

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
            title={collapsed ? 'Ajustes' : undefined}
            className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
          >
            <span className="nav-icon">
              <Icon name="settings" />
            </span>
            <span className="nav-text">Ajustes</span>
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
      return localStorage.getItem('xj-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const navigate = useNavigate();

  useEffect(() => {
    try {
      localStorage.setItem('xj-sidebar-collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // sin localStorage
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
        navigate('/terminal');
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
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [navigate]);

  return (
    <>
      <Shell
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed((value) => !value)}
      >
        <Suspense fallback={<p className="connection-empty">Cargando…</p>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/kubernetes" element={<Kubernetes />} />
            <Route path="/aws" element={<Aws />} />
            <Route path="/github" element={<Github />} />
            <Route path="/jira" element={<Jira />} />
            <Route path="/sql" element={<Sql />} />
            <Route path="/http" element={<Http />} />
            <Route path="/scratchpad" element={<Scratchpad />} />
            <Route path="/terminal" element={<TerminalPage />} />
            <Route path="/orca" element={<Orca />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  );
}
