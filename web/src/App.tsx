import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import CommandPalette from './CommandPalette';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Sql from './pages/Sql';
import Settings from './pages/Settings';

const TerminalPage = lazy(() => import('./pages/Terminal'));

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
  { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes' },
  { to: '/aws', label: 'AWS', icon: 'cloud' },
  { to: '/sql', label: 'SQL', icon: 'database' },
];

function Shell({
  children,
  onOpenPalette,
}: {
  children: ReactNode;
  onOpenPalette: () => void;
}) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">xj</span>
          <span className="brand-text">
            <strong>Dashboard</strong>
            <small>personal</small>
          </span>
        </div>

        <button
          className="palette-trigger"
          type="button"
          onClick={onOpenPalette}
          title="Buscar comandos (Ctrl+Shift+P)"
        >
          <span className="palette-trigger-icon">
            <Icon name="search" width={15} height={15} />
          </span>
          <span className="palette-trigger-label">Buscar</span>
          <kbd>Ctrl ⇧ P</kbd>
        </button>

        <p className="nav-label">Tu espacio</p>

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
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
  }, []);

  return (
    <>
      <Shell onOpenPalette={() => setPaletteOpen(true)}>
        <Suspense fallback={<p className="connection-empty">Cargando…</p>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/kubernetes" element={<Kubernetes />} />
            <Route path="/aws" element={<Aws />} />
            <Route path="/github" element={<Github />} />
            <Route path="/sql" element={<Sql />} />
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
