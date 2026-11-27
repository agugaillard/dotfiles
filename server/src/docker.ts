import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { getAppSettings } from './db.js';

const execFileAsync = promisify(execFile);

function dockerBin(): string {
  return getAppSettings().dockerBin || 'docker';
}

const CLI_TIMEOUT_MS = 15_000;
const MAX_BUFFER = 64 * 1024 * 1024;
const CONTAINER_ACTIONS = new Set(['start', 'stop', 'restart']);
const COMPOSE_ACTIONS = new Set(['start', 'stop', 'restart', 'up', 'down']);
const BULK_ACTIONS = new Set<DockerBulkAction>([
  'pruneContainers',
  'pruneImages',
  'pruneVolumes',
]);

export type DockerStatus = {
  available: boolean;
  running: boolean;
  version: string | null;
  composeVersion: string | null;
  context: string | null;
  host: string | null;
  rootDir: string | null;
  containers: number;
  runningContainers: number;
  images: number;
  volumes: number;
  error?: string;
};

export type DockerPort = {
  privatePort: number;
  publicPort: number | null;
  type: string;
  hostIp: string | null;
};

export type DockerMount = {
  type: string;
  name: string;
  source: string;
  destination: string;
  readWrite: boolean;
};

export type DockerContainer = {
  id: string;
  name: string;
  image: string;
  command: string;
  state: string;
  status: string;
  health: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  ports: DockerPort[];
  composeProject: string | null;
  composeService: string | null;
  composeWorkingDir: string | null;
  composeConfigFiles: string[];
  labels: Record<string, string>;
  env: string[];
  mounts: DockerMount[];
  networks: string[];
};

export type DockerImage = {
  id: string;
  repository: string;
  tag: string;
  digest: string | null;
  size: string;
  createdAt: string;
  createdSince: string;
  containers: number;
};

export type DockerVolume = {
  name: string;
  driver: string;
  mountpoint: string;
  scope: string;
  labels: Record<string, string>;
  containers: number;
};

export type DockerStats = {
  cpuPercent: number | null;
  memoryUsage: string | null;
  memoryPercent: number | null;
  netIO: string | null;
  blockIO: string | null;
  pids: number | null;
};

export type DockerComposeService = {
  name: string;
  containers: number;
  running: number;
  state: 'running' | 'partial' | 'stopped';
};

export type DockerComposeProject = {
  name: string;
  workingDir: string | null;
  configFiles: string[];
  services: DockerComposeService[];
  containers: number;
  running: number;
  state: 'running' | 'partial' | 'stopped';
};

export type DockerOverview = {
  containers: DockerContainer[];
  projects: DockerComposeProject[];
  images: DockerImage[];
  volumes: DockerVolume[];
  stats: Record<string, DockerStats>;
  totals: {
    containers: number;
    running: number;
    paused: number;
    stopped: number;
    unhealthy: number;
    projects: number;
    images: number;
    volumes: number;
  };
  errors: {
    stats?: string;
    images?: string;
    volumes?: string;
  };
};

export type DockerBulkAction = 'pruneContainers' | 'pruneImages' | 'pruneVolumes';

export type DockerBulkResult = {
  ok: true;
  action: DockerBulkAction;
  count: number;
  output?: string;
};

export type DockerActionResult = {
  ok: true;
  action: string;
  id?: string;
  project?: string;
  service?: string | null;
};

export class DockerError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'DockerError';
    this.status = status;
  }
}

type ExecError = {
  code?: string;
  message?: string;
  stdout?: string;
  stderr?: string;
  killed?: boolean;
};

