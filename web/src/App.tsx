import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import CommandPalette from './CommandPalette';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Jira from './pages/Jira';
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
  { to: '/github', label: 'GitHub', icon: 'github' },
  { to: '/jira', label: 'Jira', icon: 'jira' },
  { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes' },
  { to: '/aws', label: 'AWS', icon: 'aws' },
  { to: '/sql', label: 'SQL', icon: 'database' },
  { to: '/http', label: 'HTTP', icon: 'http' },
  { to: '/scratchpad', label: 'Scratchpad', icon: 'note' },
];

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <nav className="nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              <span className="nav-icon">
                <Icon name={item.icon} />
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <NavLink
            to="/settings"
            className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
          >
            <span className="nav-icon">
              <Icon name="settings" />
            </span>
            Ajustes
          </NavLink>
        </div>
      </aside>

      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navigate = useNavigate();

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
      <Shell>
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
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </Shell>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </>
  );
}
