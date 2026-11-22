import type { ReactNode } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import Overview from './pages/Overview';
import Kubernetes from './pages/Kubernetes';
import Aws from './pages/Aws';
import Github from './pages/Github';
import Sql from './pages/Sql';
import System from './pages/System';

type NavItem = {
  to: string;
  label: string;
  icon: string;
  end?: boolean;
};

const navItems: NavItem[] = [
  { to: '/', label: 'Resumen', icon: '◈', end: true },
  { to: '/kubernetes', label: 'Kubernetes', icon: '⎈' },
  { to: '/aws', label: 'AWS', icon: '☁' },
  { to: '/github', label: 'GitHub', icon: '◉' },
  { to: '/sql', label: 'SQL', icon: '⌗' },
  { to: '/sistema', label: 'Sistema', icon: '▤' },
];

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">xj</span>
          <span className="brand-sub">dashboard</span>
        </div>

        <nav className="nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <span className="dot dot-live" />
          local
        </div>
      </aside>

      <main className="content">{children}</main>
    </div>
  );
}

export default function App() {
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/kubernetes" element={<Kubernetes />} />
        <Route path="/aws" element={<Aws />} />
        <Route path="/github" element={<Github />} />
        <Route path="/sql" element={<Sql />} />
        <Route path="/sistema" element={<System />} />
      </Routes>
    </Shell>
  );
}
