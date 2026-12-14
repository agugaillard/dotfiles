import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import { useTheme } from '../theme';
import { useUI } from '../ui';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { TerminalSession } from './Terminal';
import {
  api,
  formatAge,
  type DockerBulkAction,
  type DockerComposeProject,
  type DockerContainer,
  type DockerImage,
  type DockerMount,
  type DockerOverview,
  type DockerPort,
  type DockerStats,
  type DockerStatus,
  type DockerVolume,
} from '../lib/api';

type DockerTab = 'containers' | 'compose' | 'images' | 'volumes';
type ContainerAction = 'start' | 'stop' | 'restart';
type ComposeAction = 'start' | 'stop' | 'restart' | 'up' | 'down';
type DetailTab = 'logs' | 'details';
type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

const CACHE_STATUS_KEY = 'docker:status';
const CACHE_OVERVIEW_KEY = 'docker:overview';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest('.terminal-host')) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function emptyStatus(error?: string): DockerStatus {
  return {
    available: false,
    running: false,
    version: null,
    composeVersion: null,
    context: null,
    host: null,
    rootDir: null,
    containers: 0,
    runningContainers: 0,
    images: 0,
    volumes: 0,
    ...(error ? { error } : {}),
  };
}

function pastTense(
  action: ContainerAction | ComposeAction,
  t: I18nContextValue['t'],
): string {
  if (action === 'start') return t('started', 'iniciado');
  if (action === 'stop') return t('stopped', 'detenido');
  if (action === 'restart') return t('restarted', 'reiniciado');
  if (action === 'up') return t('started', 'iniciado');
  return t('stopped and removed', 'detenido y eliminado');
}

function containerTone(container: DockerContainer): Tone {
  if (container.health === 'unhealthy') return 'bad';
  if (container.state === 'running') return container.health === 'starting' ? 'warn' : 'ok';
  if (container.state === 'paused' || container.state === 'restarting') return 'warn';
  if (container.state === 'dead') return 'bad';
  return 'neutral';
}

function containerStateLabel(state: string, t: I18nContextValue['t']): string {
  if (state === 'running') return t('Running', 'En ejecución');
  if (state === 'exited') return t('Exited', 'Detenido');
  if (state === 'created') return t('Created', 'Creado');
  if (state === 'paused') return t('Paused', 'Pausado');
  if (state === 'restarting') return t('Restarting', 'Reiniciando');
  if (state === 'dead') return t('Dead', 'Caído');
  return state;
}

function healthTone(health: string): Tone {
  if (health === 'healthy') return 'ok';
  if (health === 'unhealthy') return 'bad';
  return 'warn';
}

function healthLabel(health: string, t: I18nContextValue['t']): string {
  if (health === 'healthy') return t('Healthy', 'Saludable');
  if (health === 'unhealthy') return t('Unhealthy', 'Con errores');
  if (health === 'starting') return t('Starting', 'Iniciando');
  return health;
}

function projectTone(state: 'running' | 'partial' | 'stopped'): Tone {
  if (state === 'running') return 'ok';
  if (state === 'partial') return 'warn';
  return 'neutral';
}

function projectStateLabel(
  state: 'running' | 'partial' | 'stopped',
  t: I18nContextValue['t'],
): string {
  if (state === 'running') return t('Running', 'En ejecución');
  if (state === 'partial') return t('Partial', 'Parcial');
  return t('Stopped', 'Detenido');
}

function ageFrom(value: string | null): string {
  if (!value) return '—';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function portLabel(port: DockerPort): string {
  if (port.publicPort) {
    const prefix = port.hostIp && port.hostIp !== '0.0.0.0' && port.hostIp !== '::'
      ? `${port.hostIp}:`
      : '';
    return `${prefix}${port.publicPort}→${port.privatePort}${port.type !== 'tcp' ? `/${port.type}` : ''}`;
  }
  return `${port.privatePort}/${port.type}`;
}

function fullPortLabel(port: DockerPort): string {
  if (port.publicPort) {
    return `${port.hostIp ?? '0.0.0.0'}:${port.publicPort}→${port.privatePort}/${port.type}`;
  }
  return `${port.privatePort}/${port.type}`;
}

function compactMemoryUsage(usage: string | null | undefined): string {
  if (!usage) return '—';
  return usage.split('/')[0]?.trim() || usage;
}

function splitEnv(value: string): { key: string; value: string } {
  const index = value.indexOf('=');
  if (index === -1) return { key: value, value: '' };
  return { key: value.slice(0, index), value: value.slice(index + 1) };
}

function imageKey(image: DockerImage): string {
  return `${image.id}:${image.repository}:${image.tag}`;
}

function imageReference(image: DockerImage): string {
  return image.repository !== '<none>' && image.tag !== '<none>'
    ? `${image.repository}:${image.tag}`
    : image.id;
}

function shortImageId(id: string): string {
  return id.replace(/^sha256:/, '').slice(0, 12);
}

function labelEntries(labels: Record<string, string>): [string, string][] {
  return Object.entries(labels);
}

function labelText(labels: Record<string, string>): string {
  const entries = Object.entries(labels).map(([key, value]) => (value ? `${key}=${value}` : key));
  return entries.length > 0 ? entries.join(', ') : '';
}

function CopyTextButton({
  text,
  label,
  className = 'dk-icon-action',
}: {
  text: string;
  label: string;
  className?: string;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard can be unavailable in restricted contexts
    }
  };

  return (
    <button
      type="button"
      className={`${className}${copied ? ' is-copied' : ''}`}
      onClick={(event) => {
        event.stopPropagation();
        void copy();
      }}
      title={copied ? t('Copied', 'Copiado') : label}
      aria-label={copied ? t('Copied', 'Copiado') : label}
    >
      <Icon name={copied ? 'check' : 'copy'} width={13} height={13} />
    </button>
  );
}

function SelectAllCheckbox({
  checked,
  indeterminate,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  indeterminate: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="dk-checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      disabled={disabled}
    />
  );
}

function SetupHelp({
  error,
  loading,
  onRetry,
}: {
  error?: string;
  loading: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="dk-setup-wrap">
      <div className="dk-setup-card">
        <div className="dk-setup-icon">
          <Icon name="docker" width={22} height={22} />
        </div>
        <div className="dk-setup-body">
          <h2>{t('Docker is not reachable', 'No se puede acceder a Docker')}</h2>
          <p className="muted-block">
            {t(
              'The dashboard talks to the local daemon through the Docker CLI. Docker Compose is optional; containers, images, and volumes still work without it.',
              'El panel se comunica con el daemon local mediante la CLI de Docker. Docker Compose es opcional; los contenedores, imágenes y volúmenes funcionan sin él.',
            )}
          </p>
          <ol className="dk-setup-steps">
            <li>
              {t(
                'Make sure Docker Desktop, Colima, OrbStack, or the Docker daemon is running.',
                'Asegúrate de que Docker Desktop, Colima, OrbStack o el daemon de Docker esté en ejecución.',
              )}
            </li>
            <li>
              {t('Verify your user can access the daemon socket and that the', 'Comprueba que tu usuario pueda acceder al socket del daemon y que el binario')}{' '}
              <code>docker</code>{' '}
              {t('binary is on', 'esté en')} <code>PATH</code>.
            </li>
          </ol>
          <div className="dk-setup-actions">
            <button
              type="button"
              className={`btn btn-primary dk-refresh-btn${loading ? ' is-loading' : ''}`}
              onClick={onRetry}
              disabled={loading}
            >
              <Icon name="refresh" width={13} height={13} />
              <span>{loading ? t('Checking…', 'Comprobando…') : t('Retry connection', 'Reintentar conexión')}</span>
            </button>
          </div>
        </div>
      </div>
      {error && <div className="alert mt">{error}</div>}
    </div>
  );
}

function DetailRow({
  label,
  value,
  copyable = false,
}: {
  label: string;
  value: string;
  copyable?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="dk-kv-row">
      <span className="dk-kv-key mono">{label}</span>
      <div className="dk-kv-val-wrap">
        <code className="dk-kv-val">{value || '—'}</code>
        {copyable && value && (
          <CopyTextButton
            text={value}
            label={t('Copy value', 'Copiar valor')}
            className="dk-kv-copy"
          />
        )}
      </div>
    </div>
  );
}

