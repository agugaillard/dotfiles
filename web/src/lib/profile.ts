export const activeProfileId = Number(document.documentElement.dataset.profileId ?? 1);

export function profileStorageKey(key: string): string {
  return activeProfileId === 1 ? key : `${key}:${activeProfileId}`;
}

export function activateProfile(id: number): void {
  localStorage.setItem('xj-active-profile', String(id));
  window.location.reload();
}
