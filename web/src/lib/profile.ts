export const activeProfileId = Number(document.documentElement.dataset.profileId ?? 1);
export const ADMIN_PROFILE_ID = 0;
export const ADMIN_WRITE_PROFILE_KEY = 'xj-admin-write-profile';

export function isAdminProfile(id: number = activeProfileId): boolean {
  return id === ADMIN_PROFILE_ID;
}

export function readAdminWriteProfileId(): number {
  try {
    const raw = localStorage.getItem(ADMIN_WRITE_PROFILE_KEY);
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? id : 1;
  } catch {
    return 1;
  }
}

export function setAdminWriteProfileId(id: number): void {
  try {
    if (Number.isSafeInteger(id) && id > 0) {
      localStorage.setItem(ADMIN_WRITE_PROFILE_KEY, String(id));
    }
  } catch {
    // ignore storage failures
  }
}


const LAST_ORCA_SESSION_KEY = 'xj-orca-last-session';

export function profileStorageKey(key: string): string {
  return activeProfileId === 1 ? key : `${key}:${activeProfileId}`;
}

function readLastOrcaSessions(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LAST_ORCA_SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) =>
          key && typeof value === 'string' && value.trim(),
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberOrcaSession(
  profileId: number,
  sessionId: string,
): void {
  const sessions = readLastOrcaSessions();
  if (sessions[String(profileId)] === sessionId) return;
  sessions[String(profileId)] = sessionId;
  try {
    localStorage.setItem(LAST_ORCA_SESSION_KEY, JSON.stringify(sessions));
  } catch {
    // ignore storage failures
  }
}

export function lastOrcaSession(profileId: number): string | null {
  return readLastOrcaSessions()[String(profileId)] ?? null;
}

const LAST_ORCA_VIEW_KEY = 'xj-orca-last-view';

export type OrcaViewMemory =
  | { kind: 'session'; agentId: string }
  | { kind: 'workspace'; projectId: string; workspaceId: string };

function isOrcaViewMemory(value: unknown): value is OrcaViewMemory {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.kind === 'session') {
    return typeof record.agentId === 'string' && record.agentId.trim().length > 0;
  }
  if (record.kind === 'workspace') {
    return (
      typeof record.projectId === 'string' &&
      record.projectId.trim().length > 0 &&
      typeof record.workspaceId === 'string' &&
      record.workspaceId.trim().length > 0
    );
  }
  return false;
}

function readLastOrcaViews(): Record<string, OrcaViewMemory> {
  try {
    const raw = localStorage.getItem(LAST_ORCA_VIEW_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, value]) => Boolean(key) && isOrcaViewMemory(value),
      ),
    ) as Record<string, OrcaViewMemory>;
  } catch {
    return {};
  }
}

export function rememberOrcaView(
  profileId: number,
  view: OrcaViewMemory,
): void {
  const views = readLastOrcaViews();
  const key = String(profileId);
  const current = views[key];
  if (current?.kind === view.kind) {
    if (
      view.kind === 'session' &&
      current.kind === 'session' &&
      current.agentId === view.agentId
    ) {
      return;
    }
    if (
      view.kind === 'workspace' &&
      current.kind === 'workspace' &&
      current.projectId === view.projectId &&
      current.workspaceId === view.workspaceId
    ) {
      return;
    }
  }
  views[key] = view;
  try {
    localStorage.setItem(LAST_ORCA_VIEW_KEY, JSON.stringify(views));
  } catch {
    // ignore storage failures
  }
}

export function lastOrcaView(profileId: number): OrcaViewMemory | null {
  return readLastOrcaViews()[String(profileId)] ?? null;
}

export function clearOrcaView(profileId: number): void {
  const views = readLastOrcaViews();
  if (!(String(profileId) in views)) return;
  delete views[String(profileId)];
  try {
    localStorage.setItem(LAST_ORCA_VIEW_KEY, JSON.stringify(views));
  } catch {
    // ignore storage failures
  }
}

export function activateProfile(id: number): void {
  localStorage.setItem('xj-active-profile', String(id));
  try {
    const url = new URL(window.location.href);
    if (url.pathname.replace(/\/+$/, '') !== '/orca') {
      window.location.reload();
      return;
    }
    const currentSession = url.searchParams.get('id');
    if (currentSession) {
      rememberOrcaSession(activeProfileId, currentSession);
    }
    const targetSession = lastOrcaSession(id);
    window.location.replace(
      targetSession
        ? `/orca?id=${encodeURIComponent(targetSession)}`
        : '/orca',
    );
  } catch {
    // Fall back to a normal reload if the URL cannot be parsed.
    window.location.reload();
  }
}
