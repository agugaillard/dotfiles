import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, PageHeader } from '../components';
import { useTheme } from '../theme';
import { useUI } from '../ui';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { TerminalSession } from './Terminal';
import {
  api,
  formatAge,
  type DockerComposeProject,
  type DockerBulkAction,
  type DockerContainer,
  type DockerImage,
  type DockerMount,
  type DockerOverview,
  type DockerPort,
  type DockerStatus,
  type DockerVolume,
} from '../lib/api';

type ContainerAction = 'start' | 'stop' | 'restart';
type ComposeAction = 'start' | 'stop' | 'restart' | 'up' | 'down';
type StateFilter = 'all' | 'running' | 'stopped';
type DetailTab = 'logs' | 'details';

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

function containerTone(container: DockerContainer): string {
  if (container.health === 'unhealthy') return 'bad';
  if (container.state === 'running') return container.health === 'starting' ? 'warn' : 'ok';
  if (container.state === 'paused' || container.state === 'restarting') return 'warn';
  if (container.state === 'dead') return 'bad';
  return 'neutral';
}

function healthTone(health: string): string {
  if (health === 'healthy') return 'ok';
  if (health === 'unhealthy') return 'bad';
  return 'warn';
}

function projectTone(project: DockerComposeProject): string {
  if (project.state === 'running') return 'ok';
  if (project.state === 'partial') return 'warn';
  return 'neutral';
}

function ageFrom(value: string | null): string {
  if (!value) return '—';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function portLabel(port: DockerPort): string {
  if (port.publicPort) {
    return `${port.hostIp ?? '0.0.0.0'}:${port.publicPort}→${port.privatePort}/${port.type}`;
  }
  return `${port.privatePort}/${port.type}`;
}

function portsLabel(container: DockerContainer): string {
  if (container.ports.length === 0) return '—';
  const shown = container.ports.slice(0, 2).map(portLabel).join(', ');
  const hidden = container.ports.length - 2;
  return hidden > 0 ? `${shown} +${hidden}` : shown;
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

function labelText(labels: Record<string, string>): string {
  const entries = Object.entries(labels).map(([key, value]) => (value ? `${key}=${value}` : key));
  return entries.length > 0 ? entries.join(', ') : '—';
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
      checked={checked}
      onChange={onChange}
      aria-label={label}
      disabled={disabled}
    />
  );
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <>
      <Card title={t('Docker is not reachable', 'No se puede acceder a Docker')}>
        <p className="muted-block">
          {t(
            'The backend uses the Docker CLI. Make sure Docker is running, your user can access the daemon socket, and the',
            'El backend usa la CLI de Docker. Asegúrate de que Docker esté en ejecución, de que tu usuario pueda acceder al socket del daemon y de que el binario',
          )}{' '}
          <code>docker</code>{' '}
          {t('binary is on', 'esté en')} <code>PATH</code>.
        </p>
        <p className="muted-block">
          {t(
            'Then reload this page. Docker Compose is optional; containers still work without it.',
            'Después recarga esta página. Docker Compose es opcional; los contenedores funcionan sin él.',
          )}
        </p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <code>{value || '—'}</code>
    </div>
  );
}

