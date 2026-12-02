import { activeProfileId } from './profile';

export type QueryCacheEntry<T> = {
  data: T;
  updatedAt: number;
};

const PREFIX = 'xj-query-cache:';
const memory = new Map<string, QueryCacheEntry<unknown>>();

function storageKey(key: string): string {
  return `${PREFIX}${activeProfileId}:${key}`;
}

export function readQueryCache<T>(key: string): QueryCacheEntry<T> | null {
  const cached = memory.get(key);
  if (cached) return cached as QueryCacheEntry<T>;

  try {
    const raw = sessionStorage.getItem(storageKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      data?: unknown;
      updatedAt?: unknown;
    };
    if (typeof parsed.updatedAt !== 'number' || parsed.data === undefined) {
      return null;
    }
    const entry = {
      data: parsed.data as T,
      updatedAt: parsed.updatedAt,
    };
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

export function writeQueryCache<T>(key: string, data: T): QueryCacheEntry<T> {
  const entry = { data, updatedAt: Date.now() };
  memory.set(key, entry);
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(entry));
  } catch {
    // Quota exceeded or no sessionStorage: memory still works.
  }
  return entry;
}

export function queryCacheAge(key: string): number | null {
  const entry = readQueryCache(key);
  return entry ? Date.now() - entry.updatedAt : null;
}