function friendlyError(err: unknown): DockerError {
  if (err instanceof DockerError) return err;
  const raw = err as ExecError;
  const detail = `${raw?.stderr ?? ''}\n${raw?.stdout ?? ''}`.trim();
  const lastLines = detail.split('\n').filter(Boolean).slice(-4).join('\n');

  if (raw?.code === 'ENOENT') {
    return new DockerError(
      `Docker CLI not found (${dockerBin()}). Install Docker or set the Docker binary in Settings.`,
      503,
    );
  }
  if (raw?.code === 'ETIMEDOUT' || raw?.killed || /timed out/i.test(raw?.message ?? '')) {
    return new DockerError('Docker command timed out.', 504);
  }
  if (/permission denied/i.test(detail)) {
    return new DockerError(
      'Permission denied talking to the Docker daemon. Check your user and the socket permissions.',
      503,
    );
  }
  if (/cannot connect to the docker daemon/i.test(detail)) {
    return new DockerError(
      'Cannot connect to the Docker daemon. Is Docker running and is DOCKER_HOST correct?',
      503,
    );
  }
  if (/no such container/i.test(detail)) {
    return new DockerError('Container not found.', 404);
  }
  if (/no such image/i.test(detail)) {
    return new DockerError('Image not found.', 404);
  }
  if (/image is being used by/i.test(detail)) {
    return new DockerError(
      'Image is still used by a container. Remove the container first or force delete the image.',
      409,
    );
  }
  if (/container is running/i.test(detail)) {
    return new DockerError('Container is running. Stop it first or force delete it.', 409);
  }
  if (/no such volume/i.test(detail)) {
    return new DockerError('Volume not found.', 404);
  }
  if (/volume is in use/i.test(detail)) {
    return new DockerError('Volume is in use by a container. Remove the container first.', 409);
  }
  return new DockerError(lastLines || raw?.message || 'Docker command failed.', 502);
}

async function runDocker(
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {},
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(dockerBin(), args, {
      timeout: options.timeout ?? CLI_TIMEOUT_MS,
      maxBuffer: options.maxBuffer ?? MAX_BUFFER,
      encoding: 'utf8',
      env: process.env,
    });
    return stdout;
  } catch (err) {
    throw friendlyError(err);
  }
}

async function runDockerCombined(
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {},
): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync(dockerBin(), args, {
      timeout: options.timeout ?? CLI_TIMEOUT_MS,
      maxBuffer: options.maxBuffer ?? MAX_BUFFER,
      encoding: 'utf8',
      env: process.env,
    });
    return `${stdout}${stderr}`;
  } catch (err) {
    throw friendlyError(err);
  }
}

function lines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function chunks<T>(items: T[], size = 50): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function splitConfigFiles(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((file) => file.trim())
    .filter(Boolean);
}

type DockerInspect = {
  Id?: string;
  Name?: string;
  Created?: string;
  Config?: {
    Image?: string;
    Cmd?: string[] | null;
    Entrypoint?: string[] | null;
    Env?: string[] | null;
    Labels?: Record<string, string> | null;
  };
  State?: {
    Status?: string;
    Running?: boolean;
    Paused?: boolean;
    Restarting?: boolean;
    Dead?: boolean;
    StartedAt?: string;
    FinishedAt?: string;
    Health?: { Status?: string };
  };
  NetworkSettings?: {
    Ports?: Record<string, { HostIp?: string; HostPort?: string }[] | null>;
    Networks?: Record<string, unknown>;
  };
  Mounts?: {
    Type?: string;
    Name?: string;
    Source?: string;
    Destination?: string;
    RW?: boolean;
  }[];
};

function mapPorts(raw: DockerInspect['NetworkSettings']): DockerPort[] {
  const ports: DockerPort[] = [];
  for (const [key, bindings] of Object.entries(raw?.Ports ?? {})) {
    const [portRaw, type = 'tcp'] = key.split('/');
    const privatePort = Number(portRaw);
    if (!Number.isFinite(privatePort)) continue;
    if (!bindings || bindings.length === 0) {
      ports.push({ privatePort, publicPort: null, type, hostIp: null });
      continue;
    }
    for (const binding of bindings) {
      ports.push({
        privatePort,
        publicPort: binding.HostPort ? Number(binding.HostPort) : null,
        type,
        hostIp: binding.HostIp ?? null,
      });
    }
  }
  return ports.sort((a, b) => a.privatePort - b.privatePort || a.type.localeCompare(b.type));
}

