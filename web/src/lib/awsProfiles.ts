import { profileStorageKey } from './profile';

const USAGE_KEY = 'xj-aws-profile-last-used';
const USAGE_EVENT = 'xj-aws-profile-used';

export function readAwsProfileUsage(): Record<string, number> {
  try {
    const raw = localStorage.getItem(profileStorageKey(USAGE_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(
        ([name, value]) =>
          name && typeof value === 'number' && Number.isFinite(value)
            ? [[name, value]]
            : [],
      ),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

export function recordAwsProfileUse(name: string): void {
  const profile = name.trim();
  if (!profile) return;
  const usage = readAwsProfileUsage();
  usage[profile] = Date.now();
  try {
    localStorage.setItem(profileStorageKey(USAGE_KEY), JSON.stringify(usage));
  } catch {
    // ignore storage failures
  }
  try {
    window.dispatchEvent(new Event(USAGE_EVENT));
  } catch {
    // ignore event failures
  }
}

export function subscribeAwsProfileUsage(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key && event.key !== profileStorageKey(USAGE_KEY)) return;
    listener();
  };
  window.addEventListener(USAGE_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(USAGE_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function sortAwsProfileNames(
  profiles: string[],
  usage: Record<string, number> = readAwsProfileUsage(),
): string[] {
  return profiles
    .map((name, index) => ({ name, index, lastUsed: usage[name] ?? 0 }))
    .sort((left, right) => right.lastUsed - left.lastUsed || left.index - right.index)
    .map((item) => item.name);
}

export function sortAwsProfileItems<T>(
  items: T[],
  getName: (item: T) => string,
  usage: Record<string, number> = readAwsProfileUsage(),
): T[] {
  const byName = new Map(items.map((item) => [getName(item), item] as const));
  return sortAwsProfileNames(
    items.map((item) => getName(item)),
    usage,
  ).flatMap((name) => {
    const item = byName.get(name);
    return item === undefined ? [] : [item];
  });
}
