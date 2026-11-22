import type { ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Icon, type IconName } from './icons';
import { ThemeToggle, useTheme, type ThemeMode } from './theme';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Sql from './pages/Sql';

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

function Shell({
  children,
  themeMode,
  onThemeChange,
}: {
  children: ReactNode;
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

      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  const { mode, setMode } = useTheme();

  return (
    <Shell themeMode={mode} onThemeChange={setMode}>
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