function MountList({ mounts }: { mounts: DockerMount[] }) {
  const { t } = useI18n();
  if (mounts.length === 0) {
    return <p className="muted dk-detail-empty">{t('No mounts.', 'Sin montajes.')}</p>;
  }
  return (
    <div className="dk-kv-surface">
      {mounts.map((mount, index) => (
        <div key={`${mount.destination}-${index}`} className="dk-mount-row">
          <div className="dk-mount-top">
            <span className="dk-tag dk-tag-subtle mono">{mount.type}</span>
            <span className="dk-tag dk-tag-muted mono">{mount.readWrite ? 'rw' : 'ro'}</span>
            {mount.name && <span className="dk-mount-name mono">{mount.name}</span>}
          </div>
          <div className="dk-mount-paths mono">
            <span className="dim" title={mount.source}>
              {mount.source}
            </span>
            <span className="dk-mount-arrow" aria-hidden="true">→</span>
            <span title={mount.destination}>{mount.destination}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function ContainerRow({
  container,
  stats,
  selected,
  focused,
  acting,
  terminalEnabled,
  onToggleSelect,
  onFocus,
  onOpenLogs,
  onOpenShell,
  onAction,
  onDelete,
  onFilterProject,
}: {
  container: DockerContainer;
  stats: DockerStats | undefined;
  selected: boolean;
  focused: boolean;
  acting: string | null;
  terminalEnabled: boolean | null;
  onToggleSelect: () => void;
  onFocus: () => void;
  onOpenLogs: () => void;
  onOpenShell: () => void;
  onAction: (action: ContainerAction) => void;
  onDelete: () => void;
  onFilterProject: (project: string) => void;
}) {
  const { t } = useI18n();
  const isRunning = container.state === 'running';
  const tone = containerTone(container);
  const isUnhealthy = container.health === 'unhealthy' || container.state === 'dead';
  const isPulsing = container.state === 'restarting' || container.health === 'starting';
  const busy = Boolean(acting);
  const restartingThis = acting === `${container.id}:restart`;
  const deletingThis = acting === `delete:${container.id}`;

  const rowClasses = [
    'dk-row',
    'dk-container-row',
    !isRunning ? 'is-stopped' : '',
    isUnhealthy ? 'is-unhealthy' : '',
    selected ? 'is-selected' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const visiblePorts = container.ports.slice(0, 2);
  const hiddenPorts = Math.max(0, container.ports.length - visiblePorts.length);
  const ageTimestamp = isRunning ? container.startedAt : container.createdAt;
  const cpuVal = stats?.cpuPercent;
  const memPct = stats?.memoryPercent;
  const hasStats =
    isRunning &&
    ((cpuVal !== null && cpuVal !== undefined) || Boolean(stats?.memoryUsage));

  return (
    <div
      className={rowClasses}
      role="listitem"
      data-container-id={container.id}
      onMouseEnter={onFocus}
      onClick={onOpenLogs}
    >
      <div
        className="dk-row-check"
        onClick={(event) => event.stopPropagation()}
      >
        <input
          type="checkbox"
          className="dk-checkbox"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={t('Select {name}', 'Seleccionar {name}', { name: container.name })}
        />
      </div>

      <div className={`dk-row-icon tone-${tone}`} aria-hidden="true">
        <Icon
          name={isUnhealthy ? 'x-circle' : 'box'}
          width={15}
          height={15}
        />
      </div>

      <div className="dk-row-main">
        <div className="dk-row-title-line">
          <button
            type="button"
            className="dk-row-title dk-row-title-btn mono"
            onClick={(event) => {
              event.stopPropagation();
              onOpenLogs();
            }}
            title={container.name}
          >
            {container.name}
          </button>

          <div className="dk-inline-tags">
            {container.health ? (
              <span
                className={`dk-signal-pill tone-${healthTone(container.health)}`}
                title={`${containerStateLabel(container.state, t)} · ${healthLabel(container.health, t)}`}
              >
                {container.health === 'healthy' ? (
                  <Icon name="check-circle" width={11} height={11} />
                ) : container.health === 'unhealthy' ? (
                  <Icon name="x-circle" width={11} height={11} />
                ) : (
                  <span className="dk-status-dot tone-warn is-pulse" />
                )}
                <span>{healthLabel(container.health, t)}</span>
              </span>
            ) : (
              <span className={`dk-signal-pill tone-${tone}`}>
                <span className={`dk-status-dot tone-${tone}${isPulsing ? ' is-pulse' : ''}`} />
                <span>{containerStateLabel(container.state, t)}</span>
              </span>
            )}
          </div>
        </div>

        <div className="dk-row-meta-line">
          <span className="dk-meta-image mono" title={container.image}>
            {container.image}
          </span>
          <span className="dk-meta-sep" aria-hidden="true">·</span>
          {container.composeProject ? (
            <button
              type="button"
              className="dk-tag dk-tag-compose mono"
              onClick={(event) => {
                event.stopPropagation();
                onFilterProject(container.composeProject!);
              }}
              title={t('Filter by Compose project {name}', 'Filtrar por proyecto de Compose {name}', {
                name: container.composeProject,
              })}
            >
              <Icon name="catalog" width={10} height={10} />
              <span>
                {container.composeProject}
                {container.composeService ? ` / ${container.composeService}` : ''}
              </span>
            </button>
          ) : (
            <span className="dk-meta-id mono" title={container.id}>
              {container.id.slice(0, 12)}
            </span>
          )}
          {visiblePorts.length > 0 && (
            <>
              <span className="dk-meta-sep" aria-hidden="true">·</span>
              <span
                className="dk-ports-inline"
                title={container.ports.map(fullPortLabel).join('\n')}
              >
                {visiblePorts.map((port, idx) => (
                  <span key={`${fullPortLabel(port)}-${idx}`} className="dk-port-chip mono">
                    {portLabel(port)}
                  </span>
                ))}
                {hiddenPorts > 0 && (
                  <span className="dk-port-more mono">+{hiddenPorts}</span>
                )}
              </span>
            </>
          )}
          <span className="dk-meta-sep" aria-hidden="true">·</span>
          <span
            className="dk-meta-time mono"
            title={
              ageTimestamp
                ? `${isRunning ? t('Started', 'Iniciado') : t('Created', 'Creado')}: ${new Date(ageTimestamp).toLocaleString()}`
                : undefined
            }
          >
            {ageFrom(ageTimestamp)}
          </span>
        </div>
      </div>

      <div className="dk-row-signals">
        {hasStats && (
          <div className="dk-metrics-group">
            {cpuVal !== null && cpuVal !== undefined && (
              <span
                className={`dk-metric-pill mono${cpuVal >= 80 ? ' tone-warn' : ''}`}
                title={t('CPU usage', 'Uso de CPU')}
              >
                <span className="dk-metric-label">CPU</span>
                <span className="dk-metric-val">{cpuVal.toFixed(1)}%</span>
              </span>
            )}
            {stats?.memoryUsage && (
              <span
                className={`dk-metric-pill mono${memPct !== null && memPct !== undefined && memPct >= 85 ? ' tone-warn' : ''}`}
                title={
                  memPct !== null && memPct !== undefined
                    ? `${stats.memoryUsage} (${memPct.toFixed(1)}%)`
                    : stats.memoryUsage
                }
              >
                <span className="dk-metric-label">MEM</span>
                <span className="dk-metric-val">{compactMemoryUsage(stats.memoryUsage)}</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div
        className="dk-row-actions"
        onClick={(event) => event.stopPropagation()}
      >
        {isRunning ? (
          <>
            <button
              type="button"
              className="dk-icon-action"
              disabled={busy || terminalEnabled === false}
              onClick={onOpenShell}
              title={
                terminalEnabled === false
                  ? t('Terminal is disabled on the backend', 'La terminal está deshabilitada en el backend')
                  : t('Open shell', 'Abrir terminal')
              }
              aria-label={t('Open shell in {name}', 'Abrir terminal en {name}', {
                name: container.name,
              })}
            >
              <Icon name="terminal" width={13} height={13} />
            </button>
            <button
              type="button"
              className={`dk-icon-action${restartingThis ? ' is-loading' : ''}`}
              disabled={busy}
              onClick={() => onAction('restart')}
              title={t('Restart container', 'Reiniciar contenedor')}
              aria-label={t('Restart {name}', 'Reiniciar {name}', { name: container.name })}
            >
              <Icon name="refresh" width={13} height={13} />
            </button>
            <button
              type="button"
              className="dk-icon-action is-warn"
              disabled={busy}
              onClick={() => onAction('stop')}
              title={t('Stop container', 'Detener contenedor')}
              aria-label={t('Stop {name}', 'Detener {name}', { name: container.name })}
            >
              <Icon name="stop" width={11} height={11} />
            </button>
          </>
        ) : (
          <button
            type="button"
            className="dk-icon-action is-ok"
            disabled={busy}
            onClick={() => onAction('start')}
            title={t('Start container', 'Iniciar contenedor')}
            aria-label={t('Start {name}', 'Iniciar {name}', { name: container.name })}
          >
            <Icon name="play" width={12} height={12} />
          </button>
        )}

        <button
          type="button"
          className="dk-icon-action is-danger"
          disabled={busy || deletingThis}
          onClick={onDelete}
          title={t('Delete container', 'Eliminar contenedor')}
          aria-label={t('Delete {name}', 'Eliminar {name}', { name: container.name })}
        >
          <Icon name="trash" width={13} height={13} />
        </button>

        <button
          type="button"
          className="dk-row-open-btn"
          onClick={onOpenLogs}
          title={t('Open logs and container details', 'Abrir logs y detalles del contenedor')}
        >
          <span>{t('Logs', 'Logs')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function ImageRow({
  image,
  selected,
  acting,
  onToggleSelect,
  onDelete,
}: {
  image: DockerImage;
  selected: boolean;
  acting: string | null;
  onToggleSelect: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const isDangling = image.repository === '<none>';
  const inUse = image.containers > 0;
  const reference = imageReference(image);
  const shortId = shortImageId(image.id);

  return (
    <div className={`dk-row dk-image-row${selected ? ' is-selected' : ''}${isDangling ? ' is-dangling' : ''}`} role="listitem">
      <div className="dk-row-check">
        <input
          type="checkbox"
          className="dk-checkbox"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={t('Select {name}', 'Seleccionar {name}', { name: reference })}
        />
      </div>

      <div
        className={`dk-row-icon ${
          inUse ? 'tone-ok' : isDangling ? 'is-dashed' : 'tone-neutral'
        }`}
        aria-hidden="true"
      >
        <Icon name="layers" width={15} height={15} />
      </div>

      <div className="dk-row-main">
        <div className="dk-row-title-line">
          <span className="dk-row-title mono" title={reference}>
            {isDangling ? t('(dangling)', '(sin etiqueta)') : image.repository}
          </span>
          <div className="dk-inline-tags">
            {!isDangling && image.tag !== '<none>' && (
              <span className="dk-tag dk-tag-mono mono">{image.tag}</span>
            )}
            {isDangling && (
              <span className="dk-tag dk-tag-muted">{t('Dangling', 'Huérfana')}</span>
            )}
          </div>
        </div>
        <div className="dk-row-meta-line">
          <span className="dk-meta-id mono" title={image.digest ?? image.id}>
            {shortId}
          </span>
          {image.createdSince && (
            <>
              <span className="dk-meta-sep" aria-hidden="true">·</span>
              <span className="dk-meta-time mono" title={image.createdAt || undefined}>
                {image.createdSince}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="dk-row-signals">
        <span className="dk-signal-pill mono">{image.size}</span>
        <span className={`dk-signal-pill ${inUse ? 'tone-ok' : 'tone-neutral'}`}>
          {inUse
            ? image.containers === 1
              ? t('{count} container', '{count} contenedor', { count: image.containers })
              : t('{count} containers', '{count} contenedores', { count: image.containers })
            : t('Unused', 'Sin usar')}
        </span>
      </div>

      <div className="dk-row-actions">
        <CopyTextButton
          text={reference}
          label={t('Copy image reference', 'Copiar referencia de imagen')}
        />
        <button
          type="button"
          className="dk-icon-action is-danger"
          disabled={Boolean(acting)}
          onClick={onDelete}
          title={t('Delete image', 'Eliminar imagen')}
          aria-label={t('Delete {name}', 'Eliminar {name}', { name: reference })}
        >
          <Icon name="trash" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function VolumeRow({
  volume,
  selected,
  acting,
  onToggleSelect,
  onDelete,
}: {
  volume: DockerVolume;
  selected: boolean;
  acting: string | null;
  onToggleSelect: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const inUse = volume.containers > 0;
  const labels = labelEntries(volume.labels);
  const fullLabels = labelText(volume.labels);

  return (
    <div className={`dk-row dk-volume-row${selected ? ' is-selected' : ''}`} role="listitem">
      <div className="dk-row-check">
        <input
          type="checkbox"
          className="dk-checkbox"
          checked={selected}
          onChange={onToggleSelect}
          aria-label={t('Select {name}', 'Seleccionar {name}', { name: volume.name })}
        />
      </div>

      <div className={`dk-row-icon ${inUse ? 'tone-ok' : 'tone-neutral'}`} aria-hidden="true">
        <Icon name="database" width={15} height={15} />
      </div>

      <div className="dk-row-main">
        <div className="dk-row-title-line">
          <span className="dk-row-title mono" title={volume.name}>
            {volume.name}
          </span>
          <div className="dk-inline-tags">
            <span className="dk-tag dk-tag-subtle mono" title={`${volume.driver} · ${volume.scope}`}>
              {volume.driver}
            </span>
          </div>
        </div>
        <div className="dk-row-meta-line">
          <span className="dk-meta-path mono" title={volume.mountpoint || undefined}>
            {volume.mountpoint || '—'}
          </span>
          {labels.length > 0 && (
            <>
              <span className="dk-meta-sep" aria-hidden="true">·</span>
              <span className="dk-meta-labels" title={fullLabels}>
                {labels.length === 1
                  ? t('{count} label', '{count} etiqueta', { count: labels.length })
                  : t('{count} labels', '{count} etiquetas', { count: labels.length })}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="dk-row-signals">
        <span className={`dk-signal-pill ${inUse ? 'tone-ok' : 'tone-neutral'}`}>
          {inUse
            ? volume.containers === 1
              ? t('{count} container', '{count} contenedor', { count: volume.containers })
              : t('{count} containers', '{count} contenedores', { count: volume.containers })
            : t('Unused', 'Sin usar')}
        </span>
      </div>

      <div className="dk-row-actions">
        <CopyTextButton
          text={volume.name}
          label={t('Copy volume name', 'Copiar nombre del volumen')}
        />
        <button
          type="button"
          className="dk-icon-action is-danger"
          disabled={Boolean(acting)}
          onClick={onDelete}
          title={t('Delete volume', 'Eliminar volumen')}
          aria-label={t('Delete {name}', 'Eliminar {name}', { name: volume.name })}
        >
          <Icon name="trash" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function ComposeProjectBlock({
  project,
  composeAvailable,
  acting,
  onAction,
  onViewContainers,
}: {
  project: DockerComposeProject;
  composeAvailable: boolean;
  acting: string | null;
  onAction: (action: ComposeAction, service?: string) => void;
  onViewContainers: () => void;
}) {
  const { t } = useI18n();
  const tone = projectTone(project.state);
  const busy = Boolean(acting);
  const disabled = busy || !composeAvailable;

  return (
    <section className={`dk-surface dk-compose-card tone-${tone}`}>
      <div className="dk-compose-head">
        <div className="dk-compose-head-left">
          <div className={`dk-row-icon tone-${tone}`} aria-hidden="true">
            <Icon name="catalog" width={15} height={15} />
          </div>
          <div className="dk-row-main">
            <div className="dk-row-title-line">
              <span className="dk-row-title mono">{project.name}</span>
              <span className={`dk-signal-pill tone-${tone}`}>
                <span className={`dk-status-dot tone-${tone}`} />
                <span>{projectStateLabel(project.state, t)}</span>
              </span>
            </div>
            <div className="dk-row-meta-line">
              <span className="dk-tag dk-tag-subtle mono">
                {project.running}/{project.containers}{' '}
                {project.containers === 1 ? t('container', 'contenedor') : t('containers', 'contenedores')}
              </span>
              <span
                className="dk-folder-path"
                title={project.configFiles.length > 0 ? project.configFiles.join('\n') : undefined}
              >
                <Icon name="folder" width={12} height={12} />
                <span className="dk-meta-path mono">
                  {project.workingDir ??
                    project.configFiles[0] ??
                    t('working directory unavailable', 'directorio de trabajo no disponible')}
                </span>
              </span>
            </div>
          </div>
        </div>

        <div className="dk-compose-actions">
          {project.containers > 0 && (
            <button
              type="button"
              className="dk-row-open-btn"
              onClick={onViewContainers}
              title={t('Show containers in this project', 'Ver contenedores de este proyecto')}
            >
              <span>{t('Containers', 'Contenedores')}</span>
              <Icon name="chevron-right" width={13} height={13} />
            </button>
          )}
          <div className="dk-action-group">
            <button
              type="button"
              className="dk-mini-btn is-ok"
              disabled={disabled}
              onClick={() => onAction('up')}
              title={
                composeAvailable
                  ? t('Start or recreate Compose project', 'Levantar o recrear proyecto de Compose')
                  : t('Docker Compose is not installed', 'Docker Compose no está instalado')
              }
            >
              <Icon name="play" width={11} height={11} />
              <span>{t('Up', 'Levantar')}</span>
            </button>
            <button
              type="button"
              className="dk-mini-btn"
              disabled={disabled || project.running === 0}
              onClick={() => onAction('restart')}
            >
              <Icon name="refresh" width={11} height={11} />
              <span>{t('Restart', 'Reiniciar')}</span>
            </button>
            <button
              type="button"
              className="dk-mini-btn is-warn"
              disabled={disabled || project.running === 0}
              onClick={() => onAction('stop')}
            >
              <Icon name="stop" width={10} height={10} />
              <span>{t('Stop', 'Detener')}</span>
            </button>
            <button
              type="button"
              className="dk-mini-btn is-danger"
              disabled={disabled}
              onClick={() => onAction('down')}
            >
              <Icon name="trash" width={11} height={11} />
              <span>{t('Down', 'Bajar')}</span>
            </button>
          </div>
        </div>
      </div>

      {project.services.length > 0 ? (
        <div className="dk-compose-services" role="list">
          {project.services.map((service) => {
            const sTone = projectTone(service.state);
            return (
              <div key={service.name} className="dk-compose-service-row" role="listitem">
                <div className="dk-compose-service-left">
                  <span className={`dk-status-dot tone-${sTone}`} />
                  <span className="dk-compose-service-name mono">{service.name}</span>
                  <span className="dk-tag dk-tag-subtle mono">
                    {service.running}/{service.containers}
                  </span>
                </div>

                <div className="dk-compose-service-right">
                  <span className={`dk-signal-pill tone-${sTone}`}>
                    {projectStateLabel(service.state, t)}
                  </span>

                  <div className="dk-row-actions">
                    {service.running < service.containers && (
                      <button
                        type="button"
                        className="dk-icon-action is-ok"
                        disabled={disabled}
                        onClick={() => onAction('start', service.name)}
                        title={t('Start {name}', 'Iniciar {name}', { name: service.name })}
                        aria-label={t('Start {name}', 'Iniciar {name}', { name: service.name })}
                      >
                        <Icon name="play" width={12} height={12} />
                      </button>
                    )}
                    {service.running > 0 && (
                      <>
                        <button
                          type="button"
                          className="dk-icon-action"
                          disabled={disabled}
                          onClick={() => onAction('restart', service.name)}
                          title={t('Restart {name}', 'Reiniciar {name}', { name: service.name })}
                          aria-label={t('Restart {name}', 'Reiniciar {name}', { name: service.name })}
                        >
                          <Icon name="refresh" width={12} height={12} />
                        </button>
                        <button
                          type="button"
                          className="dk-icon-action is-warn"
                          disabled={disabled}
                          onClick={() => onAction('stop', service.name)}
                          title={t('Stop {name}', 'Detener {name}', { name: service.name })}
                          aria-label={t('Stop {name}', 'Detener {name}', { name: service.name })}
                        >
                          <Icon name="stop" width={10} height={10} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="dk-compose-empty">
          {t(
            'No containers created yet. Use Up to start the project.',
            'Todavía no hay contenedores creados. Usa Levantar para iniciar el proyecto.',
          )}
        </div>
      )}
    </section>
  );
}

export default function DockerPage() {
  const ui = useUI();
  const { resolved } = useTheme();
  const { t, locale } = useI18n();

  const initialStatus = readQueryCache<DockerStatus>(CACHE_STATUS_KEY);
  const initialOverview = readQueryCache<DockerOverview>(CACHE_OVERVIEW_KEY);

  const [status, setStatus] = useState<DockerStatus | null>(initialStatus?.data ?? null);
  const [statusLoading, setStatusLoading] = useState(!initialStatus);
  const [overview, setOverview] = useState<DockerOverview | null>(initialOverview?.data ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(
    initialOverview ? new Date(initialOverview.updatedAt) : null,
  );

  const [tab, setTab] = useState<DockerTab>('containers');
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');

  const [acting, setActing] = useState<string | null>(null);
  const [focusedContainerId, setFocusedContainerId] = useState<string | null>(null);
  const [selectedContainers, setSelectedContainers] = useState<Set<string>>(new Set());
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set());
  const [selectedVolumes, setSelectedVolumes] = useState<Set<string>>(new Set());

  const [logContainerId, setLogContainerId] = useState<string | null>(null);
  const [logContainerFallback, setLogContainerFallback] = useState<DockerContainer | null>(null);
  const [shellContainerId, setShellContainerId] = useState<string | null>(null);
  const [shellContainerFallback, setShellContainerFallback] = useState<DockerContainer | null>(null);
  const [terminalEnabled, setTerminalEnabled] = useState<boolean | null>(null);

  const [detailTab, setDetailTab] = useState<DetailTab>('logs');
  const [logTail, setLogTail] = useState(200);
  const [logs, setLogs] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logFilter, setLogFilter] = useState('');
  const [logWrap, setLogWrap] = useState(true);
  const [envFilter, setEnvFilter] = useState('');
  const [copiedLogs, setCopiedLogs] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);

  const loadStatus = useCallback(
    async (silent = false) => {
      if (!silent) setStatusLoading(true);
      try {
        const data = await api.docker.status();
        setStatus(data);
        writeQueryCache(CACHE_STATUS_KEY, data);
      } catch (err) {
        setStatus(
          emptyStatus(
            err instanceof Error
              ? err.message
              : t('Could not query Docker', 'No se pudo consultar Docker'),
          ),
        );
      } finally {
        if (!silent) setStatusLoading(false);
      }
    },
    [t],
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.docker.overview();
      setOverview(data);
      writeQueryCache(CACHE_OVERVIEW_KEY, data);
      setError(null);
      setLastUpdated(new Date());

      // Keep selections consistent with remaining resources
      const containerIds = new Set(data.containers.map((c) => c.id));
      const imageKeys = new Set(data.images.map(imageKey));
      const volumeNames = new Set(data.volumes.map((v) => v.name));
      setSelectedContainers((curr) => {
        const next = new Set([...curr].filter((id) => containerIds.has(id)));
        return next.size === curr.size ? curr : next;
      });
      setSelectedImages((curr) => {
        const next = new Set([...curr].filter((key) => imageKeys.has(key)));
        return next.size === curr.size ? curr : next;
      });
      setSelectedVolumes((curr) => {
        const next = new Set([...curr].filter((name) => volumeNames.has(name)));
        return next.size === curr.size ? curr : next;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not read Docker', 'No se pudo leer Docker'),
      );
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  }, [loadStatus, t]);

  useEffect(() => {
    void loadStatus(Boolean(readQueryCache<DockerStatus>(CACHE_STATUS_KEY)));
  }, [loadStatus]);

  useEffect(() => {
    let alive = true;
    api.terminal
      .status()
      .then((info) => {
        if (alive) setTerminalEnabled(info.enabled);
      })
      .catch(() => {
        if (alive) setTerminalEnabled(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!status?.available) return;
    void loadOverview();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadOverview();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [status?.available, loadOverview]);

  useEffect(() => {
    if (!status?.available) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [status?.available, loadStatus]);

  const containers = overview?.containers ?? [];
  const projects = overview?.projects ?? [];
  const images = overview?.images ?? [];
  const volumes = overview?.volumes ?? [];
  const statsMap = overview?.stats ?? {};

  const logContainer = useMemo(() => {
    if (!logContainerId) return null;
    return containers.find((c) => c.id === logContainerId) ?? logContainerFallback;
  }, [containers, logContainerId, logContainerFallback]);

  const shellContainer = useMemo(() => {
    if (!shellContainerId) return null;
    return containers.find((c) => c.id === shellContainerId) ?? shellContainerFallback;
  }, [containers, shellContainerId, shellContainerFallback]);

  const closeLogDrawer = useCallback(() => {
    setLogContainerId(null);
    setLogContainerFallback(null);
  }, []);

  const closeShellDrawer = useCallback(() => {
    setShellContainerId(null);
    setShellContainerFallback(null);
  }, []);

  useEffect(() => {
    if (!logContainer && !shellContainer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeLogDrawer();
        closeShellDrawer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logContainer, shellContainer, closeLogDrawer, closeShellDrawer]);

  const loadLogs = useCallback(
    async (containerId: string, tail = logTail) => {
      setLogsLoading(true);
      setLogsError(null);
      try {
        const data = await api.docker.logs(containerId, tail);
        setLogs(data.logs);
      } catch (err) {
        setLogs('');
        setLogsError(
          err instanceof Error
            ? err.message
            : t('Could not read logs', 'No se pudieron leer los logs'),
        );
      } finally {
        setLogsLoading(false);
      }
    },
    [logTail, t],
  );

  useEffect(() => {
    if (logContainerId && detailTab === 'logs') {
      void loadLogs(logContainerId, logTail);
    }
  }, [logContainerId, logTail, detailTab, loadLogs]);

  const openContainer = useCallback((container: DockerContainer) => {
    setShellContainerId(null);
    setShellContainerFallback(null);
    setLogContainerId(container.id);
    setLogContainerFallback(container);
    setDetailTab('logs');
    setLogs('');
    setLogsError(null);
    setLogFilter('');
    setEnvFilter('');
    setCopiedLogs(false);
  }, []);

  const openShell = useCallback((container: DockerContainer) => {
    setLogContainerId(null);
    setLogContainerFallback(null);
    setShellContainerId(container.id);
    setShellContainerFallback(container);
  }, []);

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(filteredLogText);
      setCopiedLogs(true);
      ui.toast(t('Logs copied', 'Logs copiados'), 'ok');
      window.setTimeout(() => setCopiedLogs(false), 1500);
    } catch {
      ui.toast(t('Could not copy logs', 'No se pudieron copiar los logs'), 'danger');
    }
  };

  const act = async (container: DockerContainer, action: ContainerAction) => {
    if (action === 'stop') {
      const ok = await ui.confirm({
        title: t('Stop {name}?', '¿Detener {name}?', { name: container.name }),
        message: t(
          'The container will stop and its process will be killed.',
          'El contenedor se detendrá y su proceso se eliminará.',
        ),
        confirmLabel: t('Stop', 'Detener'),
        danger: true,
      });
      if (!ok) return;
    }
    const key = `${container.id}:${action}`;
    setActing(key);
    try {
      await api.docker.action(container.id, action);
      ui.toast(`${container.name}: ${pastTense(action, t)}`, 'ok');
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Docker action failed', 'La acción de Docker falló');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const removeContainer = async (container: DockerContainer) => {
    const force = container.state === 'running';
    const ok = await ui.confirm({
      title: t('Delete {name}?', '¿Eliminar {name}?', { name: container.name }),
      message: force
        ? t('It is running and will be force-removed.', 'Está en ejecución y se eliminará a la fuerza.')
        : t('This cannot be undone.', 'Esta acción no se puede deshacer.'),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing(`delete:${container.id}`);
    try {
      await api.docker.removeContainer(container.id, force);
      ui.toast(t('{name}: deleted', '{name}: eliminado', { name: container.name }), 'ok');
      if (logContainerId === container.id) closeLogDrawer();
      if (shellContainerId === container.id) closeShellDrawer();
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Could not delete the container', 'No se pudo eliminar el contenedor');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const removeImage = async (image: DockerImage) => {
    const force = image.containers > 0;
    const reference = imageReference(image);
    const ok = await ui.confirm({
      title: t('Delete {name}?', '¿Eliminar {name}?', { name: reference }),
      message: force
        ? image.containers === 1
          ? t(
              'It is used by {count} container and will be force-removed.',
              'Lo usa {count} contenedor y se eliminará a la fuerza.',
              { count: image.containers },
            )
          : t(
              'It is used by {count} containers and will be force-removed.',
              'Lo usan {count} contenedores y se eliminará a la fuerza.',
              { count: image.containers },
            )
        : t('This cannot be undone.', 'Esta acción no se puede deshacer.'),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing(`image:${image.id}:${image.tag}`);
    try {
      await api.docker.removeImage(reference, force);
      ui.toast(t('{name}: deleted', '{name}: eliminado', { name: reference }), 'ok');
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Could not delete the image', 'No se pudo eliminar la imagen');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const removeVolume = async (volume: DockerVolume) => {
    const force = volume.containers > 0;
    const ok = await ui.confirm({
      title: t('Delete volume {name}?', '¿Eliminar el volumen {name}?', { name: volume.name }),
      message: force
        ? volume.containers === 1
          ? t(
              'It is used by {count} container and will be force-removed.',
              'Lo usa {count} contenedor y se eliminará a la fuerza.',
              { count: volume.containers },
            )
          : t(
              'It is used by {count} containers and will be force-removed.',
              'Lo usan {count} contenedores y se eliminará a la fuerza.',
              { count: volume.containers },
            )
        : t(
            'This cannot be undone. The volume data will be deleted.',
            'Esta acción no se puede deshacer. Los datos del volumen se eliminarán.',
          ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing(`volume:${volume.name}`);
    try {
      await api.docker.removeVolume(volume.name, force);
      ui.toast(t('{name}: deleted', '{name}: eliminado', { name: volume.name }), 'ok');
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Could not delete the volume', 'No se pudo eliminar el volumen');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const actProject = async (
    project: DockerComposeProject,
    action: ComposeAction,
    service?: string,
  ) => {
    if (action === 'stop' || action === 'down') {
      const subject = service ? `${project.name} / ${service}` : project.name;
      const ok = await ui.confirm({
        title:
          action === 'down'
            ? t('Bring down {subject}?', '¿Bajar {subject}?', { subject })
            : t('Stop {subject}?', '¿Detener {subject}?', { subject }),
        message:
          action === 'down'
            ? t(
                'Compose will stop and remove the project containers.',
                'Compose detendrá y eliminará los contenedores del proyecto.',
              )
            : t('The selected containers will stop.', 'Los contenedores seleccionados se detendrán.'),
        confirmLabel: action === 'down' ? t('Bring down', 'Bajar') : t('Stop', 'Detener'),
        danger: true,
      });
      if (!ok) return;
    }
    const key = `compose:${project.name}:${action}:${service ?? ''}`;
    setActing(key);
    try {
      await api.docker.composeAction(project.name, action, service);
      const subject = service ? `${project.name} / ${service}` : project.name;
      ui.toast(`${subject}: ${pastTense(action, t)}`, 'ok');
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Compose action failed', 'La acción de Compose falló');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const term = search.trim().toLowerCase();

  // Counts for tabs & bulk confirmations
  const runningCount = useMemo(
    () => containers.filter((c) => c.state === 'running').length,
    [containers],
  );
  const stoppedCount = useMemo(
    () => containers.filter((c) => c.state !== 'running').length,
    [containers],
  );
  const unhealthyCount = useMemo(
    () => containers.filter((c) => c.health === 'unhealthy' || c.state === 'dead').length,
    [containers],
  );
  const runningProjectsCount = useMemo(
    () => projects.filter((p) => p.state === 'running').length,
    [projects],
  );
  const unusedImagesCount = useMemo(
    () => images.filter((i) => i.containers === 0).length,
    [images],
  );
  const unusedVolumesCount = useMemo(
    () => volumes.filter((v) => v.containers === 0).length,
    [volumes],
  );

  const filteredContainers = useMemo(() => {
    const list = containers.filter((container) => {
      if (projectFilter && container.composeProject !== projectFilter) return false;
      if (!term) return true;
      return [
        container.name,
        container.id,
        container.image,
        container.command,
        container.state,
        container.health ?? '',
        container.composeProject ?? '',
        container.composeService ?? '',
        ...container.ports.map(fullPortLabel),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });

    return [...list].sort((a, b) => {
      const aBad = a.health === 'unhealthy' || a.state === 'dead' ? 0 : 1;
      const bBad = b.health === 'unhealthy' || b.state === 'dead' ? 0 : 1;
      if (aBad !== bBad) return aBad - bBad;
      const aRunning = a.state === 'running' ? 0 : 1;
      const bRunning = b.state === 'running' ? 0 : 1;
      return aRunning - bRunning || a.name.localeCompare(b.name);
    });
  }, [containers, projectFilter, term]);

  const shouldGroup = !term;

  const groupedContainers = useMemo(() => {
    if (!shouldGroup) return null;
    const unhealthyList = filteredContainers.filter(
      (c) => c.health === 'unhealthy' || c.state === 'dead',
    );
    const runningList = filteredContainers.filter(
      (c) => c.state === 'running' && c.health !== 'unhealthy',
    );
    const stoppedList = filteredContainers.filter(
      (c) => c.state !== 'running' && c.state !== 'dead',
    );
    const sections: {
      id: 'unhealthy' | 'running' | 'stopped';
      title: string;
      tone: 'bad' | 'ok' | 'muted';
      items: DockerContainer[];
    }[] = [];
    if (unhealthyList.length > 0) {
      sections.push({
        id: 'unhealthy',
        title: t('Unhealthy', 'Con errores'),
        tone: 'bad',
        items: unhealthyList,
      });
    }
    if (runningList.length > 0) {
      sections.push({
        id: 'running',
        title: t('Running', 'En ejecución'),
        tone: 'ok',
        items: runningList,
      });
    }
    if (stoppedList.length > 0) {
      sections.push({
        id: 'stopped',
        title: t('Stopped', 'Detenidos'),
        tone: 'muted',
        items: stoppedList,
      });
    }
    return sections;
  }, [shouldGroup, filteredContainers, t]);

  const orderedVisibleContainers = useMemo(() => {
    if (!groupedContainers) return filteredContainers;
    return groupedContainers.flatMap((section) => section.items);
  }, [groupedContainers, filteredContainers]);

  const filteredProjects = useMemo(
    () =>
      projects.filter((project) => {
        if (!term) return true;
        return [
          project.name,
          project.workingDir ?? '',
          ...project.configFiles,
          ...project.services.map((service) => service.name),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [projects, term],
  );

  const groupedProjects = useMemo(() => {
    if (!shouldGroup) return null;
    const runningList = filteredProjects.filter((p) => p.state === 'running');
    const partialList = filteredProjects.filter((p) => p.state === 'partial');
    const stoppedList = filteredProjects.filter((p) => p.state === 'stopped');
    const sections: {
      id: 'running' | 'partial' | 'stopped';
      title: string;
      tone: 'ok' | 'warn' | 'muted';
      items: DockerComposeProject[];
    }[] = [];
    if (runningList.length > 0) {
      sections.push({
        id: 'running',
        title: t('Running', 'En ejecución'),
        tone: 'ok',
        items: runningList,
      });
    }
    if (partialList.length > 0) {
      sections.push({
        id: 'partial',
        title: t('Partial', 'Parciales'),
        tone: 'warn',
        items: partialList,
      });
    }
    if (stoppedList.length > 0) {
      sections.push({
        id: 'stopped',
        title: t('Stopped', 'Detenidos'),
        tone: 'muted',
        items: stoppedList,
      });
    }
    return sections;
  }, [shouldGroup, filteredProjects, t]);

  const filteredImages = useMemo(
    () =>
      images.filter((image) => {
        if (!term) return true;
        return [image.repository, image.tag, image.id, image.digest ?? '', image.size]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [images, term],
  );

  const groupedImages = useMemo(() => {
    if (!shouldGroup) return null;
    const inUseList = filteredImages.filter((i) => i.containers > 0);
    const unusedList = filteredImages.filter((i) => i.containers === 0 && i.repository !== '<none>');
    const danglingList = filteredImages.filter((i) => i.containers === 0 && i.repository === '<none>');
    const sections: {
      id: 'in_use' | 'unused' | 'dangling';
      title: string;
      tone: 'ok' | 'muted';
      items: DockerImage[];
      showPrune?: boolean;
    }[] = [];
    if (inUseList.length > 0) {
      sections.push({
        id: 'in_use',
        title: t('In use', 'En uso'),
        tone: 'ok',
        items: inUseList,
      });
    }
    if (unusedList.length > 0) {
      sections.push({
        id: 'unused',
        title: t('Unused', 'Sin usar'),
        tone: 'muted',
        items: unusedList,
        showPrune: true,
      });
    }
    if (danglingList.length > 0) {
      sections.push({
        id: 'dangling',
        title: t('Dangling', 'Huérfanas'),
        tone: 'muted',
        items: danglingList,
        showPrune: unusedList.length === 0,
      });
    }
    return sections;
  }, [shouldGroup, filteredImages, t]);

  const filteredVolumes = useMemo(
    () =>
      volumes.filter((volume) => {
        if (!term) return true;
        return [
          volume.name,
          volume.driver,
          volume.scope,
          volume.mountpoint,
          ...Object.entries(volume.labels).map(([key, value]) => `${key}=${value}`),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [volumes, term],
  );

  const groupedVolumes = useMemo(() => {
    if (!shouldGroup) return null;
    const inUseList = filteredVolumes.filter((v) => v.containers > 0);
    const unusedList = filteredVolumes.filter((v) => v.containers === 0);
    const sections: {
      id: 'in_use' | 'unused';
      title: string;
      tone: 'ok' | 'muted';
      items: DockerVolume[];
    }[] = [];
    if (inUseList.length > 0) {
      sections.push({
        id: 'in_use',
        title: t('In use', 'En uso'),
        tone: 'ok',
        items: inUseList,
      });
    }
    if (unusedList.length > 0) {
      sections.push({
        id: 'unused',
        title: t('Unused', 'Sin usar'),
        tone: 'muted',
        items: unusedList,
      });
    }
    return sections;
  }, [shouldGroup, filteredVolumes, t]);

  // Selection states
  const selectedContainerTargets = useMemo(
    () => containers.filter((container) => selectedContainers.has(container.id)),
    [containers, selectedContainers],
  );
  const selectedImageTargets = useMemo(
    () => images.filter((image) => selectedImages.has(imageKey(image))),
    [images, selectedImages],
  );
  const selectedVolumeTargets = useMemo(
    () => volumes.filter((volume) => selectedVolumes.has(volume.name)),
    [volumes, selectedVolumes],
  );

  const visibleContainerIds = orderedVisibleContainers.map((c) => c.id);
  const allContainersSelected =
    visibleContainerIds.length > 0 &&
    visibleContainerIds.every((id) => selectedContainers.has(id));
  const someContainersSelected = visibleContainerIds.some((id) => selectedContainers.has(id));

  const visibleImageKeys = filteredImages.map(imageKey);
  const allImagesSelected =
    visibleImageKeys.length > 0 && visibleImageKeys.every((key) => selectedImages.has(key));
  const someImagesSelected = visibleImageKeys.some((key) => selectedImages.has(key));

  const visibleVolumeNames = filteredVolumes.map((v) => v.name);
  const allVolumesSelected =
    visibleVolumeNames.length > 0 &&
    visibleVolumeNames.every((name) => selectedVolumes.has(name));
  const someVolumesSelected = visibleVolumeNames.some((name) => selectedVolumes.has(name));

  const toggleContainer = (id: string) => {
    setSelectedContainers((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleContainerGroup = (ids: string[]) => {
    const allSelected = ids.length > 0 && ids.every((id) => selectedContainers.has(id));
    setSelectedContainers((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const toggleAllContainers = () => {
    setSelectedContainers(allContainersSelected ? new Set() : new Set(visibleContainerIds));
  };

  const toggleImage = (key: string) => {
    setSelectedImages((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleImageGroup = (keys: string[]) => {
    const allSelected = keys.length > 0 && keys.every((key) => selectedImages.has(key));
    setSelectedImages((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (allSelected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  };

  const toggleAllImages = () => {
    setSelectedImages(allImagesSelected ? new Set() : new Set(visibleImageKeys));
  };

  const toggleVolume = (name: string) => {
    setSelectedVolumes((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleVolumeGroup = (names: string[]) => {
    const allSelected = names.length > 0 && names.every((name) => selectedVolumes.has(name));
    setSelectedVolumes((current) => {
      const next = new Set(current);
      for (const name of names) {
        if (allSelected) next.delete(name);
        else next.add(name);
      }
      return next;
    });
  };

  const toggleAllVolumes = () => {
    setSelectedVolumes(allVolumesSelected ? new Set() : new Set(visibleVolumeNames));
  };

  const bulk = async (action: DockerBulkAction) => {
    const stopped = stoppedCount;
    const unused = unusedImagesCount;
    const unusedVolumes = unusedVolumesCount;
    const message =
      action === 'pruneContainers'
        ? stopped === 1
          ? t('Remove {count} stopped container?', '¿Eliminar {count} contenedor detenido?', {
              count: stopped,
            })
          : t('Remove {count} stopped containers?', '¿Eliminar {count} contenedores detenidos?', {
              count: stopped,
            })
        : action === 'pruneImages'
          ? unused === 1
            ? t('Remove {count} unused image?', '¿Eliminar {count} imagen sin usar?', {
                count: unused,
              })
            : t('Remove {count} unused images?', '¿Eliminar {count} imágenes sin usar?', {
                count: unused,
              })
          : unusedVolumes === 1
            ? t('Remove {count} unused volume?', '¿Eliminar {count} volumen sin usar?', {
                count: unusedVolumes,
              })
            : t('Remove {count} unused volumes?', '¿Eliminar {count} volúmenes sin usar?', {
                count: unusedVolumes,
              });
    const ok = await ui.confirm({
      title:
        action === 'pruneContainers'
          ? t('Remove stopped containers?', '¿Eliminar contenedores detenidos?')
          : action === 'pruneImages'
            ? t('Prune unused images?', '¿Limpiar imágenes sin usar?')
            : t('Prune unused volumes?', '¿Limpiar volúmenes sin usar?'),
      message,
      confirmLabel: t('Remove', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing(`bulk:${action}`);
    try {
      const result = await api.docker.bulk(action);
      ui.toast(
        result.count > 0
          ? result.count === 1
            ? t('{count} item removed', '{count} elemento eliminado', { count: result.count })
            : t('{count} items removed', '{count} elementos eliminados', { count: result.count })
          : t('Cleanup completed', 'Limpieza completada'),
        'ok',
      );
      if (action === 'pruneContainers' && logContainer && logContainer.state !== 'running') {
        closeLogDrawer();
      }
      await loadOverview();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Bulk Docker action failed', 'La acción masiva de Docker falló');
      setError(msg);
      ui.toast(msg, 'danger');
    } finally {
      setActing(null);
    }
  };

  const deleteSelectedContainers = async () => {
    const targets = selectedContainerTargets;
    if (targets.length === 0) return;
    const force = targets.some((container) => container.state === 'running');
    const ok = await ui.confirm({
      title:
        targets.length === 1
          ? t('Delete {count} container?', '¿Eliminar {count} contenedor?', {
              count: targets.length,
            })
          : t('Delete {count} containers?', '¿Eliminar {count} contenedores?', {
              count: targets.length,
            }),
      message: force
        ? t(
            'Running ones will be force-removed. This cannot be undone.',
            'Los que están en ejecución se eliminarán a la fuerza. Esta acción no se puede deshacer.',
          )
        : t('This cannot be undone.', 'Esta acción no se puede deshacer.'),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing('selected:containers');
    try {
      const results = await Promise.allSettled(
        targets.map((container) =>
          api.docker.removeContainer(container.id, container.state === 'running'),
        ),
      );
      const failed = results.filter((result) => result.status === 'rejected');
      const failedIds = targets
        .filter((_, index) => results[index].status === 'rejected')
        .map((container) => container.id);
      setSelectedContainers(new Set(failedIds));
      if (failed.length > 0) {
        const first = failed[0] as PromiseRejectedResult;
        const reason = first.reason instanceof Error ? first.reason.message : String(first.reason);
        const msg =
          targets.length === 1
            ? t(
                '{failed} of {total} container could not be deleted. {reason}',
                '{failed} de {total} contenedor no se pudo eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              )
            : t(
                '{failed} of {total} containers could not be deleted. {reason}',
                '{failed} de {total} contenedores no se pudieron eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              );
        setError(msg);
        ui.toast(msg, 'danger');
      } else {
        ui.toast(
          targets.length === 1
            ? t('{count} container deleted', '{count} contenedor eliminado', {
                count: targets.length,
              })
            : t('{count} containers deleted', '{count} contenedores eliminados', {
                count: targets.length,
              }),
          'ok',
        );
      }
      if (logContainerId && targets.some((container) => container.id === logContainerId)) {
        closeLogDrawer();
      }
      if (shellContainerId && targets.some((container) => container.id === shellContainerId)) {
        closeShellDrawer();
      }
      await loadOverview();
    } finally {
      setActing(null);
    }
  };

  const deleteSelectedImages = async () => {
    const targets = selectedImageTargets;
    if (targets.length === 0) return;
    const force = targets.some((image) => image.containers > 0);
    const ok = await ui.confirm({
      title:
        targets.length === 1
          ? t('Delete {count} image tag?', '¿Eliminar {count} etiqueta de imagen?', {
              count: targets.length,
            })
          : t('Delete {count} image tags?', '¿Eliminar {count} etiquetas de imagen?', {
              count: targets.length,
            }),
      message: force
        ? t(
            'Images in use will be force-removed. This cannot be undone.',
            'Las imágenes en uso se eliminarán a la fuerza. Esta acción no se puede deshacer.',
          )
        : t('This cannot be undone.', 'Esta acción no se puede deshacer.'),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing('selected:images');
    try {
      const results = await Promise.allSettled(
        targets.map((image) => api.docker.removeImage(imageReference(image), image.containers > 0)),
      );
      const failed = results.filter((result) => result.status === 'rejected');
      const failedKeys = targets
        .filter((_, index) => results[index].status === 'rejected')
        .map(imageKey);
      setSelectedImages(new Set(failedKeys));
      if (failed.length > 0) {
        const first = failed[0] as PromiseRejectedResult;
        const reason = first.reason instanceof Error ? first.reason.message : String(first.reason);
        const msg =
          targets.length === 1
            ? t(
                '{failed} of {total} image could not be deleted. {reason}',
                '{failed} de {total} imagen no se pudo eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              )
            : t(
                '{failed} of {total} images could not be deleted. {reason}',
                '{failed} de {total} imágenes no se pudieron eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              );
        setError(msg);
        ui.toast(msg, 'danger');
      } else {
        ui.toast(
          targets.length === 1
            ? t('{count} image tag deleted', '{count} etiqueta de imagen eliminada', {
                count: targets.length,
              })
            : t('{count} image tags deleted', '{count} etiquetas de imagen eliminadas', {
                count: targets.length,
              }),
          'ok',
        );
      }
      await loadOverview();
    } finally {
      setActing(null);
    }
  };

  const deleteSelectedVolumes = async () => {
    const targets = selectedVolumeTargets;
    if (targets.length === 0) return;
    const force = targets.some((volume) => volume.containers > 0);
    const ok = await ui.confirm({
      title:
        targets.length === 1
          ? t('Delete {count} volume?', '¿Eliminar {count} volumen?', {
              count: targets.length,
            })
          : t('Delete {count} volumes?', '¿Eliminar {count} volúmenes?', {
              count: targets.length,
            }),
      message: force
        ? t(
            'Volumes in use will be force-removed. This cannot be undone.',
            'Los volúmenes en uso se eliminarán a la fuerza. Esta acción no se puede deshacer.',
          )
        : t(
            'This cannot be undone. The volume data will be deleted.',
            'Esta acción no se puede deshacer. Los datos del volumen se eliminarán.',
          ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    setActing('selected:volumes');
    try {
      const results = await Promise.allSettled(
        targets.map((volume) => api.docker.removeVolume(volume.name, volume.containers > 0)),
      );
      const failed = results.filter((result) => result.status === 'rejected');
      const failedNames = targets
        .filter((_, index) => results[index].status === 'rejected')
        .map((volume) => volume.name);
      setSelectedVolumes(new Set(failedNames));
      if (failed.length > 0) {
        const first = failed[0] as PromiseRejectedResult;
        const reason = first.reason instanceof Error ? first.reason.message : String(first.reason);
        const msg =
          targets.length === 1
            ? t(
                '{failed} of {total} volume could not be deleted. {reason}',
                '{failed} de {total} volumen no se pudo eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              )
            : t(
                '{failed} of {total} volumes could not be deleted. {reason}',
                '{failed} de {total} volúmenes no se pudieron eliminar. {reason}',
                { failed: failed.length, total: targets.length, reason },
              );
        setError(msg);
        ui.toast(msg, 'danger');
      } else {
        ui.toast(
          targets.length === 1
            ? t('{count} volume deleted', '{count} volumen eliminado', {
                count: targets.length,
              })
            : t('{count} volumes deleted', '{count} volúmenes eliminados', {
                count: targets.length,
              }),
          'ok',
        );
      }
      await loadOverview();
    } finally {
      setActing(null);
    }
  };

  // Keyboard navigation (matching Git hub)
  useEffect(() => {
    if (logContainer || shellContainer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) {
        if (event.key === 'Escape' && document.activeElement === searchRef.current) {
          if (search) setSearch('');
          searchRef.current?.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        void loadStatus(true);
        if (status?.available) void loadOverview();
        return;
      }
      if (tab !== 'containers' || orderedVisibleContainers.length === 0) return;

      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        setFocusedContainerId((current) => {
          const idx = orderedVisibleContainers.findIndex((item) => item.id === current);
          const next =
            idx < 0 ? 0 : Math.min(orderedVisibleContainers.length - 1, idx + 1);
          const id = orderedVisibleContainers[next]?.id ?? null;
          if (id) {
            document
              .querySelector(`[data-container-id="${CSS.escape(id)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return id;
        });
      } else if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        setFocusedContainerId((current) => {
          const idx = orderedVisibleContainers.findIndex((item) => item.id === current);
          const next = idx <= 0 ? 0 : idx - 1;
          const id = orderedVisibleContainers[next]?.id ?? null;
          if (id) {
            document
              .querySelector(`[data-container-id="${CSS.escape(id)}"]`)
              ?.scrollIntoView({ block: 'nearest' });
          }
          return id;
        });
      } else if (event.key === 'Enter' && focusedContainerId) {
        const match = orderedVisibleContainers.find((item) => item.id === focusedContainerId);
        if (match) {
          event.preventDefault();
          openContainer(match);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    logContainer,
    shellContainer,
    tab,
    orderedVisibleContainers,
    focusedContainerId,
    openContainer,
    search,
    loadStatus,
    loadOverview,
    status?.available,
  ]);

  // Logs & Env client-side filtering inside drawer
  const allLogLines = useMemo(() => (logs ? logs.split('\n') : []), [logs]);
  const logFilterTerm = logFilter.trim().toLowerCase();
  const filteredLogLines = useMemo(() => {
    if (!logFilterTerm) return allLogLines;
    return allLogLines.filter((line) => line.toLowerCase().includes(logFilterTerm));
  }, [allLogLines, logFilterTerm]);
  const filteredLogText = useMemo(() => filteredLogLines.join('\n'), [filteredLogLines]);

  const envFilterTerm = envFilter.trim().toLowerCase();
  const filteredEnv = useMemo(() => {
    if (!logContainer) return [];
    if (!envFilterTerm) return logContainer.env;
    return logContainer.env.filter((entry) => entry.toLowerCase().includes(envFilterTerm));
  }, [logContainer, envFilterTerm]);

  if (!statusLoading && status && !status.available) {
    return (
      <SetupHelp
        error={status.error}
        loading={statusLoading}
        onRetry={() => void loadStatus()}
      />
    );
  }

  const totals = overview?.totals;
  const totalContainers = totals?.containers ?? status?.containers ?? containers.length;
  const totalRunning = totals?.running ?? status?.runningContainers ?? runningCount;
  const totalProjects = totals?.projects ?? projects.length;
  const totalImages = totals?.images ?? status?.images ?? images.length;
  const totalVolumes = totals?.volumes ?? status?.volumes ?? volumes.length;

  const hasActiveFilters = Boolean(term) || (tab === 'containers' && Boolean(projectFilter));

  const clearAllFilters = () => {
    setSearch('');
    setProjectFilter('');
  };

  const searchPlaceholder =
    tab === 'containers'
      ? t(
          'Filter containers by name, image, compose service, port…',
          'Filtrar contenedores por nombre, imagen, servicio de compose, puerto…',
        )
      : tab === 'compose'
        ? t(
            'Filter Compose projects, services, working directories…',
            'Filtrar proyectos de Compose, servicios, directorios…',
          )
        : tab === 'images'
          ? t(
              'Filter images by repository, tag, ID, digest…',
              'Filtrar imágenes por repositorio, etiqueta, ID, digest…',
            )
          : t(
              'Filter volumes by name, driver, mountpoint, label…',
              'Filtrar volúmenes por nombre, driver, montaje, etiqueta…',
            );

  const logContainerStats = logContainer ? statsMap[logContainer.id] : undefined;

  return (
    <div className="dk-hub">
      <div className="dk-toolbar">
        <div className="dk-toolbar-main">
          <div
            className="dk-segmented"
            role="tablist"
            aria-label={t('Docker views', 'Vistas de Docker')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'containers'}
              className={`dk-segmented-btn${tab === 'containers' ? ' is-active' : ''}`}
              onClick={() => setTab('containers')}
            >
              <Icon name="box" width={14} height={14} />
              <span>{t('Containers', 'Contenedores')}</span>
              {unhealthyCount > 0 ? (
                <span
                  className="dk-status-dot tone-bad is-pulse"
                  title={t('{count} unhealthy', '{count} con errores', { count: unhealthyCount })}
                />
              ) : totalRunning > 0 ? (
                <span
                  className="dk-status-dot tone-ok"
                  title={t('{count} running', '{count} en ejecución', { count: totalRunning })}
                />
              ) : null}
              <span className="dk-segmented-count">{totalContainers}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'compose'}
              className={`dk-segmented-btn${tab === 'compose' ? ' is-active' : ''}`}
              onClick={() => setTab('compose')}
            >
              <Icon name="catalog" width={14} height={14} />
              <span>Compose</span>
              {runningProjectsCount > 0 && (
                <span
                  className="dk-status-dot tone-ok"
                  title={t('{count} running', '{count} en ejecución', {
                    count: runningProjectsCount,
                  })}
                />
              )}
              <span className="dk-segmented-count">{totalProjects}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'images'}
              className={`dk-segmented-btn${tab === 'images' ? ' is-active' : ''}`}
              onClick={() => setTab('images')}
            >
              <Icon name="layers" width={14} height={14} />
              <span>{t('Images', 'Imágenes')}</span>
              <span className="dk-segmented-count">{totalImages}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={tab === 'volumes'}
              className={`dk-segmented-btn${tab === 'volumes' ? ' is-active' : ''}`}
              onClick={() => setTab('volumes')}
            >
              <Icon name="database" width={14} height={14} />
              <span>{t('Volumes', 'Volúmenes')}</span>
              <span className="dk-segmented-count">{totalVolumes}</span>
            </button>
          </div>

          <div className="dk-search-wrap dk-toolbar-search">
            <Icon name="search" width={14} height={14} />
            <input
              ref={searchRef}
              type="search"
              placeholder={searchPlaceholder}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {search ? (
              <button
                type="button"
                className="dk-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            ) : (
              <kbd className="dk-search-kbd">/</kbd>
            )}
          </div>

          {tab === 'containers' && projects.length > 0 && (
            <select
              className="dk-select dk-toolbar-select"
              value={projectFilter}
              onChange={(event) => setProjectFilter(event.target.value)}
              aria-label={t('Filter by Compose project', 'Filtrar por proyecto de Compose')}
            >
              <option value="">{t('All projects', 'Todos los proyectos')}</option>
              {projects.map((project) => (
                <option key={project.name} value={project.name}>
                  {project.name}
                </option>
              ))}
            </select>
          )}

          <div className="dk-topbar-right">
            {lastUpdated && (
              <span className="dk-updated-at mono">
                {loading
                  ? t('syncing…', 'sincronizando…')
                  : lastUpdated.toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
              </span>
            )}

            <button
              type="button"
              className={`btn dk-refresh-btn${loading ? ' is-loading' : ''}`}
              onClick={() => {
                void loadStatus(true);
                if (status?.available) void loadOverview();
              }}
              disabled={loading || !status?.available}
              title={t('Refresh Docker data (R)', 'Actualizar datos de Docker (R)')}
            >
              <Icon name="refresh" width={13} height={13} />
              <span>{t('Refresh', 'Actualizar')}</span>
            </button>
          </div>
        </div>
      </div>

      {error && <div className="alert">{error}</div>}
      {overview?.errors.stats && (
        <div className="alert alert-tight">
          {t('Stats: {error}', 'Estadísticas: {error}', { error: overview.errors.stats })}
        </div>
      )}
      {unhealthyCount > 0 && (tab !== 'containers' || Boolean(term) || Boolean(projectFilter)) && (
        <button
          type="button"
          className="alert alert-tight dk-unhealthy-banner"
          onClick={() => {
            setTab('containers');
            setSearch('');
            setProjectFilter('');
            const firstBad = containers.find(
              (c) => c.health === 'unhealthy' || c.state === 'dead',
            );
            if (firstBad) setFocusedContainerId(firstBad.id);
          }}
        >
          <span>
            {unhealthyCount === 1
              ? t(
                  '{count} container reporting unhealthy.',
                  '{count} contenedor reporta un estado incorrecto.',
                  { count: unhealthyCount },
                )
              : t(
                  '{count} containers reporting unhealthy.',
                  '{count} contenedores reportan un estado incorrecto.',
                  { count: unhealthyCount },
                )}
          </span>
          <span className="dk-unhealthy-cta">
            {t('Inspect', 'Ver')}
            <Icon name="chevron-right" width={13} height={13} />
          </span>
        </button>
      )}

      {tab === 'containers' && (
        <div className="dk-content-area">
          {selectedContainerTargets.length > 0 && (
            <div className="dk-selection-bar">
              <div className="dk-selection-left">
                <SelectAllCheckbox
                  checked={allContainersSelected}
                  indeterminate={!allContainersSelected && someContainersSelected}
                  onChange={toggleAllContainers}
                  label={t('Select all containers', 'Seleccionar todos los contenedores')}
                  disabled={visibleContainerIds.length === 0}
                />
                <span className="dk-selection-label">
                  {selectedContainerTargets.length === 1
                    ? t('{count} container selected', '{count} contenedor seleccionado', {
                        count: selectedContainerTargets.length,
                      })
                    : t('{count} containers selected', '{count} contenedores seleccionados', {
                        count: selectedContainerTargets.length,
                      })}
                </span>
              </div>
              <div className="dk-selection-right">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelectedContainers(new Set())}
                >
                  {t('Clear', 'Limpiar')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={Boolean(acting) || loading}
                  onClick={() => void deleteSelectedContainers()}
                >
                  <Icon name="trash" width={12} height={12} />
                  <span>
                    {t('Delete selected', 'Eliminar seleccionados')} ({selectedContainerTargets.length})
                  </span>
                </button>
              </div>
            </div>
          )}

          {statusLoading || (loading && !overview) ? (
            <div className="dk-surface dk-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : orderedVisibleContainers.length === 0 ? (
            <EmptyState
              icon="box"
              title={
                hasActiveFilters
                  ? t('No matching containers', 'No hay contenedores coincidentes')
                  : t('No containers found', 'No se encontraron contenedores')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Try clearing your search or switching to another state or project filter.',
                      'Prueba limpiar la búsqueda o cambiar el filtro de estado o proyecto.',
                    )
                  : t(
                      'Containers created by Docker or Compose will appear here automatically.',
                      'Los contenedores creados con Docker o Compose aparecerán aquí automáticamente.',
                    )
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : groupedContainers ? (
            <div className="dk-sections">
              {groupedContainers.map((section) => {
                const sectionIds = section.items.map((c) => c.id);
                const allSectionSelected =
                  sectionIds.length > 0 && sectionIds.every((id) => selectedContainers.has(id));
                const someSectionSelected = sectionIds.some((id) => selectedContainers.has(id));
                return (
                  <section key={section.id} className="dk-section">
                    <div className="dk-section-head">
                      <div className="dk-section-head-left">
                        <SelectAllCheckbox
                          checked={allSectionSelected}
                          indeterminate={!allSectionSelected && someSectionSelected}
                          onChange={() => toggleContainerGroup(sectionIds)}
                          label={t('Select all in {section}', 'Seleccionar todos en {section}', {
                            section: section.title,
                          })}
                        />
                        <span className={`dk-section-title tone-${section.tone}`}>
                          {section.title}
                        </span>
                        <span className="dk-section-count mono">{section.items.length}</span>
                      </div>
                      {section.id === 'stopped' && (
                        <button
                          type="button"
                          className="dk-section-action"
                          onClick={() => void bulk('pruneContainers')}
                          disabled={Boolean(acting) || loading || stoppedCount === 0}
                        >
                          <Icon name="trash" width={12} height={12} />
                          <span>{t('Remove stopped', 'Eliminar detenidos')}</span>
                        </button>
                      )}
                    </div>
                    <div className="dk-surface" role="list">
                      {section.items.map((container) => (
                        <ContainerRow
                          key={container.id}
                          container={container}
                          stats={statsMap[container.id]}
                          selected={selectedContainers.has(container.id)}
                          focused={focusedContainerId === container.id}
                          acting={acting}
                          terminalEnabled={terminalEnabled}
                          onToggleSelect={() => toggleContainer(container.id)}
                          onFocus={() => setFocusedContainerId(container.id)}
                          onOpenLogs={() => openContainer(container)}
                          onOpenShell={() => openShell(container)}
                          onAction={(action) => void act(container, action)}
                          onDelete={() => void removeContainer(container)}
                          onFilterProject={(project) => setProjectFilter(project)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="dk-surface">
              <div className="dk-surface-head">
                <label className="dk-surface-select-all">
                  <SelectAllCheckbox
                    checked={allContainersSelected}
                    indeterminate={!allContainersSelected && someContainersSelected}
                    onChange={toggleAllContainers}
                    label={t('Select all containers', 'Seleccionar todos los contenedores')}
                    disabled={visibleContainerIds.length === 0}
                  />
                  <span>
                    {orderedVisibleContainers.length === 1
                      ? t('{count} container', '{count} contenedor', {
                          count: orderedVisibleContainers.length,
                        })
                      : t('{count} containers', '{count} contenedores', {
                          count: orderedVisibleContainers.length,
                        })}
                  </span>
                </label>
                {projectFilter && (
                  <button
                    type="button"
                    className="dk-clear-chip"
                    onClick={() => setProjectFilter('')}
                  >
                    <Icon name="catalog" width={11} height={11} />
                    <span className="mono">{projectFilter}</span>
                    <Icon name="x" width={11} height={11} />
                  </button>
                )}
              </div>
              <div role="list">
                {orderedVisibleContainers.map((container) => (
                  <ContainerRow
                    key={container.id}
                    container={container}
                    stats={statsMap[container.id]}
                    selected={selectedContainers.has(container.id)}
                    focused={focusedContainerId === container.id}
                    acting={acting}
                    terminalEnabled={terminalEnabled}
                    onToggleSelect={() => toggleContainer(container.id)}
                    onFocus={() => setFocusedContainerId(container.id)}
                    onOpenLogs={() => openContainer(container)}
                    onOpenShell={() => openShell(container)}
                    onAction={(action) => void act(container, action)}
                    onDelete={() => void removeContainer(container)}
                    onFilterProject={(project) => setProjectFilter(project)}
                  />
                ))}
              </div>
            </div>
          )}

          {orderedVisibleContainers.length > 0 && (
            <div className="dk-footer-hints">
              <span>
                <kbd className="kbd">J</kbd> / <kbd className="kbd">K</kbd>{' '}
                {t('navigate', 'navegar')}
              </span>
              <span>
                <kbd className="kbd">Enter</kbd> {t('logs & inspect', 'logs e inspeccionar')}
              </span>
              <span>
                <kbd className="kbd">/</kbd> {t('search', 'buscar')}
              </span>
              <span>
                <kbd className="kbd">R</kbd> {t('refresh', 'actualizar')}
              </span>
            </div>
          )}
        </div>
      )}

      {tab === 'compose' && (
        <div className="dk-content-area">
          {statusLoading || (loading && !overview) ? (
            <div className="dk-surface dk-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : filteredProjects.length === 0 ? (
            <EmptyState
              icon="catalog"
              title={
                hasActiveFilters
                  ? t('No matching Compose projects', 'No hay proyectos de Compose coincidentes')
                  : t('No Compose projects found', 'No se encontraron proyectos de Compose')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Try clearing your search or switching the state filter.',
                      'Prueba limpiar la búsqueda o cambiar el filtro de estado.',
                    )
                  : t(
                      'Compose projects are detected from container labels and docker compose ls.',
                      'Los proyectos de Compose se detectan a partir de las etiquetas de los contenedores y docker compose ls.',
                    )
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : groupedProjects ? (
            <div className="dk-sections">
              {groupedProjects.map((section) => (
                <section key={section.id} className="dk-section">
                  <div className="dk-section-head">
                    <div className="dk-section-head-left">
                      <span className={`dk-section-title tone-${section.tone}`}>
                        {section.title}
                      </span>
                      <span className="dk-section-count mono">{section.items.length}</span>
                    </div>
                  </div>
                  <div className="dk-compose-list">
                    {section.items.map((project) => (
                      <ComposeProjectBlock
                        key={project.name}
                        project={project}
                        composeAvailable={Boolean(status?.composeVersion)}
                        acting={acting}
                        onAction={(action, service) => void actProject(project, action, service)}
                        onViewContainers={() => {
                          setProjectFilter(project.name);
                          setTab('containers');
                        }}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="dk-compose-list">
              {filteredProjects.map((project) => (
                <ComposeProjectBlock
                  key={project.name}
                  project={project}
                  composeAvailable={Boolean(status?.composeVersion)}
                  acting={acting}
                  onAction={(action, service) => void actProject(project, action, service)}
                  onViewContainers={() => {
                    setProjectFilter(project.name);
                    setTab('containers');
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'images' && (
        <div className="dk-content-area">
          {overview?.errors.images && (
            <div className="alert alert-tight">
              {t('Images: {error}', 'Imágenes: {error}', { error: overview.errors.images })}
            </div>
          )}

          {selectedImageTargets.length > 0 && (
            <div className="dk-selection-bar">
              <div className="dk-selection-left">
                <SelectAllCheckbox
                  checked={allImagesSelected}
                  indeterminate={!allImagesSelected && someImagesSelected}
                  onChange={toggleAllImages}
                  label={t('Select all images', 'Seleccionar todas las imágenes')}
                  disabled={visibleImageKeys.length === 0}
                />
                <span className="dk-selection-label">
                  {selectedImageTargets.length === 1
                    ? t('{count} image selected', '{count} imagen seleccionada', {
                        count: selectedImageTargets.length,
                      })
                    : t('{count} images selected', '{count} imágenes seleccionadas', {
                        count: selectedImageTargets.length,
                      })}
                </span>
              </div>
              <div className="dk-selection-right">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelectedImages(new Set())}
                >
                  {t('Clear', 'Limpiar')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={Boolean(acting) || loading}
                  onClick={() => void deleteSelectedImages()}
                >
                  <Icon name="trash" width={12} height={12} />
                  <span>
                    {t('Delete selected', 'Eliminar seleccionados')} ({selectedImageTargets.length})
                  </span>
                </button>
              </div>
            </div>
          )}

          {statusLoading || (loading && !overview) ? (
            <div className="dk-surface dk-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : filteredImages.length === 0 ? (
            <EmptyState
              icon="layers"
              title={
                hasActiveFilters
                  ? t('No matching images', 'No hay imágenes coincidentes')
                  : t('No local images', 'No hay imágenes locales')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Adjust the search query or filter pills to view other images.',
                      'Ajusta la búsqueda o los filtros para ver otras imágenes.',
                    )
                  : undefined
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : groupedImages ? (
            <div className="dk-sections">
              {groupedImages.map((section) => {
                const sectionKeys = section.items.map(imageKey);
                const allSectionSelected =
                  sectionKeys.length > 0 && sectionKeys.every((key) => selectedImages.has(key));
                const someSectionSelected = sectionKeys.some((key) => selectedImages.has(key));
                return (
                  <section key={section.id} className="dk-section">
                    <div className="dk-section-head">
                      <div className="dk-section-head-left">
                        <SelectAllCheckbox
                          checked={allSectionSelected}
                          indeterminate={!allSectionSelected && someSectionSelected}
                          onChange={() => toggleImageGroup(sectionKeys)}
                          label={t('Select all in {section}', 'Seleccionar todos en {section}', {
                            section: section.title,
                          })}
                        />
                        <span className={`dk-section-title tone-${section.tone}`}>
                          {section.title}
                        </span>
                        <span className="dk-section-count mono">{section.items.length}</span>
                      </div>
                      {section.showPrune && (
                        <button
                          type="button"
                          className="dk-section-action"
                          onClick={() => void bulk('pruneImages')}
                          disabled={Boolean(acting) || loading}
                        >
                          <Icon name="trash" width={12} height={12} />
                          <span>{t('Prune unused', 'Limpiar sin usar')}</span>
                        </button>
                      )}
                    </div>
                    <div className="dk-surface" role="list">
                      {section.items.map((image) => {
                        const key = imageKey(image);
                        return (
                          <ImageRow
                            key={key}
                            image={image}
                            selected={selectedImages.has(key)}
                            acting={acting}
                            onToggleSelect={() => toggleImage(key)}
                            onDelete={() => void removeImage(image)}
                          />
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="dk-surface">
              <div className="dk-surface-head">
                <label className="dk-surface-select-all">
                  <SelectAllCheckbox
                    checked={allImagesSelected}
                    indeterminate={!allImagesSelected && someImagesSelected}
                    onChange={toggleAllImages}
                    label={t('Select all images', 'Seleccionar todas las imágenes')}
                    disabled={visibleImageKeys.length === 0}
                  />
                  <span>
                    {filteredImages.length === 1
                      ? t('{count} image', '{count} imagen', { count: filteredImages.length })
                      : t('{count} images', '{count} imágenes', { count: filteredImages.length })}
                  </span>
                </label>
              </div>
              <div role="list">
                {filteredImages.map((image) => {
                  const key = imageKey(image);
                  return (
                    <ImageRow
                      key={key}
                      image={image}
                      selected={selectedImages.has(key)}
                      acting={acting}
                      onToggleSelect={() => toggleImage(key)}
                      onDelete={() => void removeImage(image)}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'volumes' && (
        <div className="dk-content-area">
          {overview?.errors.volumes && (
            <div className="alert alert-tight">
              {t('Volumes: {error}', 'Volúmenes: {error}', { error: overview.errors.volumes })}
            </div>
          )}

          {selectedVolumeTargets.length > 0 && (
            <div className="dk-selection-bar">
              <div className="dk-selection-left">
                <SelectAllCheckbox
                  checked={allVolumesSelected}
                  indeterminate={!allVolumesSelected && someVolumesSelected}
                  onChange={toggleAllVolumes}
                  label={t('Select all volumes', 'Seleccionar todos los volúmenes')}
                  disabled={visibleVolumeNames.length === 0}
                />
                <span className="dk-selection-label">
                  {selectedVolumeTargets.length === 1
                    ? t('{count} volume selected', '{count} volumen seleccionado', {
                        count: selectedVolumeTargets.length,
                      })
                    : t('{count} volumes selected', '{count} volúmenes seleccionados', {
                        count: selectedVolumeTargets.length,
                      })}
                </span>
              </div>
              <div className="dk-selection-right">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSelectedVolumes(new Set())}
                >
                  {t('Clear', 'Limpiar')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={Boolean(acting) || loading}
                  onClick={() => void deleteSelectedVolumes()}
                >
                  <Icon name="trash" width={12} height={12} />
                  <span>
                    {t('Delete selected', 'Eliminar seleccionados')} ({selectedVolumeTargets.length})
                  </span>
                </button>
              </div>
            </div>
          )}

          {statusLoading || (loading && !overview) ? (
            <div className="dk-surface dk-skeleton-surface">
              <Skeleton lines={4} height={22} />
            </div>
          ) : filteredVolumes.length === 0 ? (
            <EmptyState
              icon="database"
              title={
                hasActiveFilters
                  ? t('No matching volumes', 'No hay volúmenes coincidentes')
                  : t('No local volumes', 'No hay volúmenes locales')
              }
              description={
                hasActiveFilters
                  ? t(
                      'Adjust the search query or filter pills to view other volumes.',
                      'Ajusta la búsqueda o los filtros para ver otros volúmenes.',
                    )
                  : undefined
              }
              action={
                hasActiveFilters ? (
                  <button type="button" className="btn" onClick={clearAllFilters}>
                    {t('Reset filters', 'Restablecer filtros')}
                  </button>
                ) : undefined
              }
            />
          ) : groupedVolumes ? (
            <div className="dk-sections">
              {groupedVolumes.map((section) => {
                const sectionNames = section.items.map((v) => v.name);
                const allSectionSelected =
                  sectionNames.length > 0 && sectionNames.every((name) => selectedVolumes.has(name));
                const someSectionSelected = sectionNames.some((name) => selectedVolumes.has(name));
                return (
                  <section key={section.id} className="dk-section">
                    <div className="dk-section-head">
                      <div className="dk-section-head-left">
                        <SelectAllCheckbox
                          checked={allSectionSelected}
                          indeterminate={!allSectionSelected && someSectionSelected}
                          onChange={() => toggleVolumeGroup(sectionNames)}
                          label={t('Select all in {section}', 'Seleccionar todos en {section}', {
                            section: section.title,
                          })}
                        />
                        <span className={`dk-section-title tone-${section.tone}`}>
                          {section.title}
                        </span>
                        <span className="dk-section-count mono">{section.items.length}</span>
                      </div>
                      {section.id === 'unused' && (
                        <button
                          type="button"
                          className="dk-section-action"
                          onClick={() => void bulk('pruneVolumes')}
                          disabled={Boolean(acting) || loading}
                        >
                          <Icon name="trash" width={12} height={12} />
                          <span>{t('Prune unused', 'Limpiar sin usar')}</span>
                        </button>
                      )}
                    </div>
                    <div className="dk-surface" role="list">
                      {section.items.map((volume) => (
                        <VolumeRow
                          key={volume.name}
                          volume={volume}
                          selected={selectedVolumes.has(volume.name)}
                          acting={acting}
                          onToggleSelect={() => toggleVolume(volume.name)}
                          onDelete={() => void removeVolume(volume)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="dk-surface">
              <div className="dk-surface-head">
                <label className="dk-surface-select-all">
                  <SelectAllCheckbox
                    checked={allVolumesSelected}
                    indeterminate={!allVolumesSelected && someVolumesSelected}
                    onChange={toggleAllVolumes}
                    label={t('Select all volumes', 'Seleccionar todos los volúmenes')}
                    disabled={visibleVolumeNames.length === 0}
                  />
                  <span>
                    {filteredVolumes.length === 1
                      ? t('{count} volume', '{count} volumen', { count: filteredVolumes.length })
                      : t('{count} volumes', '{count} volúmenes', { count: filteredVolumes.length })}
                  </span>
                </label>
              </div>
              <div role="list">
                {filteredVolumes.map((volume) => (
                  <VolumeRow
                    key={volume.name}
                    volume={volume}
                    selected={selectedVolumes.has(volume.name)}
                    acting={acting}
                    onToggleSelect={() => toggleVolume(volume.name)}
                    onDelete={() => void removeVolume(volume)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {shellContainer && (
        <div className="drawer-backdrop" onClick={closeShellDrawer}>
          <aside
            className="drawer docker-shell-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="drawer-head dk-drawer-head">
              <div className="dk-drawer-title-group">
                <div className="dk-row-icon tone-ok" aria-hidden="true">
                  <Icon name="terminal" width={15} height={15} />
                </div>
                <div className="dk-drawer-heading">
                  <div className="dk-drawer-title-line">
                    <h2 className="mono">{shellContainer.name}</h2>
                    <span className="dk-tag dk-tag-mono mono">shell</span>
                  </div>
                  <p className="muted mono">{shellContainer.image}</p>
                </div>
              </div>
              <div className="dk-drawer-head-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => openContainer(shellContainer)}
                >
                  <Icon name="file" width={12} height={12} />
                  <span>{t('Logs', 'Logs')}</span>
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={closeShellDrawer}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>
            <div className="docker-shell-body">
              <TerminalSession
                key={shellContainer.name}
                resolved={resolved}
                container={shellContainer.name}
                shell="auto"
                sessionKey={`xj-docker-shell-${shellContainer.name}`}
              />
            </div>
          </aside>
        </div>
      )}

      {logContainer && (
        <div className="drawer-backdrop" onClick={closeLogDrawer}>
          <aside className="drawer dk-inspect-drawer" onClick={(event) => event.stopPropagation()}>
            <header className="drawer-head dk-drawer-head">
              <div className="dk-drawer-title-group">
                <div className={`dk-row-icon tone-${containerTone(logContainer)}`} aria-hidden="true">
                  <Icon name="box" width={15} height={15} />
                </div>
                <div className="dk-drawer-heading">
                  <div className="dk-drawer-title-line">
                    <h2 className="mono">{logContainer.name}</h2>
                    <span className={`dk-signal-pill tone-${containerTone(logContainer)}`}>
                      <span className={`dk-status-dot tone-${containerTone(logContainer)}`} />
                      <span>{containerStateLabel(logContainer.state, t)}</span>
                    </span>
                    {logContainer.health && (
                      <span className={`dk-signal-pill tone-${healthTone(logContainer.health)}`}>
                        {healthLabel(logContainer.health, t)}
                      </span>
                    )}
                  </div>
                  <p className="muted mono">
                    {logContainer.image} · {logContainer.id.slice(0, 12)}
                  </p>
                </div>
              </div>

              <div className="dk-drawer-head-actions">
                {logContainer.state === 'running' ? (
                  <>
                    <button
                      type="button"
                      className="dk-icon-action"
                      disabled={Boolean(acting) || terminalEnabled === false}
                      onClick={() => openShell(logContainer)}
                      title={
                        terminalEnabled === false
                          ? t('Terminal is disabled on the backend', 'La terminal está deshabilitada en el backend')
                          : t('Open shell', 'Abrir terminal')
                      }
                      aria-label={t('Open shell', 'Abrir terminal')}
                    >
                      <Icon name="terminal" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="dk-icon-action"
                      disabled={Boolean(acting)}
                      onClick={() => void act(logContainer, 'restart')}
                      title={t('Restart', 'Reiniciar')}
                      aria-label={t('Restart', 'Reiniciar')}
                    >
                      <Icon name="refresh" width={13} height={13} />
                    </button>
                    <button
                      type="button"
                      className="dk-icon-action is-warn"
                      disabled={Boolean(acting)}
                      onClick={() => void act(logContainer, 'stop')}
                      title={t('Stop', 'Detener')}
                      aria-label={t('Stop', 'Detener')}
                    >
                      <Icon name="stop" width={11} height={11} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="dk-icon-action is-ok"
                    disabled={Boolean(acting)}
                    onClick={() => void act(logContainer, 'start')}
                    title={t('Start', 'Iniciar')}
                    aria-label={t('Start', 'Iniciar')}
                  >
                    <Icon name="play" width={12} height={12} />
                  </button>
                )}
                <button
                  className="icon-btn"
                  type="button"
                  onClick={closeLogDrawer}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            <div className="dk-drawer-subbar">
              <div className="dk-segmented" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'logs'}
                  className={`dk-segmented-btn${detailTab === 'logs' ? ' is-active' : ''}`}
                  onClick={() => setDetailTab('logs')}
                >
                  <Icon name="file" width={13} height={13} />
                  <span>{t('Logs', 'Logs')}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'details'}
                  className={`dk-segmented-btn${detailTab === 'details' ? ' is-active' : ''}`}
                  onClick={() => setDetailTab('details')}
                >
                  <Icon name="code" width={13} height={13} />
                  <span>{t('Details', 'Detalles')}</span>
                </button>
              </div>

              {logContainer.state === 'running' && logContainerStats && (
                <div className="dk-metrics-group">
                  {logContainerStats.cpuPercent !== null &&
                    logContainerStats.cpuPercent !== undefined && (
                      <span className="dk-metric-pill mono">
                        <span className="dk-metric-label">CPU</span>
                        <span className="dk-metric-val">
                          {logContainerStats.cpuPercent.toFixed(1)}%
                        </span>
                      </span>
                    )}
                  {logContainerStats.memoryUsage && (
                    <span className="dk-metric-pill mono">
                      <span className="dk-metric-label">MEM</span>
                      <span className="dk-metric-val">
                        {compactMemoryUsage(logContainerStats.memoryUsage)}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {detailTab === 'logs' ? (
              <>
                <div className="drawer-toolbar dk-log-toolbar">
                  <div className="dk-search-wrap dk-drawer-search">
                    <Icon name="search" width={13} height={13} />
                    <input
                      type="search"
                      placeholder={t('Filter log output…', 'Filtrar líneas de log…')}
                      value={logFilter}
                      onChange={(event) => setLogFilter(event.target.value)}
                    />
                    {logFilter && (
                      <button
                        type="button"
                        className="dk-search-clear"
                        onClick={() => setLogFilter('')}
                        aria-label={t('Clear filter', 'Limpiar filtro')}
                      >
                        <Icon name="x" width={12} height={12} />
                      </button>
                    )}
                  </div>

                  <div className="drawer-actions">
                    <select
                      className="dk-select"
                      value={logTail}
                      onChange={(event) => setLogTail(Number(event.target.value))}
                      aria-label={t('Number of log lines', 'Cantidad de líneas de log')}
                    >
                      {[100, 200, 500, 1000, 2000].map((value) => (
                        <option key={value} value={value}>
                          {t('last {count}', 'últimas {count}', { count: value })}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={`dk-icon-action${logWrap ? ' is-active' : ''}`}
                      onClick={() => setLogWrap((curr) => !curr)}
                      title={
                        logWrap
                          ? t('Disable line wrap', 'Desactivar ajuste de línea')
                          : t('Enable line wrap', 'Activar ajuste de línea')
                      }
                      aria-label={t('Toggle line wrap', 'Alternar ajuste de línea')}
                    >
                      <Icon name="wrap" width={13} height={13} />
                    </button>
                    <button
                      className={`btn btn-ghost btn-sm dk-refresh-btn${logsLoading ? ' is-loading' : ''}`}
                      type="button"
                      onClick={() => void loadLogs(logContainer.id, logTail)}
                      disabled={logsLoading}
                    >
                      <Icon name="refresh" width={12} height={12} />
                      <span>{t('Refresh', 'Actualizar')}</span>
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => void copyLogs()}
                      disabled={!filteredLogText}
                    >
                      <Icon name={copiedLogs ? 'check' : 'copy'} width={12} height={12} />
                      <span>{copiedLogs ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}</span>
                    </button>
                  </div>
                </div>

                {logsError ? (
                  <div className="dk-drawer-alert">
                    <div className="alert alert-tight">{logsError}</div>
                  </div>
                ) : (
                  <pre className={`log-view dk-log-view${logWrap ? '' : ' is-nowrap'}`}>
                    {logsLoading && !logs
                      ? t('Loading logs…', 'Cargando logs…')
                      : filteredLogText ||
                        (logFilterTerm
                          ? t('No log lines match your filter.', 'Ninguna línea coincide con el filtro.')
                          : t('No logs.', 'Sin logs.'))}
                  </pre>
                )}

                <footer className="drawer-foot">
                  <span className="image-line" title={logContainer.command}>
                    {logContainer.command}
                  </span>
                  <span className="muted mono">
                    {logFilterTerm
                      ? t('{shown}/{total} lines', '{shown}/{total} líneas', {
                          shown: filteredLogLines.length,
                          total: allLogLines.length,
                        })
                      : t('last {count} lines', 'últimas {count} líneas', { count: logTail })}
                  </span>
                </footer>
              </>
            ) : (
              <div className="dk-details">
                <section className="dk-detail-section">
                  <div className="dk-section-head">
                    <span className="dk-section-title">{t('Container', 'Contenedor')}</span>
                  </div>
                  <div className="dk-kv-surface">
                    <DetailRow label="id" value={logContainer.id} copyable />
                    <DetailRow label={t('command', 'comando')} value={logContainer.command} copyable />
                    <DetailRow label={t('created', 'creado')} value={logContainer.createdAt} />
                    <DetailRow label={t('started', 'iniciado')} value={logContainer.startedAt ?? ''} />
                    <DetailRow
                      label={t('finished', 'finalizado')}
                      value={logContainer.finishedAt ?? ''}
                    />
                  </div>
                </section>

                {(logContainer.composeProject || logContainer.composeConfigFiles.length > 0) && (
                  <section className="dk-detail-section">
                    <div className="dk-section-head">
                      <span className="dk-section-title">Compose</span>
                    </div>
                    <div className="dk-kv-surface">
                      <DetailRow
                        label={t('project', 'proyecto')}
                        value={logContainer.composeProject ?? ''}
                      />
                      <DetailRow
                        label={t('service', 'servicio')}
                        value={logContainer.composeService ?? ''}
                      />
                      <DetailRow
                        label={t('working dir', 'directorio de trabajo')}
                        value={logContainer.composeWorkingDir ?? ''}
                        copyable
                      />
                      <DetailRow
                        label={t('config files', 'archivos de configuración')}
                        value={logContainer.composeConfigFiles.join(', ')}
                      />
                    </div>
                  </section>
                )}

                <section className="dk-detail-section">
                  <div className="dk-section-head">
                    <span className="dk-section-title">{t('Ports', 'Puertos')}</span>
                    <span className="dk-section-count mono">{logContainer.ports.length}</span>
                  </div>
                  {logContainer.ports.length > 0 ? (
                    <div className="dk-kv-surface">
                      {logContainer.ports.map((port, index) => (
                        <DetailRow
                          key={`${fullPortLabel(port)}-${index}`}
                          label={fullPortLabel(port)}
                          value={port.hostIp ?? '—'}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="muted dk-detail-empty">
                      {t('No published ports.', 'Sin puertos publicados.')}
                    </p>
                  )}
                </section>

                <section className="dk-detail-section">
                  <div className="dk-section-head">
                    <span className="dk-section-title">{t('Networks', 'Redes')}</span>
                    <span className="dk-section-count mono">{logContainer.networks.length}</span>
                  </div>
                  {logContainer.networks.length > 0 ? (
                    <div className="dk-chip-list">
                      {logContainer.networks.map((network) => (
                        <span key={network} className="dk-tag dk-tag-mono mono">
                          {network}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="muted dk-detail-empty">{t('No networks.', 'Sin redes.')}</p>
                  )}
                </section>

                <section className="dk-detail-section">
                  <div className="dk-section-head">
                    <span className="dk-section-title">{t('Mounts', 'Montajes')}</span>
                    <span className="dk-section-count mono">{logContainer.mounts.length}</span>
                  </div>
                  <MountList mounts={logContainer.mounts} />
                </section>

                <section className="dk-detail-section">
                  <div className="dk-detail-head-row">
                    <div className="dk-section-head">
                      <span className="dk-section-title">{t('Environment', 'Entorno')}</span>
                      <span className="dk-section-count mono">{logContainer.env.length}</span>
                    </div>
                    {logContainer.env.length > 5 && (
                      <div className="dk-search-wrap dk-env-search">
                        <Icon name="search" width={12} height={12} />
                        <input
                          type="search"
                          placeholder={t('Filter env…', 'Filtrar env…')}
                          value={envFilter}
                          onChange={(event) => setEnvFilter(event.target.value)}
                        />
                        {envFilter && (
                          <button
                            type="button"
                            className="dk-search-clear"
                            onClick={() => setEnvFilter('')}
                            aria-label={t('Clear', 'Limpiar')}
                          >
                            <Icon name="x" width={11} height={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {filteredEnv.length > 0 ? (
                    <div className="dk-kv-surface">
                      {filteredEnv.map((entry) => {
                        const pair = splitEnv(entry);
                        return (
                          <DetailRow key={entry} label={pair.key} value={pair.value} copyable />
                        );
                      })}
                    </div>
                  ) : (
                    <p className="muted dk-detail-empty">
                      {logContainer.env.length === 0
                        ? t('No environment variables.', 'Sin variables de entorno.')
                        : t('No matching variables.', 'Ninguna variable coincide.')}
                    </p>
                  )}
                </section>

                <section className="dk-detail-section">
                  <div className="dk-section-head">
                    <span className="dk-section-title">{t('Labels', 'Etiquetas')}</span>
                    <span className="dk-section-count mono">
                      {Object.keys(logContainer.labels).length}
                    </span>
                  </div>
                  {Object.keys(logContainer.labels).length > 0 ? (
                    <div className="dk-kv-surface">
                      {Object.entries(logContainer.labels).map(([key, value]) => (
                        <DetailRow key={key} label={key} value={value} />
                      ))}
                    </div>
                  ) : (
                    <p className="muted dk-detail-empty">{t('No labels.', 'Sin etiquetas.')}</p>
                  )}
                </section>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
