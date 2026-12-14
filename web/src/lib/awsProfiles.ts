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

export function lastUsedAwsProfile(
  usage: Record<string, number> = readAwsProfileUsage(),
): string | null {
  let best: string | null = null;
  let latest = -Infinity;
  for (const [name, value] of Object.entries(usage)) {
    if (value > latest) {
      latest = value;
      best = name;
    }
  }
  return best;
}
