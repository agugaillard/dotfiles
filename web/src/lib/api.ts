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
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export const api = {
  health: () => getJson<Health>('/api/health'),
  stats: () => getJson<Stats>('/api/stats'),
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