function MountTable({ mounts }: { mounts: DockerMount[] }) {
  const { t } = useI18n();
  if (mounts.length === 0) return <p className="muted">{t('No mounts.', 'Sin montajes.')}</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('Type', 'Tipo')}</th>
            <th>{t('Source', 'Origen')}</th>
            <th>{t('Destination', 'Destino')}</th>
            <th>{t('Mode', 'Modo')}</th>
          </tr>
        </thead>
        <tbody>
          {mounts.map((mount, index) => (
            <tr key={`${mount.destination}-${index}`}>
              <td className="dim">{mount.type}</td>
              <td className="mono dim">{mount.source}</td>
              <td className="mono">{mount.destination}</td>
              <td className="dim">{mount.readWrite ? 'rw' : 'ro'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DockerPage() {
  const ui = useUI();
  const { resolved } = useTheme();
  const { t } = useI18n();
  const [status, setStatus] = useState<DockerStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [overview, setOverview] = useState<DockerOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [tab, setTab] = useState<'containers' | 'compose' | 'images' | 'volumes'>('containers');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [projectFilter, setProjectFilter] = useState('');
  const [acting, setActing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedContainers, setSelectedContainers] = useState<Set<string>>(new Set());
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set());
  const [selectedVolumes, setSelectedVolumes] = useState<Set<string>>(new Set());

  const [logContainer, setLogContainer] = useState<DockerContainer | null>(null);
  const [shellContainer, setShellContainer] = useState<DockerContainer | null>(null);
  const [terminalEnabled, setTerminalEnabled] = useState<boolean | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('logs');
  const [logTail, setLogTail] = useState(200);
  const [logs, setLogs] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadStatus = async (silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      setStatus(await api.docker.status());
    } catch (err) {
      setStatus(emptyStatus(err instanceof Error ? err.message : t('Could not query Docker', 'No se pudo consultar Docker')));
    } finally {
      if (!silent) setStatusLoading(false);
    }
  };

  const loadOverview = async () => {
    if (!status?.available) return;
    setLoading(true);
    try {
      const data = await api.docker.overview();
      setOverview(data);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not read Docker', 'No se pudo leer Docker'));
      void loadStatus(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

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
  }, [status?.available]);

  useEffect(() => {
    if (!status?.available) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadStatus(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [status?.available]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!logContainer && !shellContainer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLogContainer(null);
        setShellContainer(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logContainer, shellContainer]);

  const loadLogs = async (container: DockerContainer, tail = logTail) => {
    setLogsLoading(true);
    setLogsError(null);
    try {
      const data = await api.docker.logs(container.id, tail);
      setLogs(data.logs);
    } catch (err) {
      setLogs('');
      setLogsError(err instanceof Error ? err.message : t('Could not read logs', 'No se pudieron leer los logs'));
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    if (logContainer && detailTab === 'logs') void loadLogs(logContainer, logTail);
  }, [logContainer, logTail, detailTab]);

  const openContainer = (container: DockerContainer) => {
    setShellContainer(null);
    setLogContainer(container);
    setDetailTab('logs');
    setLogs('');
    setLogsError(null);
    setCopied(false);
  };

  const openShell = (container: DockerContainer) => {
    setLogContainer(null);
    setShellContainer(container);
  };

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(logs);
      setCopied(true);
      setNotice(t('Logs copied', 'Logs copiados'));
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(t('Could not copy logs', 'No se pudieron copiar los logs'));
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
      setNotice(`${container.name}: ${pastTense(action, t)}`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Docker action failed', 'La acción de Docker falló'));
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
      setNotice(t('{name}: deleted', '{name}: eliminado', { name: container.name }));
      if (logContainer?.id === container.id) setLogContainer(null);
      if (shellContainer?.id === container.id) setShellContainer(null);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the container', 'No se pudo eliminar el contenedor'),
      );
    } finally {
      setActing(null);
    }
  };

  const removeImage = async (image: DockerImage) => {
    const force = image.containers > 0;
    const label = imageReference(image);
    const reference = imageReference(image);
    const ok = await ui.confirm({
      title: t('Delete {name}?', '¿Eliminar {name}?', { name: label }),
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
      setNotice(t('{name}: deleted', '{name}: eliminado', { name: label }));
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the image', 'No se pudo eliminar la imagen'),
      );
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
      setNotice(t('{name}: deleted', '{name}: eliminado', { name: volume.name }));
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the volume', 'No se pudo eliminar el volumen'),
      );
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
            : t(
                'The selected containers will stop.',
                'Los contenedores seleccionados se detendrán.',
              ),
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
      setNotice(`${subject}: ${pastTense(action, t)}`);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Compose action failed', 'La acción de Compose falló'),
      );
    } finally {
      setActing(null);
    }
  };

  const containers = overview?.containers ?? [];
  const projects = overview?.projects ?? [];
  const images = overview?.images ?? [];
  const volumes = overview?.volumes ?? [];
  const term = search.trim().toLowerCase();

  const filteredContainers = useMemo(
    () =>
      containers.filter((container) => {
        if (stateFilter === 'running' && container.state !== 'running') return false;
        if (stateFilter === 'stopped' && container.state === 'running') return false;
        if (projectFilter && container.composeProject !== projectFilter) return false;
        if (!term) return true;
        return [
          container.name,
          container.image,
          container.command,
          container.state,
          container.composeProject ?? '',
          container.composeService ?? '',
          ...container.ports.map(portLabel),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [containers, stateFilter, projectFilter, term],
  );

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

  const filteredImages = useMemo(
    () =>
      images.filter((image) => {
        if (!term) return true;
        return [
          image.repository,
          image.tag,
          image.id,
          image.digest ?? '',
          image.size,
        ]
          .join(' ')
          .toLowerCase()
          .includes(term);
      }),
    [images, term],
  );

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

  const visibleContainerIds = filteredContainers.map((container) => container.id);
  const visibleImageKeys = filteredImages.map(imageKey);
  const allContainersSelected =
    visibleContainerIds.length > 0 &&
    visibleContainerIds.every((id) => selectedContainers.has(id));
  const someContainersSelected = visibleContainerIds.some((id) => selectedContainers.has(id));
  const allImagesSelected =
    visibleImageKeys.length > 0 && visibleImageKeys.every((key) => selectedImages.has(key));
  const someImagesSelected = visibleImageKeys.some((key) => selectedImages.has(key));

  const visibleVolumeNames = filteredVolumes.map((volume) => volume.name);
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

  const toggleAllVolumes = () => {
    setSelectedVolumes(allVolumesSelected ? new Set() : new Set(visibleVolumeNames));
  };

  const bulk = async (action: DockerBulkAction) => {
    const stopped = containers.filter((container) => container.state !== 'running').length;
    const unused = images.filter((image) => image.containers === 0).length;
    const unusedVolumes = volumes.filter((volume) => volume.containers === 0).length;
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
      setNotice(
        result.count > 0
          ? result.count === 1
            ? t('{count} item removed', '{count} elemento eliminado', { count: result.count })
            : t('{count} items removed', '{count} elementos eliminados', { count: result.count })
          : t('Cleanup completed', 'Limpieza completada'),
      );
      if (action === 'pruneContainers') setLogContainer(null);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Bulk Docker action failed', 'La acción masiva de Docker falló'),
      );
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
        const reason =
          first.reason instanceof Error ? first.reason.message : String(first.reason);
        setError(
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
              ),
        );
      } else {
        setNotice(
          targets.length === 1
            ? t('{count} container deleted', '{count} contenedor eliminado', {
                count: targets.length,
              })
            : t('{count} containers deleted', '{count} contenedores eliminados', {
                count: targets.length,
              }),
        );
      }
      if (logContainer && targets.some((container) => container.id === logContainer.id)) {
        setLogContainer(null);
      }
      if (shellContainer && targets.some((container) => container.id === shellContainer.id)) {
        setShellContainer(null);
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
        const reason =
          first.reason instanceof Error ? first.reason.message : String(first.reason);
        setError(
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
              ),
        );
      } else {
        setNotice(
          targets.length === 1
            ? t('{count} volume deleted', '{count} volumen eliminado', {
                count: targets.length,
              })
            : t('{count} volumes deleted', '{count} volúmenes eliminados', {
                count: targets.length,
              }),
        );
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
        const reason =
          first.reason instanceof Error ? first.reason.message : String(first.reason);
        setError(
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
              ),
        );
      } else {
        setNotice(
          targets.length === 1
            ? t('{count} image tag deleted', '{count} etiqueta de imagen eliminada', {
                count: targets.length,
              })
            : t('{count} image tags deleted', '{count} etiquetas de imagen eliminadas', {
                count: targets.length,
              }),
        );
      }
      await loadOverview();
    } finally {
      setActing(null);
    }
  };

  if (!statusLoading && status && !status.available) {
    return (
      <>
        <PageHeader
          icon="docker"
          title="Docker"
          subtitle={t(
            'Containers, Compose projects, logs, and stats.',
            'Contenedores, proyectos de Compose, logs y estadísticas.',
          )}
          actions={
            <span className="pill pill-bad">{t('not available', 'no disponible')}</span>
          }
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  const totals = overview?.totals;
  const running = totals?.running ?? status?.runningContainers ?? 0;
  const containerCount = totals?.containers ?? status?.containers ?? 0;
  const projectCount = totals?.projects ?? projects.length;
  const unhealthy = totals?.unhealthy ?? 0;
  const serviceCount = projects.reduce(
    (sum, project) => sum + project.services.length,
    0,
  );

  return (
    <>
      <PageHeader
        icon="docker"
        title="Docker"
        subtitle={
          status?.available
            ? `Docker ${status.version ?? ''}${status.composeVersion ? ` · Compose ${status.composeVersion}` : ''}${status.context ? ` · ${status.context}` : ''}`
            : t('Connecting to Docker…', 'Conectando con Docker…')
        }
        actions={
          <>
            {notice && <span className="pill pill-ok">{notice}</span>}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading
                  ? t('updating…', 'actualizando…')
                  : t('updated {time}', 'actualizado {time}', {
                      time: lastUpdated.toLocaleTimeString('en-US'),
                    })}
              </span>
            )}
            <button
              className="btn"
              type="button"
              onClick={() => {
                void loadStatus(true);
                void loadOverview();
              }}
              disabled={loading || statusLoading}
            >
              {t('Refresh', 'Actualizar')}
            </button>
            <span className={`pill ${status?.available ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading
                ? t('connecting', 'conectando')
                : status?.available
                  ? t('connected', 'conectado')
                  : t('disconnected', 'desconectado')}
            </span>
          </>
        }
      />

      {error && <div className="alert">{error}</div>}
      {overview?.errors.stats && (
        <div className="alert alert-tight">
          {t('Stats: {error}', 'Estadísticas: {error}', { error: overview.errors.stats })}
        </div>
      )}
      {unhealthy > 0 && (
        <div className="alert alert-tight">
          {unhealthy === 1
            ? t(
                '{count} container reporting unhealthy.',
                '{count} contenedor reporta un estado incorrecto.',
                { count: unhealthy },
              )
            : t(
                '{count} containers reporting unhealthy.',
                '{count} contenedores reportan un estado incorrecto.',
                { count: unhealthy },
              )}
        </div>
      )}

      <div className="grid grid-4">
        <Card title={t('Containers', 'Contenedores')} hint={status?.host}>
          <span className="big-number">{running}</span>
          <span className="muted">
            {t('running of {count}', 'en ejecución de {count}', { count: containerCount })}
            {totals
              ? ` · ${t('{count} stopped', '{count} detenidos', { count: totals.stopped })}`
              : ''}
          </span>
        </Card>
        <Card
          title="Compose"
          hint={
            status?.composeVersion
              ? t('available', 'disponible')
              : t('not installed', 'no instalado')
          }
        >
          <span className="big-number">{projectCount}</span>
          <span className="muted">
            {serviceCount === 1
              ? t('{count} service', '{count} servicio', { count: serviceCount })
              : t('{count} services', '{count} servicios', { count: serviceCount })}
          </span>
        </Card>
        <Card title={t('Images', 'Imágenes')}>
          <span className="big-number">{totals?.images ?? status?.images ?? 0}</span>
          <span className="muted">{t('local images', 'imágenes locales')}</span>
        </Card>
        <Card title={t('Volumes', 'Volúmenes')}>
          <span className="big-number">{totals?.volumes ?? status?.volumes ?? 0}</span>
          <span className="muted">{t('local volumes', 'volúmenes locales')}</span>
        </Card>
      </div>

      <div className="tabs">
        <button
          className={`tab${tab === 'containers' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('containers')}
        >
          {t('Containers', 'Contenedores')}
          <span className="tab-count">{filteredContainers.length}</span>
        </button>
        <button
          className={`tab${tab === 'compose' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('compose')}
        >
          Compose
          <span className="tab-count">{filteredProjects.length}</span>
        </button>
        <button
          className={`tab${tab === 'images' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('images')}
        >
          {t('Images', 'Imágenes')}
          <span className="tab-count">{filteredImages.length}</span>
        </button>
        <button
          className={`tab${tab === 'volumes' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('volumes')}
        >
          {t('Volumes', 'Volúmenes')}
          <span className="tab-count">{filteredVolumes.length}</span>
        </button>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              type="search"
              placeholder={t(
                'container, image, compose service, port…',
                'contenedor, imagen, servicio de compose, puerto…',
              )}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>

          {tab === 'containers' && (
            <>
              <label className="field">
                <span>{t('State', 'Estado')}</span>
                <select
                  value={stateFilter}
                  onChange={(event) => setStateFilter(event.target.value as StateFilter)}
                >
                  <option value="all">{t('all', 'todos')}</option>
                  <option value="running">{t('running', 'en ejecución')}</option>
                  <option value="stopped">{t('stopped', 'detenidos')}</option>
                </select>
              </label>

              {projects.length > 0 && (
                <label className="field">
                  <span>{t('Compose project', 'Proyecto de Compose')}</span>
                  <select
                    value={projectFilter}
                    onChange={(event) => setProjectFilter(event.target.value)}
                  >
                    <option value="">{t('all', 'todos')}</option>
                    {projects.map((project) => (
                      <option key={project.name} value={project.name}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        <div className="docker-toolbar-actions">
          {tab === 'containers' && (
            <>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => void bulk('pruneContainers')}
                disabled={Boolean(acting) || loading}
              >
                {t('Remove stopped', 'Eliminar detenidos')}
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedContainers()}
                disabled={Boolean(acting) || loading || selectedContainerTargets.length === 0}
              >
                {t('Delete selected', 'Eliminar seleccionados')}
                {selectedContainerTargets.length > 0
                  ? ` (${selectedContainerTargets.length})`
                  : ''}
              </button>
            </>
          )}
          {tab === 'images' && (
            <>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => void bulk('pruneImages')}
                disabled={Boolean(acting) || loading}
              >
                {t('Prune unused', 'Limpiar sin usar')}
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedImages()}
                disabled={Boolean(acting) || loading || selectedImageTargets.length === 0}
              >
                {t('Delete selected', 'Eliminar seleccionados')}
                {selectedImageTargets.length > 0
                  ? ` (${selectedImageTargets.length})`
                  : ''}
              </button>
            </>
          )}
          {tab === 'volumes' && (
            <>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => void bulk('pruneVolumes')}
                disabled={Boolean(acting) || loading}
              >
                {t('Prune unused', 'Limpiar sin usar')}
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedVolumes()}
                disabled={Boolean(acting) || loading || selectedVolumeTargets.length === 0}
              >
                {t('Delete selected', 'Eliminar seleccionados')}
                {selectedVolumeTargets.length > 0
                  ? ` (${selectedVolumeTargets.length})`
                  : ''}
              </button>
            </>
          )}
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading || !status?.available}
          >
            {loading ? t('Loading…', 'Cargando…') : t('Refresh', 'Actualizar')}
          </button>
        </div>
      </div>

      {tab === 'containers' && (
        <div className="table-wrap">
          {statusLoading || (loading && !overview) ? (
            <p className="table-empty">{t('Loading containers…', 'Cargando contenedores…')}</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th className="docker-select-cell">
                    <SelectAllCheckbox
                      checked={allContainersSelected}
                      indeterminate={!allContainersSelected && someContainersSelected}
                      onChange={toggleAllContainers}
                      label={t('Select all containers', 'Seleccionar todos los contenedores')}
                      disabled={visibleContainerIds.length === 0}
                    />
                  </th>
                  <th>{t('Container', 'Contenedor')}</th>
                  <th>{t('Image', 'Imagen')}</th>
                  <th>{t('State', 'Estado')}</th>
                  <th>{t('Ports', 'Puertos')}</th>
                  <th className="num">CPU</th>
                  <th className="num">{t('Memory', 'Memoria')}</th>
                  <th className="num">{t('Age', 'Antigüedad')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredContainers.map((container) => {
                  const stats = overview?.stats[container.id];
                  return (
                    <tr key={container.id}>
                      <td className="docker-select-cell">
                        <input
                          type="checkbox"
                          checked={selectedContainers.has(container.id)}
                          onChange={() => toggleContainer(container.id)}
                          aria-label={t('Select {name}', 'Seleccionar {name}', {
                            name: container.name,
                          })}
                        />
                      </td>
                      <td>
                        <div className="cell-stack">
                          <span className="mono strong">{container.name}</span>
                          <span className="sub">
                            {container.composeProject
                              ? `${container.composeProject} / ${container.composeService ?? '—'}`
                              : container.id.slice(0, 12)}
                          </span>
                        </div>
                      </td>
                      <td className="mono dim docker-image-cell" title={container.image}>
                        {container.image}
                      </td>
                      <td>
                        <div className="cell-stack">
                          <span>
                            <span className={`badge badge-${containerTone(container)}`}>
                              {container.state}
                            </span>
                            {container.health && (
                              <span
                                className={`badge badge-${healthTone(container.health)} draft-badge`}
                              >
                                {container.health}
                              </span>
                            )}
                          </span>
                          <span className="sub">{container.status}</span>
                        </div>
                      </td>
                      <td className="mono dim docker-ports-cell" title={container.ports.map(portLabel).join('\n')}>
                        {portsLabel(container)}
                      </td>
                      <td className="num mono">
                        {stats?.cpuPercent !== null && stats?.cpuPercent !== undefined
                          ? `${stats.cpuPercent.toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="num mono dim">
                        {stats?.memoryUsage ?? '—'}
                        {stats?.memoryPercent !== null && stats?.memoryPercent !== undefined
                          ? ` · ${stats.memoryPercent.toFixed(1)}%`
                          : ''}
                      </td>
                      <td className="num mono dim">
                        {ageFrom(container.state === 'running' ? container.startedAt : container.createdAt)}
                      </td>
                      <td className="actions-cell">
                        <div className="docker-row-actions">
                          {container.state === 'running' && (
                            <button
                              className="link-btn"
                              type="button"
                              title={
                                terminalEnabled === false
                                  ? t(
                                      'Terminal is disabled on the backend',
                                      'La terminal está deshabilitada en el backend',
                                    )
                                  : t(
                                      'Open bash inside the container',
                                      'Abrir bash dentro del contenedor',
                                    )
                              }
                              disabled={Boolean(acting) || terminalEnabled === false}
                              onClick={() => openShell(container)}
                            >
                              {t('Shell', 'Terminal')}
                            </button>
                          )}
                          <button className="link-btn" type="button" onClick={() => openContainer(container)}>
                            {t('Logs', 'Logs')}
                          </button>
                          {container.state === 'running' ? (
                            <>
                              <button
                                className="link-btn"
                                type="button"
                                disabled={Boolean(acting)}
                                onClick={() => void act(container, 'restart')}
                              >
                                {t('Restart', 'Reiniciar')}
                              </button>
                              <button
                                className="link-btn"
                                type="button"
                                disabled={Boolean(acting)}
                                onClick={() => void act(container, 'stop')}
                              >
                                {t('Stop', 'Detener')}
                              </button>
                            </>
                          ) : (
                            <button
                              className="link-btn"
                              type="button"
                              disabled={Boolean(acting)}
                              onClick={() => void act(container, 'start')}
                            >
                              {t('Start', 'Iniciar')}
                            </button>
                          )}
                          <button
                            className="link-btn link-btn-danger"
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() => void removeContainer(container)}
                          >
                            {t('Delete', 'Eliminar')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {filteredContainers.length === 0 && !loading && !statusLoading && (
            <p className="table-empty">
              {t(
                'No containers match the current filters.',
                'Ningún contenedor coincide con los filtros actuales.',
              )}
            </p>
          )}
        </div>
      )}

      {tab === 'images' && (
        <div className="table-wrap">
          {overview?.errors.images && (
            <div className="alert alert-tight">
              {t('Images: {error}', 'Imágenes: {error}', { error: overview.errors.images })}
            </div>
          )}
          <table className="table">
            <thead>
              <tr>
                <th className="docker-select-cell">
                  <SelectAllCheckbox
                    checked={allImagesSelected}
                    indeterminate={!allImagesSelected && someImagesSelected}
                    onChange={toggleAllImages}
                    label={t('Select all images', 'Seleccionar todas las imágenes')}
                    disabled={visibleImageKeys.length === 0}
                  />
                </th>
                <th>{t('Repository', 'Repositorio')}</th>
                <th>{t('Tag', 'Etiqueta')}</th>
                <th>ID</th>
                <th>{t('Size', 'Tamaño')}</th>
                <th className="num">{t('Containers', 'Contenedores')}</th>
                <th>{t('Created', 'Creado')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredImages.map((image) => (
                <tr key={`${image.id}:${image.repository}:${image.tag}`}>
                  <td className="docker-select-cell">
                    <input
                      type="checkbox"
                      checked={selectedImages.has(imageKey(image))}
                      onChange={() => toggleImage(imageKey(image))}
                      aria-label={t('Select {name}', 'Seleccionar {name}', {
                        name: imageReference(image),
                      })}
                    />
                  </td>
                  <td className="mono strong">
                    {image.repository === '<none>'
                      ? t('(dangling)', '(sin etiqueta)')
                      : image.repository}
                  </td>
                  <td className="mono dim">{image.tag === '<none>' ? '—' : image.tag}</td>
                  <td className="mono dim" title={image.digest ?? image.id}>
                    {image.id.replace(/^sha256:/, '').slice(0, 12)}
                  </td>
                  <td className="mono dim">{image.size}</td>
                  <td className="num mono dim">{image.containers}</td>
                  <td className="mono dim">{image.createdSince || '—'}</td>
                  <td className="actions-cell">
                    <div className="docker-row-actions">
                      <button
                        className="link-btn link-btn-danger"
                        type="button"
                        disabled={Boolean(acting)}
                        onClick={() => void removeImage(image)}
                      >
                        {t('Delete', 'Eliminar')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredImages.length === 0 && !loading && (
            <p className="table-empty">
              {t(
                'No images match the current filters.',
                'Ninguna imagen coincide con los filtros actuales.',
              )}
            </p>
          )}
        </div>
      )}

      {tab === 'volumes' && (
        <div className="table-wrap">
          {overview?.errors.volumes && (
            <div className="alert alert-tight">
              {t('Volumes: {error}', 'Volúmenes: {error}', { error: overview.errors.volumes })}
            </div>
          )}
          <table className="table">
            <thead>
              <tr>
                <th className="docker-select-cell">
                  <SelectAllCheckbox
                    checked={allVolumesSelected}
                    indeterminate={!allVolumesSelected && someVolumesSelected}
                    onChange={toggleAllVolumes}
                    label={t('Select all volumes', 'Seleccionar todos los volúmenes')}
                    disabled={visibleVolumeNames.length === 0}
                  />
                </th>
                <th>{t('Name', 'Nombre')}</th>
                <th>Driver</th>
                <th>{t('Mountpoint', 'Punto de montaje')}</th>
                <th className="num">{t('Containers', 'Contenedores')}</th>
                <th>{t('Labels', 'Etiquetas')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredVolumes.map((volume) => (
                <tr key={volume.name}>
                  <td className="docker-select-cell">
                    <input
                      type="checkbox"
                      checked={selectedVolumes.has(volume.name)}
                      onChange={() => toggleVolume(volume.name)}
                      aria-label={t('Select {name}', 'Seleccionar {name}', {
                        name: volume.name,
                      })}
                    />
                  </td>
                  <td className="mono strong">{volume.name}</td>
                  <td className="mono dim" title={`${volume.driver} · ${volume.scope}`}>
                    {volume.driver}
                  </td>
                  <td className="mono dim docker-mount-cell" title={volume.mountpoint}>
                    {volume.mountpoint || '—'}
                  </td>
                  <td className="num mono dim">{volume.containers}</td>
                  <td className="dim docker-labels-cell" title={labelText(volume.labels)}>
                    {labelText(volume.labels)}
                  </td>
                  <td className="actions-cell">
                    <div className="docker-row-actions">
                      <button
                        className="link-btn link-btn-danger"
                        type="button"
                        disabled={Boolean(acting)}
                        onClick={() => void removeVolume(volume)}
                      >
                        {t('Delete', 'Eliminar')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredVolumes.length === 0 && !loading && (
            <p className="table-empty">
              {t(
                'No volumes match the current filters.',
                'Ningún volumen coincide con los filtros actuales.',
              )}
            </p>
          )}
        </div>
      )}

      {tab === 'compose' && (
        <div className="docker-projects">
          {filteredProjects.length === 0 && !loading && (
            <p className="table-empty">
              {t('No Compose projects found.', 'No se encontraron proyectos de Compose.')}
            </p>
          )}

          {filteredProjects.map((project) => (
            <Card
              key={project.name}
              title={project.name}
              hint={
                <span className={`badge badge-${projectTone(project)}`}>
                  {project.state}
                </span>
              }
              className="docker-project"
            >
              <div className="docker-project-meta">
                <span className="mono dim" title={project.configFiles.join('\n')}>
                  {project.workingDir ??
                    project.configFiles[0] ??
                    t('working directory unavailable', 'directorio de trabajo no disponible')}
                </span>
                <span className="muted">
                  {project.containers === 1
                    ? t(
                        '{running}/{total} container',
                        '{running}/{total} contenedor',
                        { running: project.running, total: project.containers },
                      )
                    : t(
                        '{running}/{total} containers',
                        '{running}/{total} contenedores',
                        { running: project.running, total: project.containers },
                      )}
                </span>
              </div>

              <div className="docker-project-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion}
                  onClick={() => void actProject(project, 'up')}
                >
                  {t('Up', 'Levantar')}
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion || project.running === 0}
                  onClick={() => void actProject(project, 'restart')}
                >
                  {t('Restart', 'Reiniciar')}
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion || project.running === 0}
                  onClick={() => void actProject(project, 'stop')}
                >
                  {t('Stop', 'Detener')}
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion}
                  onClick={() => void actProject(project, 'down')}
                >
                  {t('Down', 'Bajar')}
                </button>
              </div>

              {project.services.length > 0 ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{t('Service', 'Servicio')}</th>
                        <th className="num">{t('Containers', 'Contenedores')}</th>
                        <th>{t('State', 'Estado')}</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {project.services.map((service) => (
                        <tr key={service.name}>
                          <td className="mono strong">{service.name}</td>
                          <td className="num mono dim">
                            {service.running}/{service.containers}
                          </td>
                          <td>
                            <span className={`badge badge-${service.state === 'running' ? 'ok' : service.state === 'partial' ? 'warn' : 'neutral'}`}>
                              {service.state}
                            </span>
                          </td>
                          <td className="actions-cell">
                            <div className="docker-row-actions">
                              {service.running < service.containers && (
                                <button
                                  className="link-btn"
                                  type="button"
                                  disabled={Boolean(acting) || !status?.composeVersion}
                                  onClick={() => void actProject(project, 'start', service.name)}
                                >
                                  {t('Start', 'Iniciar')}
                                </button>
                              )}
                              {service.running > 0 && (
                                <>
                                  <button
                                    className="link-btn"
                                    type="button"
                                    disabled={Boolean(acting) || !status?.composeVersion}
                                    onClick={() => void actProject(project, 'restart', service.name)}
                                  >
                                    {t('Restart', 'Reiniciar')}
                                  </button>
                                  <button
                                    className="link-btn"
                                    type="button"
                                    disabled={Boolean(acting) || !status?.composeVersion}
                                    onClick={() => void actProject(project, 'stop', service.name)}
                                  >
                                    {t('Stop', 'Detener')}
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="table-empty">
                  {t(
                    'No containers. Use Up to start the project.',
                    'No hay contenedores. Usa Levantar para iniciar el proyecto.',
                  )}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      <p className="terminal-hint">
        {t(
          'Read-write through the Docker CLI. Containers and images can be deleted with confirmation. Compose actions use the project files detected from container labels and',
          'Lectura y escritura mediante la CLI de Docker. Los contenedores y las imágenes se pueden eliminar con confirmación. Las acciones de Compose usan los archivos de proyecto detectados a partir de las etiquetas de los contenedores y',
        )}{' '}
        <code>docker compose ls</code>.
      </p>

      {shellContainer && (
        <div className="drawer-backdrop" onClick={() => setShellContainer(null)}>
          <aside
            className="drawer docker-shell-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="drawer-head">
              <div>
                <h2 className="mono">{shellContainer.name}</h2>
                <p className="muted">bash · {shellContainer.image}</p>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setShellContainer(null)}
                aria-label={t('Close', 'Cerrar')}
              >
                ✕
              </button>
            </header>
            <div className="docker-shell-body">
              <TerminalSession
                key={shellContainer.name}
                resolved={resolved}
                container={shellContainer.name}
                shell="bash"
                sessionKey={`xj-docker-shell-${shellContainer.name}`}
              />
            </div>
          </aside>
        </div>
      )}

      {logContainer && (
        <div className="drawer-backdrop" onClick={() => setLogContainer(null)}>
          <aside className="drawer" onClick={(event) => event.stopPropagation()}>
            <header className="drawer-head">
              <div>
                <h2 className="mono">{logContainer.name}</h2>
                <p className="muted">
                  {logContainer.status} · {logContainer.image}
                </p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setLogContainer(null)} aria-label={t('Close', 'Cerrar')}>
                ✕
              </button>
            </header>

            <div className="tabs docker-drawer-tabs">
              <button
                className={`tab${detailTab === 'logs' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setDetailTab('logs')}
              >
                {t('Logs', 'Logs')}
              </button>
              <button
                className={`tab${detailTab === 'details' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setDetailTab('details')}
              >
                {t('Details', 'Detalles')}
              </button>
            </div>

            {detailTab === 'logs' ? (
              <>
                <div className="drawer-toolbar">
                  <label className="field docker-tail-field">
                    <span>{t('Lines', 'Líneas')}</span>
                    <select
                      value={logTail}
                      onChange={(event) => setLogTail(Number(event.target.value))}
                    >
                      {[100, 200, 500, 1000, 2000].map((value) => (
                        <option key={value} value={value}>
                          {t('last {count}', 'últimas {count}', { count: value })}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="drawer-actions">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => void loadLogs(logContainer, logTail)}
                      disabled={logsLoading}
                    >
                      {logsLoading ? t('Loading…', 'Cargando…') : t('Refresh', 'Actualizar')}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => void copyLogs()}
                      disabled={!logs}
                    >
                      {copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}
                    </button>
                  </div>
                </div>

                {logsError ? (
                  <div className="alert alert-tight">{logsError}</div>
                ) : (
                  <pre className="log-view">
                    {logsLoading && !logs
                      ? t('Loading logs…', 'Cargando logs…')
                      : logs || t('No logs.', 'Sin logs.')}
                  </pre>
                )}

                <footer className="drawer-foot">
                  <span className="image-line" title={logContainer.command}>
                    {logContainer.command}
                  </span>
                  <span className="muted mono">
                    {t('last {count} lines', 'últimas {count} líneas', { count: logTail })}
                  </span>
                </footer>
              </>
            ) : (
              <div className="docker-details">
                <section>
                  <h3>{t('Environment', 'Entorno')}</h3>
                  {logContainer.env.length > 0 ? (
                    <div className="http-response-headers">
                      {logContainer.env.map((entry) => {
                        const pair = splitEnv(entry);
                        return <DetailRow key={entry} label={pair.key} value={pair.value} />;
                      })}
                    </div>
                  ) : (
                    <p className="muted">{t('No environment variables.', 'Sin variables de entorno.')}</p>
                  )}
                </section>

                <section>
                  <h3>{t('Labels', 'Etiquetas')}</h3>
                  {Object.keys(logContainer.labels).length > 0 ? (
                    <div className="http-response-headers">
                      {Object.entries(logContainer.labels).map(([key, value]) => (
                        <DetailRow key={key} label={key} value={value} />
                      ))}
                    </div>
                  ) : (
                    <p className="muted">{t('No labels.', 'Sin etiquetas.')}</p>
                  )}
                </section>

                <section>
                  <h3>{t('Ports', 'Puertos')}</h3>
                  {logContainer.ports.length > 0 ? (
                    <div className="http-response-headers">
                      {logContainer.ports.map((port, index) => (
                        <DetailRow key={`${portLabel(port)}-${index}`} label={portLabel(port)} value={port.hostIp ?? ''} />
                      ))}
                    </div>
                  ) : (
                    <p className="muted">{t('No published ports.', 'Sin puertos publicados.')}</p>
                  )}
                </section>

                <section>
                  <h3>{t('Mounts', 'Montajes')}</h3>
                  <MountTable mounts={logContainer.mounts} />
                </section>

                <section>
                  <h3>{t('Networks', 'Redes')}</h3>
                  <p className="mono dim">
                    {logContainer.networks.length > 0 ? logContainer.networks.join(', ') : '—'}
                  </p>
                </section>

                <section>
                  <h3>Compose</h3>
                  <div className="http-response-headers">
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
                    />
                    <DetailRow
                      label={t('config files', 'archivos de configuración')}
                      value={logContainer.composeConfigFiles.join(', ')}
                    />
                  </div>
                </section>

                <section>
                  <h3>{t('Container', 'Contenedor')}</h3>
                  <div className="http-response-headers">
                    <DetailRow label={t('id', 'id')} value={logContainer.id} />
                    <DetailRow label={t('created', 'creado')} value={logContainer.createdAt} />
                    <DetailRow
                      label={t('started', 'iniciado')}
                      value={logContainer.startedAt ?? ''}
                    />
                    <DetailRow
                      label={t('finished', 'finalizado')}
                      value={logContainer.finishedAt ?? ''}
                    />
                  </div>
                </section>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
