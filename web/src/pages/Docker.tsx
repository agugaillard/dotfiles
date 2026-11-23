import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, PageHeader } from '../components';
import { useTheme } from '../theme';
import { useUI } from '../ui';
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

function pastTense(action: ContainerAction | ComposeAction): string {
  if (action === 'start') return 'started';
  if (action === 'stop') return 'stopped';
  if (action === 'restart') return 'restarted';
  if (action === 'up') return 'started';
  return 'stopped and removed';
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
  return (
    <>
      <Card title="Docker is not reachable">
        <p className="muted-block">
          The backend uses the Docker CLI. Make sure Docker is running and your user can access
          the daemon socket. If the binary is not on <code>PATH</code>, set <code>DOCKER_BIN</code>.
        </p>
        <pre className="snippet">{`# .env
DOCKER_BIN=docker
# or
DOCKER_BIN=/usr/bin/docker`}</pre>
        <p className="muted-block">
          Then restart the backend and reload this page. Docker Compose is optional; containers
          still work without it.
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
  if (mounts.length === 0) return <p className="muted">No mounts.</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Source</th>
            <th>Destination</th>
            <th>Mode</th>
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
      setStatus(emptyStatus(err instanceof Error ? err.message : 'Could not query Docker'));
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
      setError(err instanceof Error ? err.message : 'Could not read Docker');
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
      setLogsError(err instanceof Error ? err.message : 'Could not read logs');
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
      setNotice('Logs copied');
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Could not copy logs');
    }
  };

  const act = async (container: DockerContainer, action: ContainerAction) => {
    if (action === 'stop') {
      const ok = await ui.confirm({
        title: `Stop ${container.name}?`,
        message: 'The container will stop and its process will be killed.',
        confirmLabel: 'Stop',
        danger: true,
      });
      if (!ok) return;
    }
    const key = `${container.id}:${action}`;
    setActing(key);
    try {
      await api.docker.action(container.id, action);
      setNotice(`${container.name}: ${pastTense(action)}`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Docker action failed');
    } finally {
      setActing(null);
    }
  };

  const removeContainer = async (container: DockerContainer) => {
    const force = container.state === 'running';
    const ok = await ui.confirm({
      title: `Delete ${container.name}?`,
      message: force
        ? 'It is running and will be force-removed.'
        : 'This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setActing(`delete:${container.id}`);
    try {
      await api.docker.removeContainer(container.id, force);
      setNotice(`${container.name}: deleted`);
      if (logContainer?.id === container.id) setLogContainer(null);
      if (shellContainer?.id === container.id) setShellContainer(null);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the container');
    } finally {
      setActing(null);
    }
  };

  const removeImage = async (image: DockerImage) => {
    const force = image.containers > 0;
    const label = imageReference(image);
    const reference = imageReference(image);
    const ok = await ui.confirm({
      title: `Delete ${label}?`,
      message: force
        ? `It is used by ${image.containers} container(s) and will be force-removed.`
        : 'This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setActing(`image:${image.id}:${image.tag}`);
    try {
      await api.docker.removeImage(reference, force);
      setNotice(`${label}: deleted`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the image');
    } finally {
      setActing(null);
    }
  };

  const removeVolume = async (volume: DockerVolume) => {
    const force = volume.containers > 0;
    const ok = await ui.confirm({
      title: `Delete volume ${volume.name}?`,
      message: force
        ? `It is used by ${volume.containers} container(s) and will be force-removed.`
        : 'This cannot be undone. The volume data will be deleted.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setActing(`volume:${volume.name}`);
    try {
      await api.docker.removeVolume(volume.name, force);
      setNotice(`${volume.name}: deleted`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the volume');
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
      const ok = await ui.confirm({
        title: `${action === 'down' ? 'Bring down' : 'Stop'} ${project.name}${
          service ? ` / ${service}` : ''
        }?`,
        message:
          action === 'down'
            ? 'Compose will stop and remove the project containers.'
            : 'The selected containers will stop.',
        confirmLabel: action === 'down' ? 'Bring down' : 'Stop',
        danger: true,
      });
      if (!ok) return;
    }
    const key = `compose:${project.name}:${action}:${service ?? ''}`;
    setActing(key);
    try {
      await api.docker.composeAction(project.name, action, service);
      setNotice(
        `${project.name}${service ? ` / ${service}` : ''}: ${pastTense(action)}`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Compose action failed');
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
        ? `Remove ${stopped} stopped container(s)?`
        : action === 'pruneImages'
          ? `Remove ${unused} unused image(s)?`
          : `Remove ${unusedVolumes} unused volume(s)?`;
    const ok = await ui.confirm({
      title:
        action === 'pruneContainers'
          ? 'Remove stopped containers?'
          : action === 'pruneImages'
            ? 'Prune unused images?'
            : 'Prune unused volumes?',
      message,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    setActing(`bulk:${action}`);
    try {
      const result = await api.docker.bulk(action);
      setNotice(
        result.count > 0 ? `${result.count} item(s) removed` : 'Cleanup completed',
      );
      if (action === 'pruneContainers') setLogContainer(null);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk Docker action failed');
    } finally {
      setActing(null);
    }
  };

  const deleteSelectedContainers = async () => {
    const targets = selectedContainerTargets;
    if (targets.length === 0) return;
    const force = targets.some((container) => container.state === 'running');
    const ok = await ui.confirm({
      title: `Delete ${targets.length} container(s)?`,
      message: force
        ? 'Running ones will be force-removed. This cannot be undone.'
        : 'This cannot be undone.',
      confirmLabel: 'Delete',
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
        setError(
          `${failed.length} of ${targets.length} container(s) could not be deleted. ${
            first.reason instanceof Error ? first.reason.message : String(first.reason)
          }`,
        );
      } else {
        setNotice(`${targets.length} container(s) deleted`);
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
      title: `Delete ${targets.length} volume(s)?`,
      message: force
        ? 'Volumes in use will be force-removed. This cannot be undone.'
        : 'This cannot be undone. The volume data will be deleted.',
      confirmLabel: 'Delete',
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
        setError(
          `${failed.length} of ${targets.length} volume(s) could not be deleted. ${
            first.reason instanceof Error ? first.reason.message : String(first.reason)
          }`,
        );
      } else {
        setNotice(`${targets.length} volume(s) deleted`);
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
      title: `Delete ${targets.length} image tag(s)?`,
      message: force
        ? 'Images in use will be force-removed. This cannot be undone.'
        : 'This cannot be undone.',
      confirmLabel: 'Delete',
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
        setError(
          `${failed.length} of ${targets.length} image(s) could not be deleted. ${
            first.reason instanceof Error ? first.reason.message : String(first.reason)
          }`,
        );
      } else {
        setNotice(`${targets.length} image tag(s) deleted`);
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
          subtitle="Containers, Compose projects, logs, and stats."
          actions={<span className="pill pill-bad">not available</span>}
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

  return (
    <>
      <PageHeader
        icon="docker"
        title="Docker"
        subtitle={
          status?.available
            ? `Docker ${status.version ?? ''}${status.composeVersion ? ` · Compose ${status.composeVersion}` : ''}${status.context ? ` · ${status.context}` : ''}`
            : 'Connecting to Docker…'
        }
        actions={
          <>
            {notice && <span className="pill pill-ok">{notice}</span>}
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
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
              Refresh
            </button>
            <span className={`pill ${status?.available ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'connecting' : status?.available ? 'connected' : 'disconnected'}
            </span>
          </>
        }
      />

      {error && <div className="alert">{error}</div>}
      {overview?.errors.stats && (
        <div className="alert alert-tight">Stats: {overview.errors.stats}</div>
      )}
      {unhealthy > 0 && (
        <div className="alert alert-tight">{unhealthy} container(s) reporting unhealthy.</div>
      )}

      <div className="grid grid-4">
        <Card title="Containers" hint={status?.host}>
          <span className="big-number">{running}</span>
          <span className="muted">
            running of {containerCount}
            {totals ? ` · ${totals.stopped} stopped` : ''}
          </span>
        </Card>
        <Card title="Compose" hint={status?.composeVersion ? 'available' : 'not installed'}>
          <span className="big-number">{projectCount}</span>
          <span className="muted">
            {projects.reduce((sum, project) => sum + project.services.length, 0)} services
          </span>
        </Card>
        <Card title="Images">
          <span className="big-number">{totals?.images ?? status?.images ?? 0}</span>
          <span className="muted">local images</span>
        </Card>
        <Card title="Volumes">
          <span className="big-number">{totals?.volumes ?? status?.volumes ?? 0}</span>
          <span className="muted">local volumes</span>
        </Card>
      </div>

      <div className="tabs">
        <button
          className={`tab${tab === 'containers' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('containers')}
        >
          Containers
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
          Images
          <span className="tab-count">{filteredImages.length}</span>
        </button>
        <button
          className={`tab${tab === 'volumes' ? ' is-active' : ''}`}
          type="button"
          onClick={() => setTab('volumes')}
        >
          Volumes
          <span className="tab-count">{filteredVolumes.length}</span>
        </button>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder="container, image, compose service, port…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>

          {tab === 'containers' && (
            <>
              <label className="field">
                <span>State</span>
                <select
                  value={stateFilter}
                  onChange={(event) => setStateFilter(event.target.value as StateFilter)}
                >
                  <option value="all">all</option>
                  <option value="running">running</option>
                  <option value="stopped">stopped</option>
                </select>
              </label>

              {projects.length > 0 && (
                <label className="field">
                  <span>Compose project</span>
                  <select
                    value={projectFilter}
                    onChange={(event) => setProjectFilter(event.target.value)}
                  >
                    <option value="">all</option>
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
                Remove stopped
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedContainers()}
                disabled={Boolean(acting) || loading || selectedContainerTargets.length === 0}
              >
                Delete selected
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
                Prune unused
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedImages()}
                disabled={Boolean(acting) || loading || selectedImageTargets.length === 0}
              >
                Delete selected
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
                Prune unused
              </button>
              <button
                className="btn btn-sm btn-danger"
                type="button"
                onClick={() => void deleteSelectedVolumes()}
                disabled={Boolean(acting) || loading || selectedVolumeTargets.length === 0}
              >
                Delete selected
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
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </div>

      {tab === 'containers' && (
        <div className="table-wrap">
          {statusLoading || (loading && !overview) ? (
            <p className="table-empty">Loading containers…</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th className="docker-select-cell">
                    <SelectAllCheckbox
                      checked={allContainersSelected}
                      indeterminate={!allContainersSelected && someContainersSelected}
                      onChange={toggleAllContainers}
                      label="Select all containers"
                      disabled={visibleContainerIds.length === 0}
                    />
                  </th>
                  <th>Container</th>
                  <th>Image</th>
                  <th>State</th>
                  <th>Ports</th>
                  <th className="num">CPU</th>
                  <th className="num">Memory</th>
                  <th className="num">Age</th>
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
                          aria-label={`Select ${container.name}`}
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
                                  ? 'Terminal is disabled on the backend'
                                  : 'Open bash inside the container'
                              }
                              disabled={Boolean(acting) || terminalEnabled === false}
                              onClick={() => openShell(container)}
                            >
                              Shell
                            </button>
                          )}
                          <button className="link-btn" type="button" onClick={() => openContainer(container)}>
                            Logs
                          </button>
                          {container.state === 'running' ? (
                            <>
                              <button
                                className="link-btn"
                                type="button"
                                disabled={Boolean(acting)}
                                onClick={() => void act(container, 'restart')}
                              >
                                Restart
                              </button>
                              <button
                                className="link-btn"
                                type="button"
                                disabled={Boolean(acting)}
                                onClick={() => void act(container, 'stop')}
                              >
                                Stop
                              </button>
                            </>
                          ) : (
                            <button
                              className="link-btn"
                              type="button"
                              disabled={Boolean(acting)}
                              onClick={() => void act(container, 'start')}
                            >
                              Start
                            </button>
                          )}
                          <button
                            className="link-btn link-btn-danger"
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() => void removeContainer(container)}
                          >
                            Delete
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
            <p className="table-empty">No containers match the current filters.</p>
          )}
        </div>
      )}

      {tab === 'images' && (
        <div className="table-wrap">
          {overview?.errors.images && (
            <div className="alert alert-tight">Images: {overview.errors.images}</div>
          )}
          <table className="table">
            <thead>
              <tr>
                <th className="docker-select-cell">
                  <SelectAllCheckbox
                    checked={allImagesSelected}
                    indeterminate={!allImagesSelected && someImagesSelected}
                    onChange={toggleAllImages}
                    label="Select all images"
                    disabled={visibleImageKeys.length === 0}
                  />
                </th>
                <th>Repository</th>
                <th>Tag</th>
                <th>ID</th>
                <th>Size</th>
                <th className="num">Containers</th>
                <th>Created</th>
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
                      aria-label={`Select ${imageReference(image)}`}
                    />
                  </td>
                  <td className="mono strong">
                    {image.repository === '<none>' ? '(dangling)' : image.repository}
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
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredImages.length === 0 && !loading && (
            <p className="table-empty">No images match the current filters.</p>
          )}
        </div>
      )}

      {tab === 'volumes' && (
        <div className="table-wrap">
          {overview?.errors.volumes && (
            <div className="alert alert-tight">Volumes: {overview.errors.volumes}</div>
          )}
          <table className="table">
            <thead>
              <tr>
                <th className="docker-select-cell">
                  <SelectAllCheckbox
                    checked={allVolumesSelected}
                    indeterminate={!allVolumesSelected && someVolumesSelected}
                    onChange={toggleAllVolumes}
                    label="Select all volumes"
                    disabled={visibleVolumeNames.length === 0}
                  />
                </th>
                <th>Name</th>
                <th>Driver</th>
                <th>Mountpoint</th>
                <th className="num">Containers</th>
                <th>Labels</th>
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
                      aria-label={`Select ${volume.name}`}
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
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredVolumes.length === 0 && !loading && (
            <p className="table-empty">No volumes match the current filters.</p>
          )}
        </div>
      )}

      {tab === 'compose' && (
        <div className="docker-projects">
          {filteredProjects.length === 0 && !loading && (
            <p className="table-empty">No Compose projects found.</p>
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
                  {project.workingDir ?? project.configFiles[0] ?? 'working directory unavailable'}
                </span>
                <span className="muted">
                  {project.running}/{project.containers} containers
                </span>
              </div>

              <div className="docker-project-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion}
                  onClick={() => void actProject(project, 'up')}
                >
                  Up
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion || project.running === 0}
                  onClick={() => void actProject(project, 'restart')}
                >
                  Restart
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion || project.running === 0}
                  onClick={() => void actProject(project, 'stop')}
                >
                  Stop
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  type="button"
                  disabled={Boolean(acting) || !status?.composeVersion}
                  onClick={() => void actProject(project, 'down')}
                >
                  Down
                </button>
              </div>

              {project.services.length > 0 ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th className="num">Containers</th>
                        <th>State</th>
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
                                  Start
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
                                    Restart
                                  </button>
                                  <button
                                    className="link-btn"
                                    type="button"
                                    disabled={Boolean(acting) || !status?.composeVersion}
                                    onClick={() => void actProject(project, 'stop', service.name)}
                                  >
                                    Stop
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
                <p className="table-empty">No containers. Use Up to start the project.</p>
              )}
            </Card>
          ))}
        </div>
      )}

      <p className="terminal-hint">
        Read-write through the Docker CLI. Containers and images can be deleted with
        confirmation. Compose actions use the project files detected from container labels and{' '}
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
                aria-label="Close"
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
              <button className="icon-btn" type="button" onClick={() => setLogContainer(null)} aria-label="Close">
                ✕
              </button>
            </header>

            <div className="tabs docker-drawer-tabs">
              <button
                className={`tab${detailTab === 'logs' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setDetailTab('logs')}
              >
                Logs
              </button>
              <button
                className={`tab${detailTab === 'details' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setDetailTab('details')}
              >
                Details
              </button>
            </div>

            {detailTab === 'logs' ? (
              <>
                <div className="drawer-toolbar">
                  <label className="field docker-tail-field">
                    <span>Lines</span>
                    <select
                      value={logTail}
                      onChange={(event) => setLogTail(Number(event.target.value))}
                    >
                      {[100, 200, 500, 1000, 2000].map((value) => (
                        <option key={value} value={value}>
                          last {value}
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
                      {logsLoading ? 'Loading…' : 'Refresh'}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => void copyLogs()}
                      disabled={!logs}
                    >
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                {logsError ? (
                  <div className="alert alert-tight">{logsError}</div>
                ) : (
                  <pre className="log-view">
                    {logsLoading && !logs ? 'Loading logs…' : logs || 'No logs.'}
                  </pre>
                )}

                <footer className="drawer-foot">
                  <span className="image-line" title={logContainer.command}>
                    {logContainer.command}
                  </span>
                  <span className="muted mono">last {logTail} lines</span>
                </footer>
              </>
            ) : (
              <div className="docker-details">
                <section>
                  <h3>Environment</h3>
                  {logContainer.env.length > 0 ? (
                    <div className="http-response-headers">
                      {logContainer.env.map((entry) => {
                        const pair = splitEnv(entry);
                        return <DetailRow key={entry} label={pair.key} value={pair.value} />;
                      })}
                    </div>
                  ) : (
                    <p className="muted">No environment variables.</p>
                  )}
                </section>

                <section>
                  <h3>Labels</h3>
                  {Object.keys(logContainer.labels).length > 0 ? (
                    <div className="http-response-headers">
                      {Object.entries(logContainer.labels).map(([key, value]) => (
                        <DetailRow key={key} label={key} value={value} />
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No labels.</p>
                  )}
                </section>

                <section>
                  <h3>Ports</h3>
                  {logContainer.ports.length > 0 ? (
                    <div className="http-response-headers">
                      {logContainer.ports.map((port, index) => (
                        <DetailRow key={`${portLabel(port)}-${index}`} label={portLabel(port)} value={port.hostIp ?? ''} />
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No published ports.</p>
                  )}
                </section>

                <section>
                  <h3>Mounts</h3>
                  <MountTable mounts={logContainer.mounts} />
                </section>

                <section>
                  <h3>Networks</h3>
                  <p className="mono dim">
                    {logContainer.networks.length > 0 ? logContainer.networks.join(', ') : '—'}
                  </p>
                </section>

                <section>
                  <h3>Compose</h3>
                  <div className="http-response-headers">
                    <DetailRow label="project" value={logContainer.composeProject ?? ''} />
                    <DetailRow label="service" value={logContainer.composeService ?? ''} />
                    <DetailRow label="working dir" value={logContainer.composeWorkingDir ?? ''} />
                    <DetailRow label="config files" value={logContainer.composeConfigFiles.join(', ')} />
                  </div>
                </section>

                <section>
                  <h3>Container</h3>
                  <div className="http-response-headers">
                    <DetailRow label="id" value={logContainer.id} />
                    <DetailRow label="created" value={logContainer.createdAt} />
                    <DetailRow label="started" value={logContainer.startedAt ?? ''} />
                    <DetailRow label="finished" value={logContainer.finishedAt ?? ''} />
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