function mapContainer(raw: DockerInspect): DockerContainer {
  const labels = raw.Config?.Labels ?? {};
  const command = raw.Config?.Cmd ?? raw.Config?.Entrypoint ?? [];
  const state = raw.State?.Status ?? 'unknown';
  const health = raw.State?.Health?.Status ?? null;
  return {
    id: raw.Id ?? '',
    name: (raw.Name ?? '').replace(/^\//, ''),
    image: raw.Config?.Image ?? '—',
    command: command.join(' ') || '—',
    state,
    status: health ? `${state} · ${health}` : state,
    health,
    createdAt: raw.Created ?? '',
    startedAt: raw.State?.StartedAt ?? null,
    finishedAt: raw.State?.FinishedAt ?? null,
    ports: mapPorts(raw.NetworkSettings),
    composeProject: labels['com.docker.compose.project'] ?? null,
    composeService: labels['com.docker.compose.service'] ?? null,
    composeWorkingDir: labels['com.docker.compose.project.working_dir'] ?? null,
    composeConfigFiles: splitConfigFiles(labels['com.docker.compose.project.config_files']),
    labels,
    env: raw.Config?.Env ?? [],
    mounts: (raw.Mounts ?? []).map((mount) => ({
      type: mount.Type ?? '—',
      name: mount.Name ?? '',
      source: mount.Source ?? '—',
      destination: mount.Destination ?? '—',
      readWrite: Boolean(mount.RW),
    })),
    networks: Object.keys(raw.NetworkSettings?.Networks ?? {}),
  };
}

export async function getDockerStatus(): Promise<DockerStatus> {
  const base: DockerStatus = {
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
  };

  try {
    const [infoRaw, composeRaw, contextRaw, imagesRaw, volumesRaw] = await Promise.all([
      runDocker(['info', '--format', '{{json .}}'], { timeout: 8_000 }),
      runDocker(['compose', 'version', '--short'], { timeout: 5_000 }).catch(() => ''),
      runDocker(['context', 'show'], { timeout: 5_000 }).catch(() => ''),
      runDocker(['image', 'ls', '--format', '{{.ID}}'], { timeout: 8_000 }).catch(() => ''),
      runDocker(['volume', 'ls', '-q'], { timeout: 8_000 }).catch(() => ''),
    ]);
    const info = JSON.parse(infoRaw) as {
      Name?: string;
      ServerVersion?: string;
      Containers?: number;
      ContainersRunning?: number;
      Images?: number;
      DockerRootDir?: string;
    };
    return {
      ...base,
      available: true,
      running: true,
      version: info.ServerVersion ?? null,
      composeVersion: composeRaw.trim() || null,
      context: contextRaw.trim() || null,
      host: info.Name ?? null,
      rootDir: info.DockerRootDir ?? null,
      containers: Number(info.Containers ?? 0),
      runningContainers: Number(info.ContainersRunning ?? 0),
      images: new Set(lines(imagesRaw)).size,
      volumes: lines(volumesRaw).length,
    };
  } catch (err) {
    return {
      ...base,
      error: err instanceof Error ? err.message : 'Could not query Docker',
    };
  }
}

export async function getDockerContainers(): Promise<DockerContainer[]> {
  const ids = lines(await runDocker(['ps', '-aq'], { timeout: 10_000 }));
  if (ids.length === 0) return [];

  const results = await Promise.all(
    chunks(ids, 100).map((chunk) =>
      runDocker(['inspect', ...chunk], { timeout: 20_000 }).then(
        (raw) => JSON.parse(raw) as DockerInspect[],
      ),
    ),
  );

  return results
    .flat()
    .map(mapContainer)
    .sort((a, b) => {
      const aRunning = a.state === 'running' ? 0 : 1;
      const bRunning = b.state === 'running' ? 0 : 1;
      return aRunning - bRunning || a.name.localeCompare(b.name);
    });
}

type ComposeLsItem = {
  Name?: string;
  Status?: string;
  ConfigFiles?: string;
};

async function composeProjectsFromCli(): Promise<ComposeLsItem[]> {
  try {
    const raw = await runDocker(['compose', 'ls', '--all', '--format', 'json'], {
      timeout: 8_000,
    });
    const parsed = JSON.parse(raw) as ComposeLsItem[] | null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function stateFor(containers: number, running: number): 'running' | 'partial' | 'stopped' {
  if (containers > 0 && running === containers) return 'running';
  if (running > 0) return 'partial';
  return 'stopped';
}

export async function getDockerComposeProjects(
  containersInput?: DockerContainer[],
): Promise<DockerComposeProject[]> {
  const containers = containersInput ?? (await getDockerContainers());
  const projects = new Map<string, DockerComposeProject>();

  for (const container of containers) {
    if (!container.composeProject) continue;
    const project =
      projects.get(container.composeProject) ??
      ({
        name: container.composeProject,
        workingDir: container.composeWorkingDir,
        configFiles: container.composeConfigFiles,
        services: [],
        containers: 0,
        running: 0,
        state: 'stopped',
      } satisfies DockerComposeProject);

    project.workingDir = project.workingDir ?? container.composeWorkingDir;
    if (project.configFiles.length === 0 && container.composeConfigFiles.length > 0) {
      project.configFiles = container.composeConfigFiles;
    }
    project.containers += 1;
    if (container.state === 'running') project.running += 1;

    if (container.composeService) {
      const service = project.services.find((item) => item.name === container.composeService);
      if (service) {
        service.containers += 1;
        if (container.state === 'running') service.running += 1;
        service.state = stateFor(service.containers, service.running);
      } else {
        project.services.push({
          name: container.composeService,
          containers: 1,
          running: container.state === 'running' ? 1 : 0,
          state: container.state === 'running' ? 'running' : 'stopped',
        });
      }
    }

    projects.set(container.composeProject, project);
  }

  for (const item of await composeProjectsFromCli()) {
    if (!item.Name) continue;
    const configFiles = splitConfigFiles(item.ConfigFiles);
    const existing = projects.get(item.Name);
    if (existing) {
      if (existing.configFiles.length === 0) existing.configFiles = configFiles;
      continue;
    }
    projects.set(item.Name, {
      name: item.Name,
      workingDir: configFiles[0] ? path.dirname(configFiles[0]) : null,
      configFiles,
      services: [],
      containers: 0,
      running: 0,
      state: 'stopped',
    });
  }

  return [...projects.values()]
    .map((project) => ({
      ...project,
      services: project.services.sort((a, b) => a.name.localeCompare(b.name)),
      state: stateFor(project.containers, project.running),
    }))
    .sort((a, b) => {
      const aRunning = a.state === 'running' ? 0 : a.state === 'partial' ? 1 : 2;
      const bRunning = b.state === 'running' ? 0 : b.state === 'partial' ? 1 : 2;
      return aRunning - bRunning || a.name.localeCompare(b.name);
    });
}

function numberFromPercent(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value.replace('%', '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}

type RawStats = {
  Container?: string;
  Name?: string;
  CPUPerc?: string;
  MemUsage?: string;
  MemPerc?: string;
  NetIO?: string;
  BlockIO?: string;
  PIDs?: string;
};

async function getDockerStats(
  containers: DockerContainer[],
): Promise<{ stats: Record<string, DockerStats>; error?: string }> {
  try {
    const raw = await runDocker(['stats', '--no-stream', '--format', '{{json .}}'], {
      timeout: 15_000,
    });
    const byName = new Map(containers.map((container) => [container.name, container.id]));
    const stats: Record<string, DockerStats> = {};
    for (const line of lines(raw)) {
      let item: RawStats;
      try {
        item = JSON.parse(line) as RawStats;
      } catch {
        continue;
      }
      const key = (item.Name && byName.get(item.Name)) || item.Container;
      if (!key) continue;
      stats[key] = {
        cpuPercent: numberFromPercent(item.CPUPerc),
        memoryUsage: item.MemUsage ?? null,
        memoryPercent: numberFromPercent(item.MemPerc),
        netIO: item.NetIO ?? null,
        blockIO: item.BlockIO ?? null,
        pids: item.PIDs ? Number(item.PIDs) : null,
      };
    }
    return { stats };
  } catch (err) {
    return { stats: {}, error: err instanceof Error ? err.message : 'Could not read Docker stats' };
  }
}

type RawImage = {
  ID?: string;
  Repository?: string;
  Tag?: string;
  Digest?: string;
  Size?: string;
  CreatedAt?: string;
  CreatedSince?: string;
  Containers?: string;
};

export async function getDockerImages(): Promise<DockerImage[]> {
  const raw = await runDocker(
    ['image', 'ls', '--no-trunc', '--digests', '--format', '{{json .}}'],
    { timeout: 10_000 },
  );
  const images: DockerImage[] = [];
  for (const line of lines(raw)) {
    let item: RawImage;
    try {
      item = JSON.parse(line) as RawImage;
    } catch {
      continue;
    }
    const id = String(item.ID ?? '').trim();
    if (!id) continue;
    images.push({
      id,
      repository: item.Repository ?? '<none>',
      tag: item.Tag ?? '<none>',
      digest: item.Digest && item.Digest !== '<none>' ? item.Digest : null,
      size: item.Size ?? '—',
      createdAt: item.CreatedAt ?? '',
      createdSince: item.CreatedSince ?? '',
      containers: Number(item.Containers ?? 0),
    });
  }
  return images.sort((a, b) => {
    const aDangling = a.repository === '<none>' ? 1 : 0;
    const bDangling = b.repository === '<none>' ? 1 : 0;
    return aDangling - bDangling || a.repository.localeCompare(b.repository) || a.tag.localeCompare(b.tag);
  });
}

type RawVolume = {
  Name?: string;
  Driver?: string;
  Mountpoint?: string;
  Scope?: string;
  Labels?: string;
};

function parseLabels(value: string | undefined): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const pair of (value ?? '').split(',')) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const index = trimmed.indexOf('=');
    if (index === -1) labels[trimmed] = '';
    else labels[trimmed.slice(0, index)] = trimmed.slice(index + 1);
  }
  return labels;
}

export async function getDockerVolumes(
  containersInput?: DockerContainer[],
): Promise<DockerVolume[]> {
  const containers = containersInput ?? (await getDockerContainers());
  const usage = new Map<string, number>();
  for (const container of containers) {
    for (const mount of container.mounts) {
      if (mount.type === 'volume' && mount.name) {
        usage.set(mount.name, (usage.get(mount.name) ?? 0) + 1);
      }
    }
  }

  const raw = await runDocker(['volume', 'ls', '--format', '{{json .}}'], {
    timeout: 10_000,
  });
  const volumes: DockerVolume[] = [];
  for (const line of lines(raw)) {
    let item: RawVolume;
    try {
      item = JSON.parse(line) as RawVolume;
    } catch {
      continue;
    }
    const name = String(item.Name ?? '').trim();
    if (!name) continue;
    volumes.push({
      name,
      driver: item.Driver ?? '—',
      mountpoint: item.Mountpoint ?? '',
      scope: item.Scope ?? '—',
      labels: parseLabels(item.Labels),
      containers: usage.get(name) ?? 0,
    });
  }
  return volumes.sort((a, b) => a.name.localeCompare(b.name));
}

export async function getDockerOverview(): Promise<DockerOverview> {
  const containers = await getDockerContainers();
  const projects = await getDockerComposeProjects(containers);
  const [statsResult, imagesResult, volumesResult] = await Promise.allSettled([
    getDockerStats(containers),
    getDockerImages(),
    getDockerVolumes(containers),
  ]);

  const stats = statsResult.status === 'fulfilled' ? statsResult.value.stats : {};
  const statsError =
    statsResult.status === 'fulfilled' ? statsResult.value.error : statsResult.reason?.message;

  const images = imagesResult.status === 'fulfilled' ? imagesResult.value : [];
  const volumes = volumesResult.status === 'fulfilled' ? volumesResult.value : [];
  return {
    containers,
    projects,
    images,
    volumes,
    stats,
    totals: {
      containers: containers.length,
      running: containers.filter((container) => container.state === 'running').length,
      paused: containers.filter((container) => container.state === 'paused').length,
      stopped: containers.filter((container) => container.state !== 'running').length,
      unhealthy: containers.filter(
        (container) => container.state === 'running' && container.health === 'unhealthy',
      ).length,
      projects: projects.length,
      images: images.length,
      volumes: volumes.length,
    },
    errors: {
      ...(statsError ? { stats: String(statsError) } : {}),
      ...(imagesResult.status === 'rejected'
        ? { images: imagesResult.reason instanceof Error ? imagesResult.reason.message : String(imagesResult.reason) }
        : {}),
      ...(volumesResult.status === 'rejected'
        ? { volumes: volumesResult.reason instanceof Error ? volumesResult.reason.message : String(volumesResult.reason) }
        : {}),
    },
  };
}

function containerId(raw: string): string {
  const id = String(raw ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id)) {
    throw new DockerError('Invalid container ID.', 400);
  }
  return id;
}

function imageId(raw: string): string {
  const id = String(raw ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9:/@_.-]*$/.test(id)) {
    throw new DockerError('Invalid image ID or reference.', 400);
  }
  return id;
}

