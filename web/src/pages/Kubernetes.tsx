import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useIntegrationAccounts } from '../accounts';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import { useI18n } from '../lib/i18n';
import { readQueryCache, writeQueryCache } from '../lib/queryCache';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';
import {
  api,
  formatAge,
  formatBytes,
  type Deployment,
  type KubeEvent,
  type KubeLogRecording,
  type KubeSecret,
  type KubeSecretDetail,
  type KubeStatus,
  type KubeTunnel,
  type Pod,
} from '../lib/api';

type Tab = 'pods' | 'deployments' | 'secrets' | 'events' | 'tunnels';
type PodDrawerTab = 'overview' | 'logs' | 'manifest';
type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

function k8sCacheKey(kind: string, account: number | null, suffix = ''): string {
  return `k8s:${kind}:${account ?? 'default'}${suffix ? `:${suffix}` : ''}`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function podStatusTone(status: string): Tone {
  if (status === 'Running' || status === 'Active') return 'ok';
  if (status === 'Completed' || status === 'Succeeded') return 'neutral';
  if (
    ['Pending', 'ContainerCreating', 'PodInitializing', 'Terminating', 'NotReady'].includes(status)
  ) {
    return 'warn';
  }
  return 'bad';
}

function isPodDone(pod: Pod): boolean {
  return pod.status === 'Completed' || pod.status === 'Succeeded';
}

function isPodUnhealthy(pod: Pod): boolean {
  const tone = podStatusTone(pod.status);
  if (tone === 'bad' || tone === 'warn') return true;
  const [readyCount, totalCount] = parseReadyRatio(pod.ready);
  if (totalCount > 0 && readyCount < totalCount && !isPodDone(pod)) return true;
  return false;
}

function isPodPulseStatus(status: string): boolean {
  return ['Pending', 'ContainerCreating', 'PodInitializing', 'Terminating'].includes(status);
}

function podVisual(pod: Pod): { icon: IconName; className: string } {
  const tone = podStatusTone(pod.status);
  if (tone === 'ok') return { icon: 'box', className: 'is-ok' };
  if (tone === 'warn') return { icon: 'clock', className: 'is-warn' };
  if (tone === 'bad') return { icon: 'alert-triangle', className: 'is-bad' };
  return { icon: 'check', className: 'is-neutral' };
}

function parseReadyRatio(ready: string): [number, number] {
  const [left, right] = ready.split('/').map(Number);
  return [Number.isFinite(left) ? left : 0, Number.isFinite(right) ? right : 0];
}

function deploymentStatus(dep: Deployment): {
  kind: 'healthy' | 'progressing' | 'degraded' | 'scaled-zero';
  tone: Tone;
} {
  if (dep.replicas === 0) return { kind: 'scaled-zero', tone: 'neutral' };
  if (dep.readyCount >= dep.replicas && dep.available >= dep.replicas && dep.updated >= dep.replicas) {
    return { kind: 'healthy', tone: 'ok' };
  }
  if (dep.updated < dep.replicas) {
    return { kind: 'progressing', tone: 'warn' };
  }
  return { kind: 'degraded', tone: dep.readyCount === 0 ? 'bad' : 'warn' };
}

function isDeploymentDegraded(dep: Deployment): boolean {
  const state = deploymentStatus(dep);
  return state.kind === 'degraded' || state.kind === 'progressing';
}

function shortImage(image?: string): string {
  if (!image) return '—';
  const cleaned = image.split('@')[0] ?? image;
  const segments = cleaned.split('/');
  if (segments.length <= 2) return cleaned;
  return segments.slice(-2).join('/');
}

function isoAge(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function podKey(pod: Pick<Pod, 'namespace' | 'name'>): string {
  return `${pod.namespace}/${pod.name}`;
}

function deploymentKey(dep: Pick<Deployment, 'namespace' | 'name'>): string {
  return `${dep.namespace}/${dep.name}`;
}

function secretKey(secret: Pick<KubeSecret, 'namespace' | 'name'>): string {
  return `${secret.namespace}/${secret.name}`;
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <div className="git-setup-wrap">
      <div className="git-setup-card">
        <div className="git-setup-icon">
          <Icon name="kubernetes" width={22} height={22} />
        </div>
        <div className="git-setup-body">
          <h2>
            {t(
              'Connect a Kubernetes cluster to browse workloads',
              'Conectá un clúster de Kubernetes para explorar cargas de trabajo',
            )}
          </h2>
          <p className="muted-block">
            {t(
              'Inspect pods, deployments, events, live logs, YAML manifests, and local port forwards directly via ',
              'Inspeccioná pods, deployments, eventos, logs en vivo, manifiestos YAML y port forwards locales directamente con ',
            )}
            <code>@kubernetes/client-node</code>
            {t(' — no ', ' — sin necesidad de ')}
            <code>kubectl</code>
            {t(' required.', '.')}
          </p>
          <ol className="git-setup-steps">
            <li>
              {t(
                'Add a Kubernetes kubeconfig in Settings → Integrations with its file path and optional context.',
                'Agregá un kubeconfig de Kubernetes en Configuración → Integraciones con su ruta de archivo y contexto opcional.',
              )}
            </li>
            <li>
              {t(
                'Or configure a default kubeconfig path in Settings → Application, then reload this view.',
                'O configurá una ruta de kubeconfig por defecto en Configuración → Aplicación y recargá esta vista.',
              )}
            </li>
          </ol>
          <div className="git-setup-actions">
            <Link className="btn btn-primary" to="/settings">
              <Icon name="settings" width={14} height={14} />
              {t('Open Settings', 'Abrir Configuración')}
            </Link>
          </div>
        </div>
      </div>
      {error && <div className="alert mt">{error}</div>}
    </div>
  );
}

function PodRowCard({
  pod,
  focused,
  activeTunnels,
  activeRecording,
  onFocus,
  onOpenOverview,
  onOpenLogs,
  onForward,
}: {
  pod: Pod;
  focused: boolean;
  activeTunnels: KubeTunnel[];
  activeRecording: KubeLogRecording | undefined;
  onFocus: () => void;
  onOpenOverview: () => void;
  onOpenLogs: () => void;
  onForward: () => void;
}) {
  const { t } = useI18n();
  const tone = podStatusTone(pod.status);
  const done = isPodDone(pod);
  const visual = podVisual(pod);
  const [readyCount, totalCount] = parseReadyRatio(pod.ready);
  const readyOk = totalCount === 0 || readyCount >= totalCount || done;

  const rowClasses = [
    'kube-row',
    done ? 'is-done' : '',
    tone === 'bad' ? 'is-bad' : '',
    tone === 'warn' ? 'is-warn' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      role="listitem"
      data-kube-key={podKey(pod)}
      onMouseEnter={onFocus}
      onClick={onOpenOverview}
    >
      <div className={`kube-state-icon ${visual.className}`} title={pod.status} aria-hidden="true">
        <Icon name={visual.icon} width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <span className="jira-key-pill mono" title={t('Namespace', 'Namespace')}>
            {pod.namespace}
          </span>
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={pod.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpenOverview();
            }}
          >
            {pod.name}
          </button>

          {(pod.restarts > 0 || activeTunnels.length > 0 || activeRecording) && (
            <div className="git-pr-inline-tags">
              {pod.restarts > 0 && (
                <span
                  className={`jira-due-tag ${pod.restarts >= 5 ? 'is-overdue' : 'is-soon'}`}
                  title={t('{count} container restarts', '{count} reinicios de contenedor', {
                    count: pod.restarts,
                  })}
                >
                  <Icon name="refresh" width={10} height={10} />
                  {pod.restarts === 1
                    ? t('1 restart', '1 reinicio')
                    : t('{count} restarts', '{count} reinicios', { count: pod.restarts })}
                </span>
              )}
              {activeTunnels.map((tunnel) => (
                <span
                  key={tunnel.id}
                  className="kube-live-tag is-tunnel mono"
                  title={`127.0.0.1:${tunnel.localPort} → :${tunnel.remotePort}`}
                >
                  <Icon name="http" width={10} height={10} />:{tunnel.localPort}
                </span>
              ))}
              {activeRecording && (
                <span
                  className="kube-live-tag is-rec"
                  title={t('Recording logs to {path}', 'Grabando logs en {path}', {
                    path: activeRecording.filePath,
                  })}
                >
                  <span className="git-status-dot tone-bad is-pulse" />
                  REC
                </span>
              )}
            </div>
          )}
        </div>

        <div className="git-pr-meta-line">
          <span
            className="git-pr-id mono kube-meta-image"
            title={pod.containers.map((c) => `${c.name}: ${c.image}`).join('\n')}
          >
            {shortImage(pod.containers[0]?.image)}
            {pod.containers.length > 1 ? ` +${pod.containers.length - 1}` : ''}
          </span>
          {pod.node && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="kube-meta-chip mono" title={t('Node: {node}', 'Nodo: {node}', { node: pod.node })}>
                <Icon name="server" width={11} height={11} />
                <span>{pod.node}</span>
              </span>
            </>
          )}
          {pod.containers.length > 1 && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="jira-meta-type">
                {t('{count} containers', '{count} contenedores', { count: pod.containers.length })}
              </span>
            </>
          )}
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-meta-time mono" title={t('Age', 'Antigüedad')}>
            {formatAge(pod.ageSeconds)}
          </span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span
          className={`git-signal-pill mono${readyOk ? '' : ' tone-warn'}`}
          title={t('{ready} containers ready', '{ready} contenedores listos', { ready: pod.ready })}
        >
          {pod.ready}
        </span>
        <span className={`git-signal-pill tone-${tone}`}>
          <span
            className={`git-status-dot tone-${tone}${isPodPulseStatus(pod.status) ? ' is-pulse' : ''}`}
          />
          <span>{pod.status}</span>
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="icon-link"
          onClick={onOpenLogs}
          title={t('View logs (L)', 'Ver logs (L)')}
          aria-label={t('View logs', 'Ver logs')}
        >
          <Icon name="terminal" width={14} height={14} />
        </button>
        <button
          type="button"
          className="icon-link"
          onClick={onForward}
          title={t('Port forward (F)', 'Port forward (F)')}
          aria-label={t('Port forward', 'Port forward')}
        >
          <Icon name="http" width={14} height={14} />
        </button>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpenOverview}
          title={t('Inspect pod details (Enter)', 'Inspeccionar detalles del pod (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function DeploymentRowCard({
  dep,
  focused,
  matchingPodCount,
  onFocus,
  onOpen,
  onFilterPods,
  onForward,
}: {
  dep: Deployment;
  focused: boolean;
  matchingPodCount: number;
  onFocus: () => void;
  onOpen: () => void;
  onFilterPods: () => void;
  onForward: () => void;
}) {
  const { t } = useI18n();
  const state = deploymentStatus(dep);
  const pct = dep.replicas > 0 ? Math.min(100, Math.round((dep.readyCount / dep.replicas) * 100)) : 0;
  const label =
    state.kind === 'healthy'
      ? t('Healthy', 'Saludable')
      : state.kind === 'progressing'
        ? t('Rollout', 'Desplegando')
        : state.kind === 'degraded'
          ? t('Degraded', 'Degradado')
          : t('Scaled 0', 'Escalado a 0');

  const rowClasses = [
    'kube-row',
    state.kind === 'scaled-zero' ? 'is-done' : '',
    state.tone === 'bad' ? 'is-bad' : '',
    state.tone === 'warn' ? 'is-warn' : '',
    focused ? 'is-focused' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClasses}
      role="listitem"
      data-kube-key={deploymentKey(dep)}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div
        className={`kube-state-icon is-${state.tone}`}
        title={label}
        aria-hidden="true"
      >
        <Icon name="layers" width={15} height={15} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <span className="jira-key-pill mono">{dep.namespace}</span>
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={dep.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {dep.name}
          </button>
          {state.kind === 'progressing' && (
            <div className="git-pr-inline-tags">
              <span className="jira-due-tag is-soon">
                {t('Updated {updated}/{replicas}', 'Actualizados {updated}/{replicas}', {
                  updated: dep.updated,
                  replicas: dep.replicas,
                })}
              </span>
            </div>
          )}
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono kube-meta-image" title={dep.images.join('\n')}>
            {shortImage(dep.images[0])}
            {dep.images.length > 1 ? ` +${dep.images.length - 1}` : ''}
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="jira-meta-type mono">
            {t('upd {updated} · avail {available}', 'act {updated} · disp {available}', {
              updated: dep.updated,
              available: dep.available,
            })}
          </span>
          {matchingPodCount > 0 && (
            <>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="jira-meta-type">
                {matchingPodCount === 1
                  ? t('1 pod', '1 pod')
                  : t('{count} pods', '{count} pods', { count: matchingPodCount })}
              </span>
            </>
          )}
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-meta-time mono">{formatAge(dep.ageSeconds)}</span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span
          className={`kube-replica-pill mono tone-${state.tone}`}
          title={t('{ready} replicas ready', '{ready} réplicas listas', { ready: dep.ready })}
        >
          <span className="kube-replica-bar" aria-hidden="true">
            <span className={`kube-replica-fill tone-${state.tone}`} style={{ width: `${pct}%` }} />
          </span>
          <span>{dep.ready}</span>
        </span>
        <span className={`git-signal-pill tone-${state.tone}`}>
          <span
            className={`git-status-dot tone-${state.tone}${state.kind === 'progressing' ? ' is-pulse' : ''}`}
          />
          <span>{label}</span>
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="icon-link"
          onClick={onFilterPods}
          title={t('Show matching pods', 'Ver pods relacionados')}
          aria-label={t('Show matching pods', 'Ver pods relacionados')}
        >
          <Icon name="box" width={14} height={14} />
        </button>
        <button
          type="button"
          className="icon-link"
          onClick={onForward}
          title={t('Port forward (F)', 'Port forward (F)')}
          aria-label={t('Port forward', 'Port forward')}
        >
          <Icon name="http" width={14} height={14} />
        </button>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect deployment (Enter)', 'Inspeccionar deployment (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function EventRowCard({
  event,
  linkedPod,
  onOpenPod,
}: {
  event: KubeEvent;
  linkedPod: Pod | undefined;
  onOpenPod: (pod: Pod) => void;
}) {
  const { t } = useI18n();
  const isWarning = event.type === 'Warning';

  return (
    <div
      className={`kube-event-row${isWarning ? ' is-warn' : ''}${linkedPod ? ' is-clickable' : ''}`}
      role="listitem"
      onClick={linkedPod ? () => onOpenPod(linkedPod) : undefined}
    >
      <div
        className={`kube-state-icon ${isWarning ? 'is-warn' : 'is-neutral'}`}
        title={event.type}
        aria-hidden="true"
      >
        <Icon name={isWarning ? 'alert-triangle' : 'bell'} width={14} height={14} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <span className="jira-key-pill mono">{event.namespace}</span>
          <strong className="kube-event-reason">{event.reason}</strong>
          <span className="kube-object-chip mono" title={event.object}>
            {event.object}
          </span>
        </div>
        <p className="kube-event-message" title={event.message}>
          {event.message || '—'}
        </p>
      </div>

      <div className="git-pr-signals">
        <span className={`git-signal-pill tone-${isWarning ? 'warn' : 'neutral'}`}>
          <span className={`git-status-dot tone-${isWarning ? 'warn' : 'neutral'}`} />
          <span>{event.type}</span>
        </span>
        <span className="git-meta-time mono" title={t('Age', 'Antigüedad')}>
          {formatAge(event.ageSeconds)}
        </span>
      </div>
    </div>
  );
}

function PodDetailDrawer({
  pod,
  initialTab,
  initialContainer,
  context,
  accountId,
  events,
  tunnels,
  recordings,
  onClose,
  onForward,
  onStartRecording,
  onStopRecording,
  onStopTunnel,
}: {
  pod: Pod;
  initialTab: PodDrawerTab;
  initialContainer?: string;
  context: string;
  accountId: number | null;
  events: KubeEvent[];
  tunnels: KubeTunnel[];
  recordings: KubeLogRecording[];
  onClose: () => void;
  onForward: (pod: Pod) => void;
  onStartRecording: (pod: Pod, container: string) => Promise<void>;
  onStopRecording: (recording: KubeLogRecording) => Promise<void>;
  onStopTunnel: (tunnel: KubeTunnel) => Promise<void>;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [drawerTab, setDrawerTab] = useState<PodDrawerTab>(initialTab);
  const [container, setContainer] = useState(
    initialContainer || pod.containers[0]?.name || '',
  );
  const [tailLines, setTailLines] = useState(200);
  const [wrapLines, setWrapLines] = useState(true);
  const [logSearch, setLogSearch] = useState('');
  const [logs, setLogs] = useState('');
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const [manifest, setManifest] = useState<string | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestSearch, setManifestSearch] = useState('');
  const [manifestWrap, setManifestWrap] = useState(false);

  const tone = podStatusTone(pod.status);
  const visual = podVisual(pod);

  useSetViewContext({
    page: 'Kubernetes',
    route: '/kubernetes',
    summary: `Pod ${pod.namespace}/${pod.name} (${pod.status})`,
    details: {
      Context: context || undefined,
      Namespace: pod.namespace,
      Status: pod.status,
      Ready: pod.ready,
      Restarts: String(pod.restarts),
      Node: pod.node ?? undefined,
      Containers: pod.containers.map((c) => `${c.name} (${c.state})`),
    },
  });

  const podIdentityRef = useRef(`${pod.namespace}/${pod.name}`);
  const firstContainerName = pod.containers[0]?.name ?? '';

  useEffect(() => {
    setDrawerTab(initialTab);
  }, [initialTab, pod.namespace, pod.name]);

  useEffect(() => {
    const nextIdentity = `${pod.namespace}/${pod.name}`;
    if (podIdentityRef.current === nextIdentity) return;
    podIdentityRef.current = nextIdentity;
    setContainer(initialContainer || firstContainerName);
    setLogs('');
    setLogsError(null);
    setManifest(null);
    setManifestError(null);
    setLogSearch('');
    setManifestSearch('');
  }, [pod.namespace, pod.name, initialContainer, firstContainerName]);

  useEffect(() => {
    if (initialContainer) setContainer(initialContainer);
  }, [initialContainer]);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const data = await api.k8s.logs(
        context,
        pod.namespace,
        pod.name,
        container || undefined,
        tailLines,
        accountId ?? undefined,
      );
      setLogs(data.logs);
      setLogsError(null);
    } catch (err) {
      setLogs('');
      setLogsError(
        err instanceof Error
          ? err.message
          : t('Could not read the logs', 'No se pudieron leer los logs'),
      );
    } finally {
      setLogsLoading(false);
    }
  }, [accountId, context, pod.namespace, pod.name, container, tailLines, t]);

  useEffect(() => {
    if (drawerTab === 'logs') {
      void loadLogs();
    }
  }, [drawerTab, loadLogs]);

  useEffect(() => {
    if (drawerTab !== 'manifest' || manifest !== null || manifestError !== null) return;
    let alive = true;
    setManifestLoading(true);
    api.k8s
      .manifest(pod.namespace, pod.name, context || undefined, accountId ?? undefined)
      .then((data) => {
        if (alive) setManifest(data.yaml);
      })
      .catch((err: unknown) => {
        if (alive) {
          setManifestError(
            err instanceof Error
              ? err.message
              : t('Could not read the manifest', 'No se pudo leer el manifiesto'),
          );
        }
      })
      .finally(() => {
        if (alive) setManifestLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [drawerTab, manifest, manifestError, pod.namespace, pod.name, context, accountId, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = isEditableTarget(event.target);
      const isEscape = event.key === 'Escape';
      const isCloseKey = !isEscape && !typing && event.key.toLowerCase() === 'q';
      if (!isEscape && !isCloseKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const podEvents = useMemo(
    () =>
      events.filter(
        (ev) => ev.namespace === pod.namespace && ev.object === `Pod/${pod.name}`,
      ),
    [events, pod.namespace, pod.name],
  );

  const podTunnels = useMemo(
    () =>
      tunnels.filter(
        (tunnel) =>
          tunnel.kind === 'pod' &&
          tunnel.namespace === pod.namespace &&
          tunnel.target === pod.name,
      ),
    [tunnels, pod.namespace, pod.name],
  );

  const activeRecording = useMemo(
    () =>
      recordings.find(
        (recording) =>
          recording.status === 'recording' &&
          recording.namespace === pod.namespace &&
          recording.pod === pod.name &&
          recording.container === container,
      ),
    [recordings, pod.namespace, pod.name, container],
  );

  const anyPodRecording = useMemo(
    () =>
      recordings.some(
        (recording) =>
          recording.status === 'recording' &&
          recording.namespace === pod.namespace &&
          recording.pod === pod.name,
      ),
    [recordings, pod.namespace, pod.name],
  );

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q || !logs) return { text: logs, matched: null as number | null, total: logs ? logs.split('\n').length : 0 };
    const lines = logs.split('\n');
    const kept = lines.filter((line) => line.toLowerCase().includes(q));
    return { text: kept.join('\n'), matched: kept.length, total: lines.length };
  }, [logs, logSearch]);

  const filteredManifest = useMemo(() => {
    if (!manifest) return '';
    const q = manifestSearch.trim().toLowerCase();
    if (!q) return manifest;
    return manifest
      .split('\n')
      .filter((line) => line.toLowerCase().includes(q))
      .join('\n');
  }, [manifest, manifestSearch]);

  const activeContainerObj =
    pod.containers.find((item) => item.name === container) ?? pod.containers[0];

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(label);
    } catch {
      ui.toast(t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'), 'danger');
    }
  };

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(filteredLogs.text);
      setCopiedLogs(true);
      window.setTimeout(() => setCopiedLogs(false), 1500);
    } catch {
      setCopiedLogs(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer jira-detail-drawer kube-detail-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('{name} details', 'Detalles de {name}', { name: pod.name })}
      >
        <header className="jira-drawer-head">
          <div className="jira-drawer-head-top">
            <div className="jira-drawer-crumb">
              <span className={`kube-state-icon kube-state-icon-sm ${visual.className}`}>
                <Icon name={visual.icon} width={13} height={13} />
              </span>
              <span className="jira-key-pill mono">{pod.namespace}</span>
              {pod.node && (
                <>
                  <span className="git-meta-sep" aria-hidden="true">·</span>
                  <span className="mono muted jira-drawer-project">{pod.node}</span>
                </>
              )}
              {pod.restarts > 0 && (
                <span
                  className={`jira-due-tag ${pod.restarts >= 5 ? 'is-overdue' : 'is-soon'}`}
                >
                  {pod.restarts === 1
                    ? t('1 restart', '1 reinicio')
                    : t('{count} restarts', '{count} reinicios', { count: pod.restarts })}
                </span>
              )}
            </div>

            <div className="jira-detail-head-actions">
              <span className={`git-signal-pill tone-${tone}`}>
                <span
                  className={`git-status-dot tone-${tone}${isPodPulseStatus(pod.status) ? ' is-pulse' : ''}`}
                />
                <span>{pod.status}</span>
              </span>
              <button
                className="icon-link"
                type="button"
                title={t('Copy pod name', 'Copiar nombre del pod')}
                aria-label={t('Copy pod name', 'Copiar nombre del pod')}
                onClick={() => void copyText(pod.name, t('Pod name copied', 'Nombre del pod copiado'))}
              >
                <Icon name="copy" width={14} height={14} />
              </button>
              <button
                className="icon-link"
                type="button"
                title={t('Port forward this pod', 'Redirigir puerto de este pod')}
                aria-label={t('Port forward', 'Port forward')}
                onClick={() => {
                  onForward(pod);
                  onClose();
                }}
              >
                <Icon name="http" width={14} height={14} />
              </button>
              <button
                className="icon-btn"
                type="button"
                onClick={onClose}
                title={t('Close (Esc)', 'Cerrar (Esc)')}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={15} height={15} />
              </button>
            </div>
          </div>

          <div className="kube-drawer-title-row">
            <h2 className="jira-drawer-title mono">{pod.name}</h2>
            <div className="git-segmented kube-drawer-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'overview'}
                className={`git-segmented-btn${drawerTab === 'overview' ? ' is-active' : ''}`}
                onClick={() => setDrawerTab('overview')}
              >
                <Icon name="box" width={13} height={13} />
                <span>{t('Overview', 'Resumen')}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'logs'}
                className={`git-segmented-btn${drawerTab === 'logs' ? ' is-active' : ''}`}
                onClick={() => setDrawerTab('logs')}
              >
                <Icon name="terminal" width={13} height={13} />
                <span>{t('Logs', 'Logs')}</span>
                {anyPodRecording && <span className="git-status-dot tone-bad is-pulse" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'manifest'}
                className={`git-segmented-btn${drawerTab === 'manifest' ? ' is-active' : ''}`}
                onClick={() => setDrawerTab('manifest')}
              >
                <Icon name="code" width={13} height={13} />
                <span>{t('Manifest', 'Manifiesto')}</span>
              </button>
            </div>
          </div>
        </header>

        {drawerTab === 'overview' && (
          <div className="jira-detail-body">
            <div className="jira-detail-meta">
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Status', 'Estado')}</span>
                <span className={`git-signal-pill tone-${tone}`}>
                  <span className={`git-status-dot tone-${tone}`} />
                  {pod.status}
                </span>
              </div>
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Ready', 'Listos')}</span>
                <strong className="mono">{pod.ready}</strong>
              </div>
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Restarts', 'Reinicios')}</span>
                <strong className={`mono${pod.restarts > 0 ? ' jira-text-danger' : ''}`}>
                  {pod.restarts}
                </strong>
              </div>
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Namespace', 'Namespace')}</span>
                <strong className="mono">{pod.namespace}</strong>
              </div>
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Node', 'Nodo')}</span>
                <strong className="mono">{pod.node ?? '—'}</strong>
              </div>
              <div className="jira-meta-cell">
                <span className="jira-meta-label">{t('Age', 'Antigüedad')}</span>
                <strong className="mono">{formatAge(pod.ageSeconds)}</strong>
              </div>
            </div>

            <section className="jira-detail-card">
              <div className="jira-detail-section-head">
                <div className="jira-detail-section-title">
                  <h3>{t('Containers', 'Contenedores')}</h3>
                  <span className="git-section-count mono">{pod.containers.length}</span>
                </div>
              </div>
              {pod.containers.length === 0 ? (
                <p className="muted jira-empty-copy">
                  {t('No container status reported yet.', 'Todavía no se reporta estado de contenedores.')}
                </p>
              ) : (
                <div className="jira-detail-pr-list">
                  {pod.containers.map((item) => {
                    const cTone: Tone = item.ready
                      ? 'ok'
                      : item.state === 'running'
                        ? 'warn'
                        : item.state === 'Completed'
                          ? 'neutral'
                          : 'bad';
                    return (
                      <div key={item.name} className="kube-container-item">
                        <span className={`kube-state-icon kube-state-icon-sm is-${cTone}`}>
                          <Icon
                            name={item.ready ? 'check-circle' : cTone === 'bad' ? 'alert-triangle' : 'clock'}
                            width={13}
                            height={13}
                          />
                        </span>
                        <div className="kube-container-main">
                          <div className="kube-container-top">
                            <strong className="mono">{item.name}</strong>
                            {item.restarts > 0 && (
                              <span className="jira-due-tag is-soon mono">
                                {item.restarts}×
                              </span>
                            )}
                          </div>
                          <span className="kube-container-image mono" title={item.image}>
                            {item.image || '—'}
                          </span>
                        </div>
                        <div className="kube-container-right">
                          <span className={`git-signal-pill tone-${cTone}`}>
                            <span className={`git-status-dot tone-${cTone}`} />
                            {item.state}
                          </span>
                          <button
                            type="button"
                            className="icon-link"
                            title={t('Copy image', 'Copiar imagen')}
                            onClick={() =>
                              void copyText(item.image, t('Image copied', 'Imagen copiada'))
                            }
                          >
                            <Icon name="copy" width={13} height={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setContainer(item.name);
                              setDrawerTab('logs');
                            }}
                          >
                            <Icon name="terminal" width={12} height={12} />
                            {t('Logs', 'Logs')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {podTunnels.length > 0 && (
              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <div className="jira-detail-section-title">
                    <h3>{t('Active tunnels', 'Túneles activos')}</h3>
                    <span className="git-section-count mono">{podTunnels.length}</span>
                  </div>
                </div>
                <div className="jira-detail-pr-list">
                  {podTunnels.map((tunnel) => (
                    <div key={tunnel.id} className="kube-container-item">
                      <span className="kube-state-icon kube-state-icon-sm is-ok">
                        <Icon name="http" width={13} height={13} />
                      </span>
                      <div className="kube-container-main">
                        <strong className="mono">
                          127.0.0.1:{tunnel.localPort} → :{tunnel.remotePort}
                        </strong>
                        <span className="muted mono kube-container-image">
                          {t('{clients} clients · started {age}', '{clients} clientes · iniciado hace {age}', {
                            clients: tunnel.clients,
                            age: isoAge(tunnel.startedAt),
                          })}
                        </span>
                      </div>
                      <div className="kube-container-right">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void copyText(
                              `127.0.0.1:${tunnel.localPort}`,
                              t('Local address copied', 'Dirección local copiada'),
                            )
                          }
                        >
                          <Icon name="copy" width={12} height={12} />
                          {t('Copy', 'Copiar')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => void onStopTunnel(tunnel)}
                        >
                          {t('Stop', 'Detener')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {podEvents.length > 0 && (
              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <div className="jira-detail-section-title">
                    <h3>{t('Recent events', 'Eventos recientes')}</h3>
                    <span className="git-section-count mono">{podEvents.length}</span>
                  </div>
                </div>
                <div className="jira-comments">
                  {podEvents.slice(0, 8).map((ev) => (
                    <article key={`${ev.name}-${ev.ageSeconds}`} className="jira-comment">
                      <header>
                        <span className="kube-drawer-event-head">
                          <span
                            className={`git-signal-pill tone-${ev.type === 'Warning' ? 'warn' : 'neutral'}`}
                          >
                            <span
                              className={`git-status-dot tone-${ev.type === 'Warning' ? 'warn' : 'neutral'}`}
                            />
                            {ev.reason}
                          </span>
                        </span>
                        <span className="muted mono jira-comment-time">
                          {formatAge(ev.ageSeconds)}
                        </span>
                      </header>
                      <p className="kube-event-message">{ev.message}</p>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {drawerTab === 'logs' && (
          <div className="kube-drawer-pane">
            <div className="kube-drawer-toolbar">
              <div className="kube-drawer-toolbar-left">
                {pod.containers.length > 1 ? (
                  <select
                    className="git-select"
                    value={container}
                    onChange={(event) => setContainer(event.target.value)}
                    aria-label={t('Container', 'Contenedor')}
                  >
                    {pod.containers.map((item) => (
                      <option key={item.name} value={item.name}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="jira-key-pill mono">
                    {pod.containers[0]?.name ?? t('container', 'contenedor')}
                  </span>
                )}

                <select
                  className="git-select"
                  value={tailLines}
                  onChange={(event) => setTailLines(Number(event.target.value))}
                  aria-label={t('Tail lines', 'Últimas líneas')}
                >
                  <option value={100}>100 {t('lines', 'líneas')}</option>
                  <option value={200}>200 {t('lines', 'líneas')}</option>
                  <option value={500}>500 {t('lines', 'líneas')}</option>
                  <option value={1000}>1000 {t('lines', 'líneas')}</option>
                </select>

                <div className="git-search-wrap kube-drawer-search">
                  <Icon name="search" width={13} height={13} />
                  <input
                    type="search"
                    value={logSearch}
                    onChange={(event) => setLogSearch(event.target.value)}
                    placeholder={t('Filter log lines…', 'Filtrar líneas de log…')}
                  />
                  {logSearch && (
                    <button
                      type="button"
                      className="git-search-clear"
                      onClick={() => setLogSearch('')}
                      aria-label={t('Clear filter', 'Limpiar filtro')}
                    >
                      <Icon name="x" width={11} height={11} />
                    </button>
                  )}
                </div>
              </div>

              <div className="drawer-actions">
                <button
                  type="button"
                  className={`btn btn-sm${wrapLines ? ' is-active-soft' : ''}`}
                  onClick={() => setWrapLines((v) => !v)}
                  title={t('Toggle line wrap', 'Alternar ajuste de líneas')}
                >
                  <Icon name="wrap" width={13} height={13} />
                </button>
                <button
                  type="button"
                  className={`btn btn-sm git-refresh-btn${logsLoading ? ' is-spinning' : ''}`}
                  onClick={() => void loadLogs()}
                  disabled={logsLoading}
                >
                  <Icon name="refresh" width={12} height={12} />
                  {t('Refresh', 'Actualizar')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void copyLogs()}
                  disabled={!filteredLogs.text}
                >
                  <Icon name={copiedLogs ? 'check' : 'copy'} width={12} height={12} />
                  {copiedLogs ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}
                </button>
                {activeRecording ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => void onStopRecording(activeRecording)}
                  >
                    <Icon name="stop" width={11} height={11} />
                    {t('Stop REC', 'Detener REC')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!container}
                    onClick={() => void onStartRecording(pod, container)}
                  >
                    <Icon name="radio" width={12} height={12} />
                    {t('Record', 'Grabar')}
                  </button>
                )}
              </div>
            </div>

            {activeRecording && (
              <div className="kube-recording-banner" title={activeRecording.filePath}>
                <span className="git-status-dot tone-bad is-pulse" />
                <span className="mono">
                  {t('Recording to {path}', 'Grabando en {path}', {
                    path: activeRecording.filePath,
                  })}
                </span>
                <span className="muted mono">{formatBytes(activeRecording.bytes)}</span>
              </div>
            )}

            {logsError ? (
              <div className="kube-drawer-alert-wrap">
                <div className="alert alert-tight">{logsError}</div>
              </div>
            ) : (
              <pre className={`log-view kube-log-view${wrapLines ? '' : ' is-nowrap'}`}>
                {logsLoading && !logs
                  ? t('Loading logs…', 'Cargando logs…')
                  : filteredLogs.text ||
                    (logSearch
                      ? t('No log lines match the filter.', 'Ninguna línea coincide con el filtro.')
                      : t('No logs.', 'Sin logs.'))}
              </pre>
            )}

            <footer className="drawer-foot">
              <span className="image-line" title={activeContainerObj?.image}>
                {activeContainerObj?.image ?? ''}
              </span>
              <span className="muted mono">
                {filteredLogs.matched !== null
                  ? t('{matched} / {total} lines', '{matched} / {total} líneas', {
                      matched: filteredLogs.matched,
                      total: filteredLogs.total,
                    })
                  : t('last {count} lines', 'últimas {count} líneas', { count: tailLines })}
              </span>
            </footer>
          </div>
        )}

        {drawerTab === 'manifest' && (
          <div className="kube-drawer-pane">
            <div className="kube-drawer-toolbar">
              <div className="kube-drawer-toolbar-left">
                <div className="git-search-wrap kube-drawer-search">
                  <Icon name="search" width={13} height={13} />
                  <input
                    type="search"
                    value={manifestSearch}
                    onChange={(event) => setManifestSearch(event.target.value)}
                    placeholder={t('Filter YAML lines…', 'Filtrar líneas YAML…')}
                  />
                  {manifestSearch && (
                    <button
                      type="button"
                      className="git-search-clear"
                      onClick={() => setManifestSearch('')}
                      aria-label={t('Clear filter', 'Limpiar filtro')}
                    >
                      <Icon name="x" width={11} height={11} />
                    </button>
                  )}
                </div>
              </div>
              <div className="drawer-actions">
                <button
                  type="button"
                  className={`btn btn-sm${manifestWrap ? ' is-active-soft' : ''}`}
                  onClick={() => setManifestWrap((v) => !v)}
                  title={t('Toggle line wrap', 'Alternar ajuste de líneas')}
                >
                  <Icon name="wrap" width={13} height={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!manifest}
                  onClick={() =>
                    manifest &&
                    void copyText(manifest, t('Manifest copied', 'Manifiesto copiado'))
                  }
                >
                  <Icon name="copy" width={12} height={12} />
                  {t('Copy YAML', 'Copiar YAML')}
                </button>
              </div>
            </div>

            <div className="kube-manifest-viewport">
              {manifestError && <div className="alert alert-tight">{manifestError}</div>}
              {manifestLoading && !manifest && !manifestError && (
                <div className="jira-drawer-skeleton">
                  <Skeleton lines={8} height={16} />
                </div>
              )}
              {manifest && (
                <pre className={`k8s-manifest${manifestWrap ? ' is-wrap' : ''}`}>
                  {filteredManifest || t('No YAML lines match the filter.', 'Ninguna línea YAML coincide.')}
                </pre>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function DeploymentDetailDrawer({
  deployment,
  context,
  matchingPods,
  onClose,
  onOpenPod,
  onOpenPodLogs,
  onForward,
  onFilterPods,
}: {
  deployment: Deployment;
  context: string;
  matchingPods: Pod[];
  onClose: () => void;
  onOpenPod: (pod: Pod) => void;
  onOpenPodLogs: (pod: Pod) => void;
  onForward: (dep: Deployment) => void;
  onFilterPods: (dep: Deployment) => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const state = deploymentStatus(deployment);
  const statusLabel =
    state.kind === 'healthy'
      ? t('Healthy', 'Saludable')
      : state.kind === 'progressing'
        ? t('Rollout', 'Desplegando')
        : state.kind === 'degraded'
          ? t('Degraded', 'Degradado')
          : t('Scaled 0', 'Escalado a 0');

  useSetViewContext({
    page: 'Kubernetes',
    route: '/kubernetes',
    summary: `Deployment ${deployment.namespace}/${deployment.name} (${deployment.ready})`,
    details: {
      Context: context || undefined,
      Namespace: deployment.namespace,
      Ready: deployment.ready,
      Updated: String(deployment.updated),
      Available: String(deployment.available),
      Images: deployment.images,
    },
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = isEditableTarget(event.target);
      const isEscape = event.key === 'Escape';
      const isCloseKey = !isEscape && !typing && event.key.toLowerCase() === 'q';
      if (!isEscape && !isCloseKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(label);
    } catch {
      ui.toast(t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'), 'danger');
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer jira-detail-drawer kube-detail-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('{name} details', 'Detalles de {name}', { name: deployment.name })}
      >
        <header className="jira-drawer-head">
          <div className="jira-drawer-head-top">
            <div className="jira-drawer-crumb">
              <span className={`kube-state-icon kube-state-icon-sm is-${state.tone}`}>
                <Icon name="layers" width={13} height={13} />
              </span>
              <span className="jira-key-pill mono">{deployment.namespace}</span>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="mono muted jira-drawer-project">Deployment</span>
            </div>

            <div className="jira-detail-head-actions">
              <span className={`git-signal-pill tone-${state.tone}`}>
                <span className={`git-status-dot tone-${state.tone}`} />
                {statusLabel}
              </span>
              <button
                type="button"
                className="icon-link"
                title={t('Copy deployment name', 'Copiar nombre del deployment')}
                onClick={() =>
                  void copyText(deployment.name, t('Deployment name copied', 'Nombre copiado'))
                }
              >
                <Icon name="copy" width={14} height={14} />
              </button>
              <button
                type="button"
                className="icon-link"
                title={t('Port forward deployment', 'Port forward del deployment')}
                onClick={() => {
                  onForward(deployment);
                  onClose();
                }}
              >
                <Icon name="http" width={14} height={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onClose}
                title={t('Close (Esc)', 'Cerrar (Esc)')}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={15} height={15} />
              </button>
            </div>
          </div>

          <h2 className="jira-drawer-title mono">{deployment.name}</h2>
        </header>

        <div className="jira-detail-body">
          <div className="jira-detail-meta">
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Ready', 'Listos')}</span>
              <strong className="mono">{deployment.ready}</strong>
            </div>
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Updated', 'Actualizados')}</span>
              <strong className="mono">{deployment.updated}</strong>
            </div>
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Available', 'Disponibles')}</span>
              <strong className="mono">{deployment.available}</strong>
            </div>
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Desired', 'Deseados')}</span>
              <strong className="mono">{deployment.replicas}</strong>
            </div>
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Namespace', 'Namespace')}</span>
              <strong className="mono">{deployment.namespace}</strong>
            </div>
            <div className="jira-meta-cell">
              <span className="jira-meta-label">{t('Age', 'Antigüedad')}</span>
              <strong className="mono">{formatAge(deployment.ageSeconds)}</strong>
            </div>
          </div>

          <section className="jira-detail-card">
            <div className="jira-detail-section-head">
              <div className="jira-detail-section-title">
                <h3>{t('Container images', 'Imágenes de contenedores')}</h3>
                <span className="git-section-count mono">{deployment.images.length}</span>
              </div>
            </div>
            {deployment.images.length === 0 ? (
              <p className="muted jira-empty-copy">{t('No images listed.', 'Sin imágenes.')}</p>
            ) : (
              <div className="jira-detail-pr-list">
                {deployment.images.map((image) => (
                  <div key={image} className="kube-container-item">
                    <span className="kube-state-icon kube-state-icon-sm is-neutral">
                      <Icon name="code" width={13} height={13} />
                    </span>
                    <span className="kube-container-image mono" title={image}>
                      {image}
                    </span>
                    <button
                      type="button"
                      className="icon-link"
                      title={t('Copy image', 'Copiar imagen')}
                      onClick={() => void copyText(image, t('Image copied', 'Imagen copiada'))}
                    >
                      <Icon name="copy" width={13} height={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="jira-detail-card">
            <div className="jira-detail-section-head">
              <div className="jira-detail-section-title">
                <h3>{t('Matching pods', 'Pods relacionados')}</h3>
                <span className="git-section-count mono">{matchingPods.length}</span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onFilterPods(deployment);
                  onClose();
                }}
              >
                <Icon name="box" width={12} height={12} />
                {t('Open in Pods view', 'Ver en pestaña Pods')}
              </button>
            </div>
            {matchingPods.length === 0 ? (
              <p className="muted jira-empty-copy">
                {t('No pods matched this deployment in the current namespace.', 'No se encontraron pods de este deployment en el namespace actual.')}
              </p>
            ) : (
              <div className="jira-detail-pr-list">
                {matchingPods.map((pod) => {
                  const pTone = podStatusTone(pod.status);
                  return (
                    <div
                      key={podKey(pod)}
                      className="kube-container-item is-clickable"
                      onClick={() => onOpenPod(pod)}
                    >
                      <span className={`kube-state-icon kube-state-icon-sm is-${pTone}`}>
                        <Icon name="box" width={13} height={13} />
                      </span>
                      <div className="kube-container-main">
                        <strong className="mono">{pod.name}</strong>
                        <span className="muted mono kube-container-image">
                          {pod.ready} · {pod.node ?? t('no node', 'sin nodo')} · {formatAge(pod.ageSeconds)}
                        </span>
                      </div>
                      <div
                        className="kube-container-right"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <span className={`git-signal-pill tone-${pTone}`}>
                          <span className={`git-status-dot tone-${pTone}`} />
                          {pod.status}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenPodLogs(pod)}
                        >
                          <Icon name="terminal" width={12} height={12} />
                          {t('Logs', 'Logs')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}

function SecretRowCard({
  secret,
  focused,
  onFocus,
  onOpen,
}: {
  secret: KubeSecret;
  focused: boolean;
  onFocus: () => void;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const isTls = secret.type.toLowerCase().includes('tls');
  const keysPreview =
    secret.keys.length === 0
      ? t('no keys', 'sin claves')
      : `${secret.keys.slice(0, 3).join(', ')}${
          secret.keys.length > 3 ? ` +${secret.keys.length - 3}` : ''
        }`;

  return (
    <div
      className={`kube-row${focused ? ' is-focused' : ''}`}
      role="listitem"
      data-kube-key={secretKey(secret)}
      onMouseEnter={onFocus}
      onClick={onOpen}
    >
      <div
        className={`kube-state-icon ${isTls ? 'is-ok' : 'is-neutral'}`}
        title={secret.type}
        aria-hidden="true"
      >
        <Icon name={isTls ? 'key' : 'lock'} width={14} height={14} />
      </div>

      <div className="git-pr-main">
        <div className="git-pr-title-line">
          <span className="jira-key-pill mono">{secret.namespace}</span>
          <button
            type="button"
            className="git-pr-title git-pr-title-btn kube-row-title mono"
            title={secret.name}
            onClick={(event) => {
              event.stopPropagation();
              onOpen();
            }}
          >
            {secret.name}
          </button>
        </div>

        <div className="git-pr-meta-line">
          <span className="git-pr-id mono" title={secret.type}>
            {secret.type}
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span
            className="jira-meta-type mono kube-meta-image"
            title={secret.keys.join('\n')}
          >
            {keysPreview}
          </span>
          <span className="git-meta-sep" aria-hidden="true">·</span>
          <span className="git-meta-time mono" title={t('Age', 'Antigüedad')}>
            {formatAge(secret.ageSeconds)}
          </span>
        </div>
      </div>

      <div className="git-pr-signals" onClick={(event) => event.stopPropagation()}>
        <span className="git-signal-pill mono">
          {secret.keys.length === 1
            ? t('1 key', '1 clave')
            : t('{count} keys', '{count} claves', { count: secret.keys.length })}
        </span>
      </div>

      <div className="git-pr-actions" onClick={(event) => event.stopPropagation()}>
        <button
          type="button"
          className="git-pr-open-btn"
          onClick={onOpen}
          title={t('Inspect secret (Enter)', 'Inspeccionar secret (Enter)')}
        >
          <span>{t('Open', 'Abrir')}</span>
          <Icon name="chevron-right" width={13} height={13} />
        </button>
      </div>
    </div>
  );
}

function SecretDetailDrawer({
  secret,
  context,
  accountId,
  onClose,
}: {
  secret: KubeSecret;
  context: string;
  accountId: number | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const [detail, setDetail] = useState<KubeSecretDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [keySearch, setKeySearch] = useState('');

  useSetViewContext({
    page: 'Kubernetes',
    route: '/kubernetes',
    summary: `Secret ${secret.namespace}/${secret.name} (${secret.type})`,
    details: {
      Context: context || undefined,
      Namespace: secret.namespace,
      Type: secret.type,
      Keys: secret.keys,
    },
  });

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setError(null);
    setRevealed(false);
    setCopiedKey(null);
    setKeySearch('');
    setLoading(true);
    api.k8s
      .secret(secret.namespace, secret.name, context || undefined, accountId ?? undefined)
      .then((data) => {
        if (alive) setDetail(data);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : t('Could not read the secret', 'No se pudo leer el secret'),
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [secret.namespace, secret.name, context, accountId, t]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = isEditableTarget(event.target);
      const isEscape = event.key === 'Escape';
      const isCloseKey = !isEscape && !typing && event.key.toLowerCase() === 'q';
      if (!isEscape && !isCloseKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const copySecretValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      ui.toast(t('Secret value copied', 'Valor del secret copiado'), 'ok');
      window.setTimeout(
        () => setCopiedKey((current) => (current === key ? null : current)),
        1500,
      );
    } catch {
      ui.toast(
        t('Could not copy the secret value', 'No se pudo copiar el valor del secret'),
        'danger',
      );
    }
  };

  const copySecretName = async () => {
    try {
      await navigator.clipboard.writeText(secret.name);
      ui.toast(t('Secret name copied', 'Nombre del secret copiado'));
    } catch {
      ui.toast(t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'), 'danger');
    }
  };

  const filteredData = useMemo(() => {
    const entries = detail?.data ?? [];
    const q = keySearch.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.key.toLowerCase().includes(q));
  }, [detail, keySearch]);

  const isTls = secret.type.toLowerCase().includes('tls');

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer jira-detail-drawer kube-detail-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('{name} details', 'Detalles de {name}', { name: secret.name })}
      >
        <header className="jira-drawer-head">
          <div className="jira-drawer-head-top">
            <div className="jira-drawer-crumb">
              <span
                className={`kube-state-icon kube-state-icon-sm ${isTls ? 'is-ok' : 'is-neutral'}`}
              >
                <Icon name={isTls ? 'key' : 'lock'} width={13} height={13} />
              </span>
              <span className="jira-key-pill mono">{secret.namespace}</span>
              <span className="git-meta-sep" aria-hidden="true">·</span>
              <span className="mono muted jira-drawer-project">{secret.type}</span>
            </div>

            <div className="jira-detail-head-actions">
              <button
                className={`btn btn-sm kube-secret-reveal-btn${revealed ? ' is-revealed' : ''}`}
                type="button"
                disabled={!detail}
                onClick={() => setRevealed((value) => !value)}
              >
                <Icon name={revealed ? 'lock' : 'eye'} width={13} height={13} />
                {revealed
                  ? t('Hide values', 'Ocultar valores')
                  : t('Show values', 'Mostrar valores')}
              </button>
              <button
                type="button"
                className="icon-link"
                title={t('Copy secret name', 'Copiar nombre del secret')}
                aria-label={t('Copy secret name', 'Copiar nombre del secret')}
                onClick={() => void copySecretName()}
              >
                <Icon name="copy" width={14} height={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onClose}
                title={t('Close (Esc)', 'Cerrar (Esc)')}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={15} height={15} />
              </button>
            </div>
          </div>

          <h2 className="jira-drawer-title mono">{secret.name}</h2>
        </header>

        <div className="jira-detail-body kube-secret-body">
          {error && <div className="alert alert-tight">{error}</div>}
          {loading && !detail ? (
            <div className="jira-drawer-skeleton">
              <Skeleton lines={5} height={22} />
            </div>
          ) : detail ? (
            <>
              <div className="jira-detail-meta">
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Type', 'Tipo')}</span>
                  <strong className="mono">{detail.type}</strong>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Keys', 'Claves')}</span>
                  <strong className="mono">{detail.keys.length}</strong>
                </div>
                <div className="jira-meta-cell">
                  <span className="jira-meta-label">{t('Age', 'Antigüedad')}</span>
                  <strong className="mono">{formatAge(detail.ageSeconds)}</strong>
                </div>
              </div>

              <section className="jira-detail-card">
                <div className="jira-detail-section-head">
                  <div className="jira-detail-section-title">
                    <h3>{t('Data keys', 'Claves de datos')}</h3>
                    <span className="git-section-count mono">{detail.data.length}</span>
                  </div>
                  {detail.data.length > 3 && (
                    <div className="git-search-wrap kube-drawer-search">
                      <Icon name="search" width={13} height={13} />
                      <input
                        type="search"
                        value={keySearch}
                        onChange={(event) => setKeySearch(event.target.value)}
                        placeholder={t('Filter keys…', 'Filtrar claves…')}
                      />
                      {keySearch && (
                        <button
                          type="button"
                          className="git-search-clear"
                          onClick={() => setKeySearch('')}
                          aria-label={t('Clear filter', 'Limpiar filtro')}
                        >
                          <Icon name="x" width={11} height={11} />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {detail.data.length === 0 ? (
                  <p className="muted jira-empty-copy">
                    {t('This secret has no data.', 'Este secret no tiene datos.')}
                  </p>
                ) : filteredData.length === 0 ? (
                  <p className="muted jira-empty-copy">
                    {t('No matching keys.', 'No hay claves que coincidan.')}
                  </p>
                ) : (
                  <div className="kube-secret-values">
                    {filteredData.map((entry) => (
                      <section className="kube-secret-value-card" key={entry.key}>
                        <header>
                          <span className="mono strong">{entry.key}</span>
                          {revealed && (
                            <button
                              className="btn btn-sm kube-secret-copy-btn"
                              type="button"
                              onClick={() => void copySecretValue(entry.key, entry.value)}
                            >
                              <Icon
                                name={copiedKey === entry.key ? 'check' : 'copy'}
                                width={12}
                                height={12}
                              />
                              {copiedKey === entry.key
                                ? t('Copied', 'Copiado')
                                : t('Copy', 'Copiar')}
                            </button>
                          )}
                        </header>
                        {revealed ? (
                          <pre className="kube-secret-value">{entry.value || '—'}</pre>
                        ) : (
                          <div className="kube-secret-hidden" aria-hidden="true">
                            ••••••••••••
                          </div>
                        )}
                      </section>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : null}
        </div>
      </aside>
    </div>
  );
}

export default function Kubernetes() {
  const { t, locale } = useI18n();
  const ui = useUI();
  const { accounts, accountId, setAccountId } = useIntegrationAccounts(
    'k8s',
    'xj-k8s-account',
  );

  const initialStatus = readQueryCache<KubeStatus>(k8sCacheKey('status', accountId));
  const [status, setStatus] = useState<KubeStatus | null>(initialStatus?.data ?? null);
  const [statusLoading, setStatusLoading] = useState(!initialStatus);
  const [context, setContext] = useState(initialStatus?.data.context ?? '');
  const [namespace, setNamespace] = useState('');

  const [tab, setTab] = useState<Tab>('pods');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [search, setSearch] = useState('');
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [tunnels, setTunnels] = useState<KubeTunnel[]>([]);
  const [recordings, setRecordings] = useState<KubeLogRecording[]>([]);
  const [tunnelsError, setTunnelsError] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState<string | null>(null);
  const [tunnelForm, setTunnelForm] = useState({
    kind: 'pod' as 'pod' | 'service' | 'deployment',
    namespace: '',
    target: '',
    remotePort: '8080',
    localPort: '0',
  });

  const [pods, setPods] = useState<Pod[]>([]);
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [secrets, setSecrets] = useState<KubeSecret[]>([]);
  const [events, setEvents] = useState<KubeEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataWarning, setDataWarning] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(
    initialStatus ? new Date(initialStatus.updatedAt) : null,
  );
  const [kubeconfigBusy, setKubeconfigBusy] = useState(false);
  const [kubeconfigNotice, setKubeconfigNotice] = useState<{
    ok: boolean;
    command: string;
    output: string;
  } | null>(null);

  const [drawerPod, setDrawerPod] = useState<{
    pod: Pod;
    tab: PodDrawerTab;
    container?: string;
  } | null>(null);
  const [drawerDeployment, setDrawerDeployment] = useState<Deployment | null>(null);
  const [drawerSecret, setDrawerSecret] = useState<KubeSecret | null>(null);

  const loadAux = useCallback(async () => {
    try {
      const [nextTunnels, nextRecordings] = await Promise.all([
        api.k8s.tunnels.list(),
        api.k8s.recordings.list(),
      ]);
      const selected = accountId ?? null;
      setTunnels(nextTunnels.filter((tunnel) => tunnel.accountId === selected));
      setRecordings(
        nextRecordings.filter((recording) => recording.accountId === selected),
      );
      setTunnelsError(null);
    } catch (err) {
      setTunnelsError(
        err instanceof Error
          ? err.message
          : t('Could not load tunnels', 'No se pudieron cargar los túneles'),
      );
    }
  }, [accountId, t]);

  useEffect(() => {
    void loadAux();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadAux();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadAux]);

  useEffect(() => {
    setTunnelForm((current) =>
      current.namespace ? current : { ...current, namespace: namespace || 'default' },
    );
  }, [namespace]);

  const loadStatus = useCallback(
    async (ctx?: string, silent = false) => {
      if (!silent) setStatusLoading(true);
      try {
        const data = await api.k8s.status(ctx, accountId ?? undefined);
        setStatus(data);
        writeQueryCache(k8sCacheKey('status', accountId), data);
        if (data.context) setContext(data.context);
      } catch (err) {
        setStatus({
          configured: true,
          reachable: false,
          context: ctx ?? null,
          cluster: null,
          server: null,
          version: null,
          refreshMode: 'none',
          contexts: [],
          error:
            err instanceof Error
              ? err.message
              : t('Could not query the API', 'No se pudo consultar la API'),
        });
      } finally {
        if (!silent) setStatusLoading(false);
      }
    },
    [accountId, t],
  );

  useEffect(() => {
    const cached = readQueryCache<KubeStatus>(k8sCacheKey('status', accountId));
    void loadStatus(undefined, Boolean(cached));
  }, [loadStatus, accountId]);

  useEffect(() => {
    const cached = readQueryCache<KubeStatus>(k8sCacheKey('status', accountId));
    setStatus(cached?.data ?? null);
    setStatusLoading(!cached);
    setContext(cached?.data.context ?? '');
    setNamespace('');
    setPods([]);
    setDeployments([]);
    setSecrets([]);
    setEvents([]);
    setEventsError(null);
    setDrawerPod(null);
    setDrawerDeployment(null);
    setDrawerSecret(null);
    setOnlyIssues(false);
    setFocusedKey(null);
  }, [accountId]);

  const reachable = status?.reachable ?? false;

  const loadData = useCallback(async () => {
    if (!reachable) return;
    setDataLoading(true);
    const [p, d, s, ns, ev] = await Promise.allSettled([
      api.k8s.pods(context, namespace, accountId ?? undefined),
      api.k8s.deployments(context, namespace, accountId ?? undefined),
      api.k8s.secrets(context, namespace, accountId ?? undefined),
      api.k8s.namespaces(context, accountId ?? undefined),
      api.k8s.events(context, namespace, accountId ?? undefined),
    ]);

    if (p.status === 'fulfilled') setPods(p.value);
    if (d.status === 'fulfilled') setDeployments(d.value);
    if (s.status === 'fulfilled') setSecrets(s.value);
    if (ns.status === 'fulfilled') setNamespaces(ns.value);
    if (ns.status === 'rejected') setNamespaces([]);
    if (ev.status === 'fulfilled') {
      setEvents(ev.value);
      setEventsError(null);
    } else {
      setEvents([]);
      setEventsError(
        ev.reason instanceof Error ? ev.reason.message : String(ev.reason),
      );
    }

    const failures = [
      ['pods', p],
      ['deployments', d],
      ['secrets', s],
    ].filter(([, result]) => (result as PromiseSettledResult<unknown>).status === 'rejected');

    if (p.status === 'rejected') setPods([]);
    if (d.status === 'rejected') setDeployments([]);
    if (s.status === 'rejected') setSecrets([]);

    if (failures.length === 0) {
      setDataError(null);
      setDataWarning(null);
    } else if (failures.length === 3) {
      const first = failures[0]?.[1] as PromiseRejectedResult;
      setDataError(
        first.reason instanceof Error
          ? first.reason.message
          : t('Could not read the cluster', 'No se pudo leer el clúster'),
      );
      setDataWarning(null);
      void loadStatus(context || undefined, true);
    } else {
      setDataError(null);
      const detail = failures
        .map(([name, result]) => {
          const reason = (result as PromiseRejectedResult).reason;
          return `${name}: ${reason instanceof Error ? reason.message : String(reason)}`;
        })
        .join(' · ');
      setDataWarning(detail);
    }

    setLastUpdated(new Date());
    setDataLoading(false);
  }, [accountId, context, namespace, reachable, loadStatus, t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadData();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadStatus(context || undefined, true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [accountId, status?.configured, status?.reachable, context, loadStatus]);

  // Keep open drawer pod fresh on background refreshes.
  useEffect(() => {
    if (!drawerPod) return;
    const updated = pods.find(
      (item) => item.namespace === drawerPod.pod.namespace && item.name === drawerPod.pod.name,
    );
    if (updated && updated !== drawerPod.pod) {
      setDrawerPod((current) => (current ? { ...current, pod: updated } : null));
    }
  }, [pods, drawerPod]);

  useEffect(() => {
    if (!drawerDeployment) return;
    const updated = deployments.find(
      (item) =>
        item.namespace === drawerDeployment.namespace && item.name === drawerDeployment.name,
    );
    if (updated && updated !== drawerDeployment) {
      setDrawerDeployment(updated);
    }
  }, [deployments, drawerDeployment]);

  const refreshKubeconfig = useCallback(async () => {
    setKubeconfigBusy(true);
    setKubeconfigNotice(null);
    try {
      const result = await api.k8s.refreshKubeconfig(accountId ?? undefined, context || undefined);
      setKubeconfigNotice(result);
      if (result.ok) await loadStatus(context || undefined, true);
    } catch (err) {
      setKubeconfigNotice({
        ok: false,
        command: '',
        output:
          err instanceof Error
            ? err.message
            : t('Could not update the kubeconfig', 'No se pudo actualizar el kubeconfig'),
      });
    } finally {
      setKubeconfigBusy(false);
    }
  }, [accountId, context, loadStatus, t]);

  const startRecording = async (pod: Pod, containerName: string) => {
    const safeContext = (context || 'context').replace(/[^A-Za-z0-9_.-]+/g, '_');
    const defaultPath = `data/logs/k8s/${safeContext}/${pod.namespace}/${pod.name}_${containerName}.log`;
    const filePath = await ui.prompt({
      title: t('Record logs to file', 'Grabar logs a archivo'),
      label: t('File path', 'Ruta del archivo'),
      initialValue: defaultPath,
      confirmLabel: t('Start recording', 'Iniciar grabación'),
    });
    if (filePath === null) return;
    try {
      const recording = await api.k8s.recordings.start({
        context: context || undefined,
        account: accountId ?? undefined,
        namespace: pod.namespace,
        pod: pod.name,
        container: containerName,
        filePath,
      });
      setRecordings((current) => [recording, ...current]);
      ui.toast(
        t('Recording logs to {path}', 'Grabando logs en {path}', { path: recording.filePath }),
        'ok',
      );
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not start recording', 'No se pudo iniciar la grabación'),
        'danger',
      );
    }
  };

  const stopRecording = async (recording: KubeLogRecording) => {
    try {
      const result = await api.k8s.recordings.stop(recording.id);
      setRecordings((current) =>
        current.map((item) => (item.id === recording.id ? result.recording : item)),
      );
      ui.toast(t('Log recording stopped', 'Grabación de logs detenida'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not stop recording', 'No se pudo detener la grabación'),
        'danger',
      );
    }
  };

  const startForward = async (event?: FormEvent) => {
    event?.preventDefault();
    const namespaceValue = tunnelForm.namespace.trim();
    const target = tunnelForm.target.trim();
    const remotePort = Number(tunnelForm.remotePort);
    const localPort = Number(tunnelForm.localPort || 0);
    if (!namespaceValue || !target || !Number.isInteger(remotePort) || remotePort < 1) {
      setTunnelsError(
        t(
          'Enter a namespace, target, and target port.',
          'Ingresá un namespace, un destino y un puerto de destino.',
        ),
      );
      return;
    }
    setTunnelBusy('start');
    setTunnelsError(null);
    try {
      const tunnel = await api.k8s.tunnels.start({
        context: context || undefined,
        account: accountId ?? undefined,
        namespace: namespaceValue,
        kind: tunnelForm.kind,
        target,
        remotePort,
        localPort: Number.isInteger(localPort) ? localPort : 0,
      });
      setTunnels((current) => [...current, tunnel]);
      ui.toast(
        t(
          'Forwarding 127.0.0.1:{localPort} to {target}:{remotePort}',
          'Redirigiendo 127.0.0.1:{localPort} a {target}:{remotePort}',
          {
            localPort: tunnel.localPort,
            target: tunnel.target,
            remotePort: tunnel.remotePort,
          },
        ),
        'ok',
      );
      setTunnelForm((current) => ({ ...current, target: '' }));
    } catch (err) {
      setTunnelsError(
        err instanceof Error
          ? err.message
          : t('Could not start tunnel', 'No se pudo iniciar el túnel'),
      );
    } finally {
      setTunnelBusy(null);
    }
  };

  const stopForward = async (tunnel: KubeTunnel) => {
    const ok = await ui.confirm({
      title: t('Stop tunnel to {target}:{port}?', '¿Detener el túnel a {target}:{port}?', {
        target: tunnel.target,
        port: tunnel.remotePort,
      }),
      message: t(
        'Local port 127.0.0.1:{port} will be closed.',
        'Se cerrará el puerto local 127.0.0.1:{port}.',
        { port: tunnel.localPort },
      ),
      confirmLabel: t('Stop tunnel', 'Detener túnel'),
      danger: true,
    });
    if (!ok) return;
    setTunnelBusy(tunnel.id);
    try {
      await api.k8s.tunnels.stop(tunnel.id);
      setTunnels((current) => current.filter((item) => item.id !== tunnel.id));
      ui.toast(t('Tunnel stopped', 'Túnel detenido'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not stop tunnel', 'No se pudo detener el túnel'),
        'danger',
      );
    } finally {
      setTunnelBusy(null);
    }
  };

  const openTunnelForPod = useCallback((pod: Pod) => {
    setTunnelForm({
      kind: 'pod',
      namespace: pod.namespace,
      target: pod.name,
      remotePort: '8080',
      localPort: '0',
    });
    setTab('tunnels');
  }, []);

  const openTunnelForDeployment = useCallback((dep: Deployment) => {
    setTunnelForm({
      kind: 'deployment',
      namespace: dep.namespace,
      target: dep.name,
      remotePort: '8080',
      localPort: '0',
    });
    setTab('tunnels');
  }, []);

  const filterPodsForDeployment = useCallback((dep: Deployment) => {
    setNamespace(dep.namespace);
    setSearch(dep.name);
    setOnlyIssues(false);
    setTab('pods');
  }, []);

  const availableNamespaces = useMemo(() => {
    if (namespaces.length > 0) return namespaces;
    const set = new Set<string>();
    for (const p of pods) set.add(p.namespace);
    for (const d of deployments) set.add(d.namespace);
    for (const s of secrets) set.add(s.namespace);
    for (const ev of events) set.add(ev.namespace);
    return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [namespaces, pods, deployments, secrets, events]);

  const tunnelTargets = useMemo(() => {
    const source =
      tunnelForm.kind === 'pod'
        ? pods
        : tunnelForm.kind === 'deployment'
          ? deployments
          : [];
    return source
      .filter((item) => !tunnelForm.namespace || item.namespace === tunnelForm.namespace)
      .map((item) => item.name)
      .slice(0, 500);
  }, [tunnelForm.kind, tunnelForm.namespace, pods, deployments]);

  const term = search.trim().toLowerCase();

  const unhealthyPodCount = useMemo(
    () => pods.filter((pod) => isPodUnhealthy(pod) || pod.restarts > 0).length,
    [pods],
  );
  const degradedDeploymentCount = useMemo(
    () => deployments.filter((dep) => isDeploymentDegraded(dep)).length,
    [deployments],
  );
  const warningEventCount = useMemo(
    () => events.filter((ev) => ev.type === 'Warning').length,
    [events],
  );

  const podsByKey = useMemo(() => {
    const map = new Map<string, Pod>();
    for (const pod of pods) map.set(podKey(pod), pod);
    return map;
  }, [pods]);

  const tunnelsByPodKey = useMemo(() => {
    const map = new Map<string, KubeTunnel[]>();
    for (const tunnel of tunnels) {
      if (tunnel.kind !== 'pod') continue;
      const key = `${tunnel.namespace}/${tunnel.target}`;
      const list = map.get(key) ?? [];
      list.push(tunnel);
      map.set(key, list);
    }
    return map;
  }, [tunnels]);

  const activeRecordingByPodKey = useMemo(() => {
    const map = new Map<string, KubeLogRecording>();
    for (const rec of recordings) {
      if (rec.status !== 'recording') continue;
      const key = `${rec.namespace}/${rec.pod}`;
      if (!map.has(key)) map.set(key, rec);
    }
    return map;
  }, [recordings]);

  const filteredPods = useMemo(() => {
    return pods.filter((pod) => {
      if (onlyIssues && !isPodUnhealthy(pod) && pod.restarts === 0) return false;
      if (!term) return true;
      return (
        pod.name.toLowerCase().includes(term) ||
        pod.namespace.toLowerCase().includes(term) ||
        pod.status.toLowerCase().includes(term) ||
        (pod.node ?? '').toLowerCase().includes(term) ||
        pod.containers.some(
          (c) =>
            c.name.toLowerCase().includes(term) || c.image.toLowerCase().includes(term),
        )
      );
    });
  }, [pods, onlyIssues, term]);

  const shouldGroup = !term && !onlyIssues;

  const groupedPods = useMemo(() => {
    if (!shouldGroup) return null;
    const attention = filteredPods.filter((pod) => isPodUnhealthy(pod));
    const running = filteredPods.filter((pod) => !isPodUnhealthy(pod) && !isPodDone(pod));
    const done = filteredPods.filter((pod) => isPodDone(pod));
    const sections: { id: string; title: string; tone?: 'danger' | 'accent' | 'muted'; items: Pod[] }[] = [];
    if (attention.length > 0) {
      sections.push({
        id: 'attention',
        title: t('Needs attention', 'Requieren atención'),
        tone: 'danger',
        items: attention,
      });
    }
    if (running.length > 0) {
      sections.push({
        id: 'running',
        title: t('Running', 'En ejecución'),
        tone: 'accent',
        items: running,
      });
    }
    if (done.length > 0) {
      sections.push({
        id: 'completed',
        title: t('Completed', 'Completados'),
        tone: 'muted',
        items: done,
      });
    }
    return sections;
  }, [shouldGroup, filteredPods, t]);

  const orderedVisiblePods = useMemo(
    () => (groupedPods ? groupedPods.flatMap((section) => section.items) : filteredPods),
    [groupedPods, filteredPods],
  );

  const filteredDeployments = useMemo(() => {
    return deployments.filter((dep) => {
      if (onlyIssues && !isDeploymentDegraded(dep)) return false;
      if (!term) return true;
      return (
        dep.name.toLowerCase().includes(term) ||
        dep.namespace.toLowerCase().includes(term) ||
        dep.images.some((image) => image.toLowerCase().includes(term))
      );
    });
  }, [deployments, onlyIssues, term]);

  const groupedDeployments = useMemo(() => {
    if (!shouldGroup) return null;
    const degraded = filteredDeployments.filter((dep) => isDeploymentDegraded(dep));
    const healthy = filteredDeployments.filter(
      (dep) => dep.replicas > 0 && !isDeploymentDegraded(dep),
    );
    const scaledZero = filteredDeployments.filter((dep) => dep.replicas === 0);
    const sections: {
      id: string;
      title: string;
      tone?: 'danger' | 'accent' | 'muted';
      items: Deployment[];
    }[] = [];
    if (degraded.length > 0) {
      sections.push({
        id: 'degraded',
        title: t('Degraded & rolling out', 'Degradados y en despliegue'),
        tone: 'danger',
        items: degraded,
      });
    }
    if (healthy.length > 0) {
      sections.push({
        id: 'healthy',
        title: t('Healthy', 'Saludables'),
        tone: 'accent',
        items: healthy,
      });
    }
    if (scaledZero.length > 0) {
      sections.push({
        id: 'scaled-zero',
        title: t('Scaled to zero', 'Escalados a cero'),
        tone: 'muted',
        items: scaledZero,
      });
    }
    return sections;
  }, [shouldGroup, filteredDeployments, t]);

  const orderedVisibleDeployments = useMemo(
    () =>
      groupedDeployments
        ? groupedDeployments.flatMap((section) => section.items)
        : filteredDeployments,
    [groupedDeployments, filteredDeployments],
  );

  const filteredSecrets = useMemo(() => {
    return secrets.filter((secret) => {
      if (!term) return true;
      return (
        secret.name.toLowerCase().includes(term) ||
        secret.namespace.toLowerCase().includes(term) ||
        secret.type.toLowerCase().includes(term) ||
        secret.keys.some((key) => key.toLowerCase().includes(term))
      );
    });
  }, [secrets, term]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (onlyIssues && ev.type !== 'Warning') return false;
      if (!term) return true;
      return (
        ev.reason.toLowerCase().includes(term) ||
        ev.object.toLowerCase().includes(term) ||
        ev.message.toLowerCase().includes(term) ||
        ev.namespace.toLowerCase().includes(term) ||
        ev.type.toLowerCase().includes(term)
      );
    });
  }, [events, onlyIssues, term]);

  const groupedEvents = useMemo(() => {
    if (!shouldGroup) return null;
    const warnings = filteredEvents.filter((ev) => ev.type === 'Warning');
    const normal = filteredEvents.filter((ev) => ev.type !== 'Warning');
    const sections: { id: string; title: string; tone?: 'danger' | 'muted'; items: KubeEvent[] }[] = [];
    if (warnings.length > 0) {
      sections.push({
        id: 'warnings',
        title: t('Warnings', 'Advertencias'),
        tone: 'danger',
        items: warnings,
      });
    }
    if (normal.length > 0) {
      sections.push({
        id: 'normal',
        title: t('Normal', 'Normales'),
        tone: 'muted',
        items: normal,
      });
    }
    return sections;
  }, [shouldGroup, filteredEvents, t]);

  const filteredTunnels = useMemo(() => {
    if (!term) return tunnels;
    return tunnels.filter(
      (tunnel) =>
        tunnel.target.toLowerCase().includes(term) ||
        tunnel.namespace.toLowerCase().includes(term) ||
        String(tunnel.localPort).includes(term) ||
        String(tunnel.remotePort).includes(term) ||
        tunnel.kind.toLowerCase().includes(term),
    );
  }, [tunnels, term]);

  const filteredRecordings = useMemo(() => {
    if (!term) return recordings;
    return recordings.filter(
      (rec) =>
        rec.pod.toLowerCase().includes(term) ||
        rec.namespace.toLowerCase().includes(term) ||
        rec.container.toLowerCase().includes(term) ||
        rec.filePath.toLowerCase().includes(term),
    );
  }, [recordings, term]);

  // Keyboard navigation matching Jira hub.
  useEffect(() => {
    if (drawerPod || drawerDeployment || drawerSecret) return;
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
        void loadStatus(context || undefined, true);
        void loadData();
        void loadAux();
        return;
      }

      if (tab === 'pods' && orderedVisiblePods.length > 0) {
        if (event.key === 'j' || event.key === 'ArrowDown') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = orderedVisiblePods.findIndex((item) => podKey(item) === current);
            const next = idx < 0 ? 0 : Math.min(orderedVisiblePods.length - 1, idx + 1);
            const key = orderedVisiblePods[next] ? podKey(orderedVisiblePods[next]) : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'k' || event.key === 'ArrowUp') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = orderedVisiblePods.findIndex((item) => podKey(item) === current);
            const next = idx <= 0 ? 0 : idx - 1;
            const key = orderedVisiblePods[next] ? podKey(orderedVisiblePods[next]) : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'Enter' && focusedKey) {
          const match = orderedVisiblePods.find((item) => podKey(item) === focusedKey);
          if (match) {
            event.preventDefault();
            setDrawerPod({ pod: match, tab: 'overview' });
          }
        } else if ((event.key === 'l' || event.key === 'L') && focusedKey) {
          const match = orderedVisiblePods.find((item) => podKey(item) === focusedKey);
          if (match) {
            event.preventDefault();
            setDrawerPod({ pod: match, tab: 'logs' });
          }
        } else if ((event.key === 'f' || event.key === 'F') && focusedKey) {
          const match = orderedVisiblePods.find((item) => podKey(item) === focusedKey);
          if (match) {
            event.preventDefault();
            openTunnelForPod(match);
          }
        }
      } else if (tab === 'deployments' && orderedVisibleDeployments.length > 0) {
        if (event.key === 'j' || event.key === 'ArrowDown') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = orderedVisibleDeployments.findIndex(
              (item) => deploymentKey(item) === current,
            );
            const next = idx < 0 ? 0 : Math.min(orderedVisibleDeployments.length - 1, idx + 1);
            const key = orderedVisibleDeployments[next]
              ? deploymentKey(orderedVisibleDeployments[next])
              : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'k' || event.key === 'ArrowUp') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = orderedVisibleDeployments.findIndex(
              (item) => deploymentKey(item) === current,
            );
            const next = idx <= 0 ? 0 : idx - 1;
            const key = orderedVisibleDeployments[next]
              ? deploymentKey(orderedVisibleDeployments[next])
              : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'Enter' && focusedKey) {
          const match = orderedVisibleDeployments.find(
            (item) => deploymentKey(item) === focusedKey,
          );
          if (match) {
            event.preventDefault();
            setDrawerDeployment(match);
          }
        } else if ((event.key === 'f' || event.key === 'F') && focusedKey) {
          const match = orderedVisibleDeployments.find(
            (item) => deploymentKey(item) === focusedKey,
          );
          if (match) {
            event.preventDefault();
            openTunnelForDeployment(match);
          }
        }
      } else if (tab === 'secrets' && filteredSecrets.length > 0) {
        if (event.key === 'j' || event.key === 'ArrowDown') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = filteredSecrets.findIndex((item) => secretKey(item) === current);
            const next = idx < 0 ? 0 : Math.min(filteredSecrets.length - 1, idx + 1);
            const key = filteredSecrets[next] ? secretKey(filteredSecrets[next]) : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'k' || event.key === 'ArrowUp') {
          event.preventDefault();
          setFocusedKey((current) => {
            const idx = filteredSecrets.findIndex((item) => secretKey(item) === current);
            const next = idx <= 0 ? 0 : idx - 1;
            const key = filteredSecrets[next] ? secretKey(filteredSecrets[next]) : null;
            if (key) {
              document
                .querySelector(`[data-kube-key="${CSS.escape(key)}"]`)
                ?.scrollIntoView({ block: 'nearest' });
            }
            return key;
          });
        } else if (event.key === 'Enter' && focusedKey) {
          const match = filteredSecrets.find((item) => secretKey(item) === focusedKey);
          if (match) {
            event.preventDefault();
            setDrawerSecret(match);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    drawerPod,
    drawerDeployment,
    drawerSecret,
    tab,
    orderedVisiblePods,
    orderedVisibleDeployments,
    filteredSecrets,
    focusedKey,
    search,
    context,
    loadStatus,
    loadData,
    loadAux,
    openTunnelForPod,
    openTunnelForDeployment,
  ]);

  const clusterSelector =
    accounts.length > 1 ? (
      <select
        className="git-select kube-context-select"
        value={accountId ?? ''}
        aria-label={t('Cluster', 'Clúster')}
        title={t('Cluster', 'Clúster')}
        onChange={(event) => {
          const next = event.target.value ? Number(event.target.value) : null;
          setAccountId(next);
        }}
      >
        {accounts.map((account) => (
          <option key={account.id} value={account.id}>
            {account.name}
          </option>
        ))}
      </select>
    ) : null;

  if (!statusLoading && status && !status.configured) {
    return (
      <div className="git-hub kube-hub">
        {clusterSelector && (
          <div className="kube-setup-cluster-bar">
            <span className="jira-meta-label">{t('Cluster', 'Clúster')}</span>
            {clusterSelector}
          </div>
        )}
        <SetupHelp error={status.error} />
      </div>
    );
  }

  const switchTab = (next: Tab) => {
    setTab(next);
    setFocusedKey(null);
    setOnlyIssues(false);
  };

  const hasActiveFilters = Boolean(term) || Boolean(namespace) || onlyIssues;
  const clearAllFilters = () => {
    setSearch('');
    setNamespace('');
    setOnlyIssues(false);
  };

  const issueToggleCount =
    tab === 'pods'
      ? unhealthyPodCount
      : tab === 'deployments'
        ? degradedDeploymentCount
        : tab === 'events'
          ? warningEventCount
          : 0;

  const issueToggleLabel =
    tab === 'pods'
      ? t('Issues', 'Alertas')
      : tab === 'deployments'
        ? t('Degraded', 'Degradados')
        : t('Warnings', 'Advertencias');

  const searchPlaceholder =
    tab === 'pods'
      ? t('Filter pods by name, namespace, image, node, status…', 'Filtrar pods por nombre, namespace, imagen, nodo, estado…')
      : tab === 'deployments'
        ? t('Filter deployments by name, namespace, image…', 'Filtrar deployments por nombre, namespace, imagen…')
        : tab === 'secrets'
          ? t('Filter secrets by name, namespace, type, key…', 'Filtrar secrets por nombre, namespace, tipo, clave…')
          : tab === 'events'
            ? t('Filter events by reason, object, message…', 'Filtrar eventos por motivo, objeto, mensaje…')
            : t('Filter tunnels and recordings…', 'Filtrar túneles y grabaciones…');

  const activeRecordingsCount = recordings.filter((r) => r.status === 'recording').length;

  const copyAddress = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(message);
    } catch {
      ui.toast(t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'), 'danger');
    }
  };

  const clusterFooterLabel = [
    status?.context,
    status?.version,
    status?.awsRegion,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="git-hub kube-hub">
      <div className="jira-toolbar kube-toolbar">
        <div className="git-topbar kube-topbar">
          <div
            className="git-segmented"
            role="tablist"
            aria-label={t('Kubernetes views', 'Vistas de Kubernetes')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'pods'}
              className={`git-segmented-btn${tab === 'pods' ? ' is-active' : ''}`}
              onClick={() => switchTab('pods')}
            >
              <Icon name="box" width={14} height={14} />
              <span>{t('Pods', 'Pods')}</span>
              <span className="git-segmented-count">{pods.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'deployments'}
              className={`git-segmented-btn${tab === 'deployments' ? ' is-active' : ''}`}
              onClick={() => switchTab('deployments')}
            >
              <Icon name="layers" width={13} height={13} />
              <span>{t('Deployments', 'Deployments')}</span>
              <span className="git-segmented-count">{deployments.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'secrets'}
              className={`git-segmented-btn${tab === 'secrets' ? ' is-active' : ''}`}
              onClick={() => switchTab('secrets')}
            >
              <Icon name="lock" width={13} height={13} />
              <span>{t('Secrets', 'Secrets')}</span>
              <span className="git-segmented-count">{secrets.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'events'}
              className={`git-segmented-btn${tab === 'events' ? ' is-active' : ''}`}
              onClick={() => switchTab('events')}
            >
              <Icon name="bell" width={13} height={13} />
              <span>{t('Events', 'Eventos')}</span>
              <span
                className={`git-segmented-count${warningEventCount > 0 ? ' is-warn' : ''}`}
              >
                {events.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tunnels'}
              className={`git-segmented-btn${tab === 'tunnels' ? ' is-active' : ''}`}
              onClick={() => switchTab('tunnels')}
            >
              <Icon name="http" width={13} height={13} />
              <span>{t('Tunnels', 'Túneles')}</span>
              <span className="git-segmented-count">{tunnels.length}</span>
              {activeRecordingsCount > 0 && (
                <span className="git-status-dot tone-bad is-pulse" />
              )}
            </button>
          </div>

          <div className="git-topbar-right">
            {clusterSelector}
            {status && status.contexts.length > 1 && (
              <select
                className="git-select kube-context-select"
                value={context}
                aria-label={t('Context', 'Contexto')}
                onChange={(event) => {
                  const next = event.target.value;
                  setContext(next);
                  setNamespace('');
                  setFocusedKey(null);
                  void loadStatus(next);
                }}
              >
                {status.contexts.map((ctx) => (
                  <option key={ctx.name} value={ctx.name}>
                    {ctx.name}
                    {ctx.cluster && ctx.cluster !== ctx.name ? ` · ${ctx.cluster}` : ''}
                  </option>
                ))}
              </select>
            )}

            {lastUpdated && (
              <span className="git-updated-at mono">
                {dataLoading
                  ? t('syncing…', 'sincronizando…')
                  : lastUpdated.toLocaleTimeString(locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
              </span>
            )}

            <button
              type="button"
              className={`btn git-refresh-btn kube-refresh-btn${dataLoading ? ' is-spinning' : ''}`}
              onClick={() => {
                void loadStatus(context || undefined, true);
                void loadData();
                void loadAux();
              }}
              disabled={dataLoading || (!reachable && !statusLoading)}
              title={t('Refresh cluster data (R)', 'Actualizar datos del clúster (R)')}
            >
              <Icon name="refresh" width={13} height={13} />
              <span>{t('Refresh', 'Actualizar')}</span>
            </button>
          </div>
        </div>

        <div className="jira-toolbar-main kube-filter-row">
          <div className="git-search-wrap jira-search-wrap">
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
                className="git-search-clear"
                onClick={() => setSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={12} height={12} />
              </button>
            ) : (
              <kbd className="git-search-kbd">/</kbd>
            )}
          </div>

          {tab !== 'tunnels' && (
            <select
              className="git-select jira-toolbar-select"
              value={namespace}
              aria-label={t('Filter by namespace', 'Filtrar por namespace')}
              onChange={(event) => {
                setNamespace(event.target.value);
                setFocusedKey(null);
              }}
            >
              <option value="">{t('All namespaces', 'Todos los namespaces')}</option>
              {availableNamespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          )}

          {(tab === 'pods' || tab === 'deployments' || tab === 'events') && (
            <button
              type="button"
              className={`jira-closed-toggle kube-issues-toggle${onlyIssues ? ' is-active' : ''}${issueToggleCount > 0 ? ' has-issues' : ''}`}
              aria-pressed={onlyIssues}
              onClick={() => setOnlyIssues((value) => !value)}
              title={
                onlyIssues
                  ? t('Show all items', 'Mostrar todos los elementos')
                  : t('Show only items with issues', 'Mostrar solo elementos con alertas')
              }
            >
              <Icon name="alert-triangle" width={13} height={13} />
              <span>{issueToggleLabel}</span>
              {issueToggleCount > 0 && (
                <span className="kube-toggle-count mono">{issueToggleCount}</span>
              )}
            </button>
          )}
        </div>
      </div>

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ??
            t('Could not talk to the cluster.', 'No se pudo comunicar con el clúster.')}
          <span className="alert-hint">
            {t('Check that the context ', 'Verificá que el contexto ')}
            <code>{status.context}</code>
            {t(
              ' is reachable from this machine. Retrying automatically every 15 seconds.',
              ' sea accesible desde esta máquina. Se reintenta automáticamente cada 15 segundos.',
            )}
          </span>
          {status.refreshMode !== 'none' && (
            <button
              className="btn btn-sm mt"
              type="button"
              disabled={kubeconfigBusy}
              onClick={() => void refreshKubeconfig()}
            >
              {kubeconfigBusy
                ? t('Updating…', 'Actualizando…')
                : t('Update kubeconfig', 'Actualizar kubeconfig')}
            </button>
          )}
        </div>
      )}

      {kubeconfigNotice && !kubeconfigNotice.ok && (
        <div className="alert">
          {t('Could not update the kubeconfig.', 'No se pudo actualizar el kubeconfig.')}
          <span className="alert-hint">
            {t(
              'If the error is about credentials, renew the AWS session on the AWS page.',
              'Si el error es de credenciales, renová la sesión de AWS en la página AWS.',
            )}
          </span>
          <pre className="saml-log-output">
            {kubeconfigNotice.command}
            {'\n'}
            {kubeconfigNotice.output}
          </pre>
        </div>
      )}

      {kubeconfigNotice?.ok && (
        <div className="alert alert-tight">
          {t('Kubeconfig updated.', 'Kubeconfig actualizado.')}
        </div>
      )}

      {dataError && (
        <div className="alert">
          {dataError}
          <span className="alert-hint">
            {t(
              'It may be a permissions issue with the context ',
              'Puede ser un problema de permisos con el contexto ',
            )}
            <code>{context}</code>.
          </span>
        </div>
      )}

      {dataWarning && (
        <div className="alert alert-tight">
          {t('Partial data.', 'Datos parciales.')} {dataWarning}
          <span className="alert-hint">
            {t(
              'The rest of the page loaded normally.',
              'El resto de la página se cargó normalmente.',
            )}
          </span>
        </div>
      )}

      <div className="git-content-area">
        {tab === 'pods' && (
          <>
            {dataLoading && pods.length === 0 ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={24} />
              </div>
            ) : orderedVisiblePods.length === 0 ? (
              <EmptyState
                icon="box"
                title={
                  hasActiveFilters
                    ? t('No matching pods', 'No hay pods coincidentes')
                    : t('No pods found', 'No se encontraron pods')
                }
                description={
                  hasActiveFilters
                    ? t(
                        'Try clearing your search or switching to another namespace or filter.',
                        'Probá limpiar la búsqueda o cambiar de namespace o filtro.',
                      )
                    : t(
                        'Pods running in the selected context will appear here.',
                        'Los pods en ejecución en el contexto seleccionado aparecerán acá.',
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
            ) : groupedPods ? (
              <div className="git-pr-sections">
                {groupedPods.map((section) => (
                  <section key={section.id} className="git-pr-section">
                    <div className="git-section-head">
                      <span
                        className={`git-section-title${section.tone ? ` tone-${section.tone}` : ''}`}
                      >
                        {section.title}
                      </span>
                      <span className="git-section-count mono">{section.items.length}</span>
                    </div>
                    <div className="git-surface" role="list">
                      {section.items.map((pod) => {
                        const key = podKey(pod);
                        return (
                          <PodRowCard
                            key={key}
                            pod={pod}
                            focused={focusedKey === key}
                            activeTunnels={tunnelsByPodKey.get(key) ?? []}
                            activeRecording={activeRecordingByPodKey.get(key)}
                            onFocus={() => setFocusedKey(key)}
                            onOpenOverview={() => setDrawerPod({ pod, tab: 'overview' })}
                            onOpenLogs={() => setDrawerPod({ pod, tab: 'logs' })}
                            onForward={() => openTunnelForPod(pod)}
                          />
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="git-surface" role="list">
                {filteredPods.map((pod) => {
                  const key = podKey(pod);
                  return (
                    <PodRowCard
                      key={key}
                      pod={pod}
                      focused={focusedKey === key}
                      activeTunnels={tunnelsByPodKey.get(key) ?? []}
                      activeRecording={activeRecordingByPodKey.get(key)}
                      onFocus={() => setFocusedKey(key)}
                      onOpenOverview={() => setDrawerPod({ pod, tab: 'overview' })}
                      onOpenLogs={() => setDrawerPod({ pod, tab: 'logs' })}
                      onForward={() => openTunnelForPod(pod)}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'deployments' && (
          <>
            {dataLoading && deployments.length === 0 ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={4} height={24} />
              </div>
            ) : orderedVisibleDeployments.length === 0 ? (
              <EmptyState
                icon="layers"
                title={
                  hasActiveFilters
                    ? t('No matching deployments', 'No hay deployments coincidentes')
                    : t('No deployments found', 'No se encontraron deployments')
                }
                description={
                  hasActiveFilters
                    ? t(
                        'Try clearing your search or switching to another filter.',
                        'Probá limpiar la búsqueda o cambiar a otro filtro.',
                      )
                    : t(
                        'Deployments in the selected context will appear here.',
                        'Los deployments del contexto seleccionado aparecerán acá.',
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
            ) : groupedDeployments ? (
              <div className="git-pr-sections">
                {groupedDeployments.map((section) => (
                  <section key={section.id} className="git-pr-section">
                    <div className="git-section-head">
                      <span
                        className={`git-section-title${section.tone ? ` tone-${section.tone}` : ''}`}
                      >
                        {section.title}
                      </span>
                      <span className="git-section-count mono">{section.items.length}</span>
                    </div>
                    <div className="git-surface" role="list">
                      {section.items.map((dep) => {
                        const key = deploymentKey(dep);
                        const matchingPodCount = pods.filter(
                          (p) =>
                            p.namespace === dep.namespace && p.name.startsWith(`${dep.name}-`),
                        ).length;
                        return (
                          <DeploymentRowCard
                            key={key}
                            dep={dep}
                            focused={focusedKey === key}
                            matchingPodCount={matchingPodCount}
                            onFocus={() => setFocusedKey(key)}
                            onOpen={() => setDrawerDeployment(dep)}
                            onFilterPods={() => filterPodsForDeployment(dep)}
                            onForward={() => openTunnelForDeployment(dep)}
                          />
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="git-surface" role="list">
                {filteredDeployments.map((dep) => {
                  const key = deploymentKey(dep);
                  const matchingPodCount = pods.filter(
                    (p) => p.namespace === dep.namespace && p.name.startsWith(`${dep.name}-`),
                  ).length;
                  return (
                    <DeploymentRowCard
                      key={key}
                      dep={dep}
                      focused={focusedKey === key}
                      matchingPodCount={matchingPodCount}
                      onFocus={() => setFocusedKey(key)}
                      onOpen={() => setDrawerDeployment(dep)}
                      onFilterPods={() => filterPodsForDeployment(dep)}
                      onForward={() => openTunnelForDeployment(dep)}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'secrets' && (
          <>
            {dataLoading && secrets.length === 0 ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={22} />
              </div>
            ) : filteredSecrets.length === 0 ? (
              <EmptyState
                icon="lock"
                title={
                  hasActiveFilters
                    ? t('No matching secrets', 'No hay secrets coincidentes')
                    : t('No secrets found', 'No se encontraron secrets')
                }
                description={
                  hasActiveFilters
                    ? t(
                        'Try clearing your search or switching to another namespace.',
                        'Probá limpiar la búsqueda o cambiar de namespace.',
                      )
                    : t(
                        'Kubernetes secrets in the selected context will appear here.',
                        'Los secrets de Kubernetes del contexto seleccionado aparecerán acá.',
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
            ) : (
              <div className="git-surface" role="list">
                {filteredSecrets.map((secret) => {
                  const key = secretKey(secret);
                  return (
                    <SecretRowCard
                      key={key}
                      secret={secret}
                      focused={focusedKey === key}
                      onFocus={() => setFocusedKey(key)}
                      onOpen={() => setDrawerSecret(secret)}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'events' && (
          <>
            {eventsError && <div className="alert alert-tight">{eventsError}</div>}
            {dataLoading && events.length === 0 ? (
              <div className="git-surface git-skeleton-surface">
                <Skeleton lines={5} height={22} />
              </div>
            ) : filteredEvents.length === 0 ? (
              <EmptyState
                icon="bell"
                title={
                  hasActiveFilters
                    ? t('No matching events', 'No hay eventos coincidentes')
                    : t('No recent cluster events', 'No hay eventos recientes en el clúster')
                }
                description={
                  hasActiveFilters
                    ? t(
                        'Try clearing your search or switching to another filter.',
                        'Probá limpiar la búsqueda o cambiar a otro filtro.',
                      )
                    : t(
                        'Kubernetes events from the selected namespace will appear here.',
                        'Los eventos de Kubernetes del namespace seleccionado aparecerán acá.',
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
            ) : groupedEvents ? (
              <div className="git-pr-sections">
                {groupedEvents.map((section) => (
                  <section key={section.id} className="git-pr-section">
                    <div className="git-section-head">
                      <span
                        className={`git-section-title${section.tone ? ` tone-${section.tone}` : ''}`}
                      >
                        {section.title}
                      </span>
                      <span className="git-section-count mono">{section.items.length}</span>
                    </div>
                    <div className="git-surface" role="list">
                      {section.items.map((ev) => {
                        const podMatch = ev.object.startsWith('Pod/')
                          ? podsByKey.get(`${ev.namespace}/${ev.object.slice(4)}`)
                          : undefined;
                        return (
                          <EventRowCard
                            key={`${ev.namespace}/${ev.name}`}
                            event={ev}
                            linkedPod={podMatch}
                            onOpenPod={(pod) => setDrawerPod({ pod, tab: 'overview' })}
                          />
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="git-surface" role="list">
                {filteredEvents.map((ev) => {
                  const podMatch = ev.object.startsWith('Pod/')
                    ? podsByKey.get(`${ev.namespace}/${ev.object.slice(4)}`)
                    : undefined;
                  return (
                    <EventRowCard
                      key={`${ev.namespace}/${ev.name}`}
                      event={ev}
                      linkedPod={podMatch}
                      onOpenPod={(pod) => setDrawerPod({ pod, tab: 'overview' })}
                    />
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'tunnels' && (
          <div className="git-pr-sections">
            {tunnelsError && <div className="alert alert-tight">{tunnelsError}</div>}

            <section className="jira-detail-card kube-forward-card">
              <div className="jira-detail-section-head">
                <div className="jira-detail-section-title">
                  <h3>{t('New port forward', 'Nuevo port forward')}</h3>
                </div>
                <span className="git-tag git-tag-muted mono">127.0.0.1</span>
              </div>
              <form className="kube-tunnel-form" onSubmit={(event) => void startForward(event)}>
                <label className="field">
                  <span>{t('Target', 'Destino')}</span>
                  <select
                    value={tunnelForm.kind}
                    onChange={(event) =>
                      setTunnelForm((current) => ({
                        ...current,
                        kind: event.target.value as 'pod' | 'service' | 'deployment',
                        target: '',
                      }))
                    }
                  >
                    <option value="pod">{t('Pod', 'Pod')}</option>
                    <option value="service">{t('Service', 'Service')}</option>
                    <option value="deployment">{t('Deployment', 'Deployment')}</option>
                  </select>
                </label>

                <label className="field">
                  <span>{t('Namespace', 'Namespace')}</span>
                  <input
                    list="kube-tunnel-namespaces"
                    value={tunnelForm.namespace}
                    placeholder="default"
                    onChange={(event) =>
                      setTunnelForm((current) => ({ ...current, namespace: event.target.value }))
                    }
                  />
                  <datalist id="kube-tunnel-namespaces">
                    {availableNamespaces.map((item) => (
                      <option key={item} value={item} />
                    ))}
                  </datalist>
                </label>

                <label className="field">
                  <span>{t('Name', 'Nombre')}</span>
                  <input
                    list="kube-tunnel-targets"
                    value={tunnelForm.target}
                    placeholder={
                      tunnelForm.kind === 'service'
                        ? t('my-service', 'mi-servicio')
                        : t('my-pod', 'mi-pod')
                    }
                    onChange={(event) =>
                      setTunnelForm((current) => ({ ...current, target: event.target.value }))
                    }
                  />
                  <datalist id="kube-tunnel-targets">
                    {tunnelTargets.map((item) => (
                      <option key={item} value={item} />
                    ))}
                  </datalist>
                </label>

                <label className="field">
                  <span>{t('Target port', 'Puerto de destino')}</span>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={tunnelForm.remotePort}
                    onChange={(event) =>
                      setTunnelForm((current) => ({ ...current, remotePort: event.target.value }))
                    }
                  />
                </label>

                <label className="field">
                  <span>{t('Local port', 'Puerto local')}</span>
                  <input
                    type="number"
                    min={0}
                    max={65535}
                    value={tunnelForm.localPort}
                    title={t('0 picks a free port', '0 elige un puerto libre')}
                    onChange={(event) =>
                      setTunnelForm((current) => ({ ...current, localPort: event.target.value }))
                    }
                  />
                </label>

                <button
                  className="btn btn-primary kube-tunnel-submit"
                  type="submit"
                  disabled={tunnelBusy === 'start'}
                >
                  <Icon name="play" width={12} height={12} />
                  {tunnelBusy === 'start'
                    ? t('Starting…', 'Iniciando…')
                    : t('Start tunnel', 'Iniciar túnel')}
                </button>
              </form>
              <p className="kube-forward-hint">
                {t('Binds strictly to ', 'Se vincula solo a ')}
                <code>127.0.0.1</code>
                {t('. Leave local port at ', '. Dejá el puerto local en ')}
                <code>0</code>
                {t(' to pick a free port automatically.', ' para elegir un puerto libre automáticamente.')}
              </p>
            </section>

            <section className="git-pr-section">
              <div className="git-section-head">
                <span className="git-section-title tone-accent">
                  {t('Active tunnels', 'Túneles activos')}
                </span>
                <span className="git-section-count mono">{filteredTunnels.length}</span>
              </div>
              {filteredTunnels.length === 0 ? (
                <EmptyState
                  icon="http"
                  title={t('No active tunnels', 'No hay túneles activos')}
                  description={t(
                    'Start a port forward above or click the forward icon on any pod or deployment.',
                    'Iniciá un port forward arriba o hacé clic en el ícono de redirigir en cualquier pod o deployment.',
                  )}
                />
              ) : (
                <div className="git-surface" role="list">
                  {filteredTunnels.map((tunnel) => {
                    const tone: Tone =
                      tunnel.status === 'running'
                        ? 'ok'
                        : tunnel.status === 'error'
                          ? 'bad'
                          : 'warn';
                    const localAddr = `127.0.0.1:${tunnel.localPort}`;
                    return (
                      <div
                        key={tunnel.id}
                        className={`kube-row kube-tunnel-row${tone === 'bad' ? ' is-bad' : ''}`}
                        role="listitem"
                      >
                        <div className={`kube-state-icon is-${tone}`} aria-hidden="true">
                          <Icon name="http" width={14} height={14} />
                        </div>

                        <div className="git-pr-main">
                          <div className="git-pr-title-line">
                            <span className="jira-key-pill mono">{tunnel.namespace}</span>
                            <span className="git-pr-title mono">{localAddr}</span>
                            <Icon name="arrow-right" width={12} height={12} className="muted" />
                            <span className="kube-object-chip mono">
                              {tunnel.kind}/{tunnel.target}:{tunnel.remotePort}
                            </span>
                          </div>
                          <div className="git-pr-meta-line">
                            <span className="jira-meta-type mono">
                              {t('{count} clients', '{count} clientes', { count: tunnel.clients })}
                            </span>
                            <span className="git-meta-sep" aria-hidden="true">·</span>
                            <span className="git-pr-id mono">{tunnel.context}</span>
                            <span className="git-meta-sep" aria-hidden="true">·</span>
                            <span className="git-meta-time mono">{isoAge(tunnel.startedAt)}</span>
                            {tunnel.lastError && (
                              <>
                                <span className="git-meta-sep" aria-hidden="true">·</span>
                                <span className="jira-text-danger">{tunnel.lastError}</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="git-pr-signals">
                          <span className={`git-signal-pill tone-${tone}`} title={tunnel.lastError}>
                            <span
                              className={`git-status-dot tone-${tone}${tunnel.status === 'starting' ? ' is-pulse' : ''}`}
                            />
                            {tunnel.status}
                          </span>
                        </div>

                        <div className="git-pr-actions">
                          <button
                            type="button"
                            className="icon-link"
                            title={t('Copy local address', 'Copiar dirección local')}
                            onClick={() =>
                              void copyAddress(
                                localAddr,
                                t('Address copied', 'Dirección copiada'),
                              )
                            }
                          >
                            <Icon name="copy" width={14} height={14} />
                          </button>
                          <a
                            className="icon-link"
                            href={`http://${localAddr}`}
                            target="_blank"
                            rel="noreferrer"
                            title={t('Open http://{addr}', 'Abrir http://{addr}', {
                              addr: localAddr,
                            })}
                          >
                            <Icon name="external" width={14} height={14} />
                          </a>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={Boolean(tunnelBusy)}
                            onClick={() => void stopForward(tunnel)}
                          >
                            {t('Stop', 'Detener')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="git-pr-section">
              <div className="git-section-head">
                <span className="git-section-title">
                  {t('Log recordings', 'Grabaciones de logs')}
                </span>
                <span className="git-section-count mono">{filteredRecordings.length}</span>
              </div>
              {filteredRecordings.length === 0 ? (
                <EmptyState
                  icon="radio"
                  title={t('No log recordings yet', 'No hay grabaciones de logs todavía')}
                  description={t(
                    'Open any pod’s Logs tab and click Record to stream container logs to a local file.',
                    'Abrí la pestaña Logs de cualquier pod y hacé clic en Grabar para guardar logs en un archivo local.',
                  )}
                />
              ) : (
                <div className="git-surface" role="list">
                  {filteredRecordings.map((rec) => {
                    const tone: Tone =
                      rec.status === 'recording'
                        ? 'ok'
                        : rec.status === 'error'
                          ? 'bad'
                          : 'neutral';
                    return (
                      <div
                        key={rec.id}
                        className={`kube-row kube-tunnel-row${rec.status === 'stopped' ? ' is-done' : ''}`}
                        role="listitem"
                      >
                        <div className={`kube-state-icon is-${tone}`} aria-hidden="true">
                          <Icon name="radio" width={14} height={14} />
                        </div>

                        <div className="git-pr-main">
                          <div className="git-pr-title-line">
                            <span className="jira-key-pill mono">{rec.namespace}</span>
                            <span className="git-pr-title mono">{rec.pod}</span>
                            <span className="kube-object-chip mono">{rec.container}</span>
                          </div>
                          <div className="git-pr-meta-line">
                            <span className="git-pr-id mono kube-recording-path" title={rec.filePath}>
                              {rec.filePath}
                            </span>
                            <span className="git-meta-sep" aria-hidden="true">·</span>
                            <span className="git-meta-time mono">{formatBytes(rec.bytes)}</span>
                            <span className="git-meta-sep" aria-hidden="true">·</span>
                            <span className="git-meta-time mono">{isoAge(rec.startedAt)}</span>
                          </div>
                        </div>

                        <div className="git-pr-signals">
                          <span className={`git-signal-pill tone-${tone}`} title={rec.lastError}>
                            <span
                              className={`git-status-dot tone-${tone}${rec.status === 'recording' ? ' is-pulse' : ''}`}
                            />
                            {rec.status}
                          </span>
                        </div>

                        <div className="git-pr-actions">
                          <button
                            type="button"
                            className="icon-link"
                            title={t('Copy file path', 'Copiar ruta del archivo')}
                            onClick={() =>
                              void copyAddress(
                                rec.filePath,
                                t('File path copied', 'Ruta copiada'),
                              )
                            }
                          >
                            <Icon name="copy" width={14} height={14} />
                          </button>
                          {rec.status === 'recording' && (
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => void stopRecording(rec)}
                            >
                              {t('Stop', 'Detener')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {((tab === 'pods' && orderedVisiblePods.length > 0) ||
          (tab === 'deployments' && orderedVisibleDeployments.length > 0) ||
          (tab === 'secrets' && filteredSecrets.length > 0) ||
          (tab === 'events' && filteredEvents.length > 0) ||
          tab === 'tunnels') && (
          <div className="jira-footer-bar">
            <div className="git-footer-hints">
              {(tab === 'pods' || tab === 'deployments' || tab === 'secrets') && (
                <>
                  <span>
                    <kbd className="kbd">J</kbd> / <kbd className="kbd">K</kbd>{' '}
                    {t('navigate', 'navegar')}
                  </span>
                  <span>
                    <kbd className="kbd">Enter</kbd> {t('inspect', 'inspeccionar')}
                  </span>
                </>
              )}
              {tab === 'pods' && (
                <span>
                  <kbd className="kbd">L</kbd> {t('logs', 'logs')}
                </span>
              )}
              {(tab === 'pods' || tab === 'deployments') && (
                <span>
                  <kbd className="kbd">F</kbd> {t('forward', 'redirigir')}
                </span>
              )}
              <span>
                <kbd className="kbd">/</kbd> {t('search', 'buscar')}
              </span>
              <span>
                <kbd className="kbd">R</kbd> {t('refresh', 'actualizar')}
              </span>
            </div>
            {clusterFooterLabel && (
              <span className="jira-footer-projects mono" title={status?.server ?? undefined}>
                {clusterFooterLabel}
              </span>
            )}
          </div>
        )}
      </div>

      {drawerPod && (
        <PodDetailDrawer
          pod={drawerPod.pod}
          initialTab={drawerPod.tab}
          initialContainer={drawerPod.container}
          context={context}
          accountId={accountId}
          events={events}
          tunnels={tunnels}
          recordings={recordings}
          onClose={() => setDrawerPod(null)}
          onForward={(pod) => openTunnelForPod(pod)}
          onStartRecording={startRecording}
          onStopRecording={stopRecording}
          onStopTunnel={stopForward}
        />
      )}

      {drawerDeployment && (
        <DeploymentDetailDrawer
          deployment={drawerDeployment}
          context={context}
          matchingPods={pods.filter(
            (pod) =>
              pod.namespace === drawerDeployment.namespace &&
              pod.name.startsWith(`${drawerDeployment.name}-`),
          )}
          onClose={() => setDrawerDeployment(null)}
          onOpenPod={(pod) => {
            setDrawerDeployment(null);
            setDrawerPod({ pod, tab: 'overview' });
          }}
          onOpenPodLogs={(pod) => {
            setDrawerDeployment(null);
            setDrawerPod({ pod, tab: 'logs' });
          }}
          onForward={(dep) => openTunnelForDeployment(dep)}
          onFilterPods={(dep) => filterPodsForDeployment(dep)}
        />
      )}

      {drawerSecret && (
        <SecretDetailDrawer
          secret={drawerSecret}
          context={context}
          accountId={accountId}
          onClose={() => setDrawerSecret(null)}
        />
      )}
    </div>
  );
}
