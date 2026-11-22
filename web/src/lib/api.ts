export type Health = {
  ok: boolean;
  name: string;
  uptimeSeconds: number;
  node: string;
};

export type Stats = {
  host: string;
  platform: string;
  cpus: number;
  load1: number;
  loadPercent: number;
  memory: { total: number; free: number; usedPercent: number };
  disk: { total: number; free: number; usedPercent: number } | null;
  uptimeSeconds: number;
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      // respuesta sin JSON
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export type KubeContext = { name: string; cluster: string; namespace?: string };

export type KubeStatus = {
  configured: boolean;
  reachable: boolean;
  context: string | null;
  cluster: string | null;
  server: string | null;
  version: string | null;
  contexts: KubeContext[];
  error?: string;
};

export type PodContainer = {
  name: string;
  image: string;
  ready: boolean;
  restarts: number;
  state: string;
};

export type Pod = {
  name: string;
  namespace: string;
  phase: string;
  status: string;
  ready: string;
  restarts: number;
  node: string | null;
  ageSeconds: number;
  containers: PodContainer[];
};

export type Deployment = {
  name: string;
  namespace: string;
  ready: string;
  readyCount: number;
  replicas: number;
  updated: number;
  available: number;
  ageSeconds: number;
  images: string[];
};

export type KubeEvent = {
  name: string;
  namespace: string;
  type: string;
  reason: string;
  message: string;
  object: string;
  ageSeconds: number;
};

export const api = {
  health: () => getJson<Health>('/api/health'),
  stats: () => getJson<Stats>('/api/stats'),
  k8s: {
    status: (context?: string) =>
      getJson<KubeStatus>(`/api/k8s/status${query({ context })}`),
    pods: (context?: string, namespace?: string) =>
      getJson<Pod[]>(`/api/k8s/pods${query({ context, namespace })}`),
    namespaces: (context?: string) =>
      getJson<string[]>(`/api/k8s/namespaces${query({ context })}`),
    deployments: (context?: string, namespace?: string) =>
      getJson<Deployment[]>(`/api/k8s/deployments${query({ context, namespace })}`),
    events: (context?: string, namespace?: string) =>
      getJson<KubeEvent[]>(`/api/k8s/events${query({ context, namespace })}`),
    logs: (context: string | undefined, namespace: string, pod: string, container?: string, tailLines = 200) =>
      getJson<{ logs: string }>(
        `/api/k8s/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(pod)}/logs${query({
          context,
          container,
          tailLines,
        })}`,
      ),
  },
};

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

export function formatAge(seconds: number): string {
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)}d`;
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m`;
  return `${seconds}s`;
}
