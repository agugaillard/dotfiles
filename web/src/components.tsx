import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';

export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  icon?: IconName;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        {icon && (
          <span className="page-icon">
            <Icon name={icon} width={22} height={22} />
          </span>
        )}
        <div>
          <h1>{title}</h1>
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  hint,
  children,
  className = '',
}: {
  title?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`.trim()}>
      {(title || hint) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {hint && <span className="card-hint">{hint}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Meter({ value, label }: { value: number; label?: string }) {
  const level = value >= 85 ? 'danger' : value >= 65 ? 'warn' : 'ok';
  return (
    <div className="meter" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="meter-track">
        <div className={`meter-fill meter-${level}`} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <span className="meter-value">{label ?? `${value}%`}</span>
    </div>
  );
}

export function ComingSoon({ items }: { items: string[] }) {
  return (
    <ul className="roadmap">
      {items.map((item) => (
        <li key={item}>
          <span className="roadmap-mark">→</span>
          {item}
        </li>
      ))}
    </ul>
  );
}