function truthy(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 1;
}

export async function getDockerLogs(
  rawId: string,
  rawTail: unknown,
): Promise<{ id: string; tail: number; logs: string }> {
  const id = containerId(rawId);
  const parsedTail = Number(rawTail ?? 200);
  const tail = Number.isFinite(parsedTail)
    ? Math.min(Math.max(Math.trunc(parsedTail), 1), 2_000)
    : 200;
  const logs = await runDockerCombined(['logs', '--tail', String(tail), id], {
    timeout: 20_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { id, tail, logs };
}

export async function dockerContainerAction(
  rawId: string,
  rawAction: unknown,
): Promise<DockerActionResult> {
  const id = containerId(rawId);
  const action = String(rawAction ?? '');
  if (!CONTAINER_ACTIONS.has(action)) {
    throw new DockerError('Invalid container action.', 400);
  }
  await runDocker([action, id], {
    timeout: action === 'start' ? 30_000 : 60_000,
  });
  return { ok: true, id, action };
}

export async function removeDockerContainer(
  rawId: string,
  rawForce: unknown,
): Promise<DockerActionResult> {
  const id = containerId(rawId);
  const force = truthy(rawForce);
  await runDocker(['rm', ...(force ? ['-f'] : []), id], { timeout: 60_000 });
  return { ok: true, id, action: 'remove' };
}

export async function removeDockerImage(
  rawId: string,
  rawForce: unknown,
): Promise<DockerActionResult> {
  const id = imageId(rawId);
  const force = truthy(rawForce);
  await runDocker(['image', 'rm', ...(force ? ['-f'] : []), id], { timeout: 60_000 });
  return { ok: true, id, action: 'remove' };
}

export async function removeDockerVolume(
  rawName: string,
  rawForce: unknown,
): Promise<DockerActionResult> {
  const name = String(rawName ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) {
    throw new DockerError('Invalid volume name.', 400);
  }
  const force = truthy(rawForce);
  await runDocker(['volume', 'rm', ...(force ? ['-f'] : []), name], { timeout: 60_000 });
  return { ok: true, id: name, action: 'remove' };
}

export async function dockerBulkAction(rawAction: unknown): Promise<DockerBulkResult> {
  const action = String(rawAction ?? '') as DockerBulkAction;
  if (!BULK_ACTIONS.has(action)) {
    throw new DockerError('Invalid bulk action.', 400);
  }

  if (action === 'pruneContainers') {
    const all = lines(await runDocker(['ps', '-aq'], { timeout: 10_000 }));
    const running = new Set(lines(await runDocker(['ps', '-q'], { timeout: 10_000 })));
    const count = all.filter((id) => !running.has(id)).length;
    const output = await runDocker(['container', 'prune', '-f'], { timeout: 120_000 });
    return { ok: true, action, count, output };
  }

  if (action === 'pruneImages') {
    const images = await getDockerImages();
    const count = images.filter((image) => image.containers === 0).length;
    const output = await runDocker(['image', 'prune', '-a', '-f'], { timeout: 120_000 });
    return { ok: true, action, count, output };
  }

  const volumes = await getDockerVolumes();
  const count = volumes.filter((volume) => volume.containers === 0).length;
  const output = await runDocker(['volume', 'prune', '-f'], { timeout: 120_000 });
  return { ok: true, action, count, output };
}

export async function dockerComposeAction(
  projectName: string,
  raw: Record<string, unknown>,
): Promise<DockerActionResult> {
  const action = String(raw.action ?? '');
  if (!COMPOSE_ACTIONS.has(action)) {
    throw new DockerError('Invalid Compose action.', 400);
  }
  if (action === 'down' && raw.service) {
    throw new DockerError('Compose down does not accept a service.', 400);
  }

  const projects = await getDockerComposeProjects();
  const project = projects.find((item) => item.name === projectName);
  if (!project) throw new DockerError('Compose project not found.', 404);

  const service = raw.service ? String(raw.service) : null;
  if (service && !project.services.some((item) => item.name === service)) {
    throw new DockerError('Service not found in this Compose project.', 404);
  }

  const args = ['compose', '--project-name', project.name];
  if (project.configFiles.length > 0) {
    for (const file of project.configFiles) args.push('-f', file);
  } else if (project.workingDir) {
    args.push('--project-directory', project.workingDir);
  }
  if (action === 'up') args.push('up', '-d');
  else args.push(action);
  if (service) args.push(service);

  await runDocker(args, {
    timeout: action === 'up' || action === 'down' ? 120_000 : 60_000,
  });
  return { ok: true, project: project.name, service, action };
}
