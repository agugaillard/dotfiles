import type { ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { ThemeToggle, useTheme, type ThemeMode } from './theme';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Sql from './pages/Sql';

type Section = 'overview' | 'kubernetes' | 'aws' | 'github' | 'sql';

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
};

const navItems: NavItem[] = [
  { to: '/', label: 'Resumen', icon: 'home', end: true },
  { to: '/kubernetes', label: 'Kubernetes', icon: 'kubernetes' },
  { to: '/aws', label: 'AWS', icon: 'cloud' },
  { to: '/github', label: 'GitHub', icon: 'github' },
  { to: '/sql', label: 'SQL', icon: 'database' },
];

function sectionFor(pathname: string): Section {
  if (pathname.startsWith('/kubernetes')) return 'kubernetes';
  if (pathname.startsWith('/aws')) return 'aws';
  if (pathname.startsWith('/github')) return 'github';
  if (pathname.startsWith('/sql')) return 'sql';
  return 'overview';
}

function Shell({
  children,
  section,
  themeMode,
  onThemeChange,
}: {
  children: ReactNode;
  section: Section;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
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

        <ThemeToggle mode={themeMode} onChange={onThemeChange} />

        <div className="sidebar-footer">
          <span className="dot dot-live" />
          Todo local
        </div>
      </aside>

      <main className="content" data-section={section}>
        {children}
      </main>
    </div>
  );
}

export default function App() {
  const location = useLocation();
  const { mode, setMode } = useTheme();

  return (
    <Shell section={sectionFor(location.pathname)} themeMode={mode} onThemeChange={setMode}>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/kubernetes" element={<Kubernetes />} />
        <Route path="/aws" element={<Aws />} />
        <Route path="/github" element={<Github />} />
        <Route path="/sql" element={<Sql />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
