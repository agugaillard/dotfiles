import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { useI18n } from './lib/i18n';

export function CopyLinkButton({
  url,
  label,
}: {
  url: string;
  label?: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const labelText = label ?? t('Copy link', 'Copiar enlace');
  const copiedText = copied ? t('Copied', 'Copiado') : labelText;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard access can be denied by the browser
    }
  };

  return (
    <button
      className="icon-link copy-link-btn"
      type="button"
      onClick={() => void copy()}
      title={copiedText}
      aria-label={copiedText}
    >
      <Icon name={copied ? 'check' : 'copy'} width={14} height={14} />
    </button>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  icon,
  titleAction,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  icon?: IconName;
  titleAction?: ReactNode;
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
          <div className="page-title-row">
            <h1>{title}</h1>
            {titleAction}
          </div>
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

export function Skeleton({
  lines = 3,
  height = 14,
}: {
  lines?: number;
  height?: number;
}) {
  const { t } = useI18n();
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label={t('Loading', 'Cargando')}>
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className="skeleton-bar"
          style={{
            height,
            width: index === lines - 1 && lines > 1 ? '68%' : '100%',
          }}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && (
        <span className="empty-state-icon">
          <Icon name={icon} width={24} height={24} />
        </span>
      )}
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action && <div className="empty-state-action">{action}</div>}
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

export function ToggleButton({
  checked,
  onChange,
  label,
  disabled,
  title,
  className = '',
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={typeof label === 'string' ? label : undefined}
      title={title}
      disabled={disabled}
      className={`toggle-button${checked ? ' is-on' : ''}${
        className ? ` ${className}` : ''
      }`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-button-track" aria-hidden="true">
        <span className="toggle-button-knob" />
      </span>
      {label !== undefined && <span className="toggle-button-label">{label}</span>}
    </button>
  );
}
