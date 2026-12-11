export const activeProfileId = Number(document.documentElement.dataset.profileId ?? 1);

export function profileStorageKey(key: string): string {
  return activeProfileId === 1 ? key : `${key}:${activeProfileId}`;
}

export function activateProfile(id: number): void {
  localStorage.setItem('xj-active-profile', String(id));
  try {
    const url = new URL(window.location.href);
    if (
      url.pathname.replace(/\/+$/, '') === '/orca' &&
      url.searchParams.has('id')
    ) {
      url.searchParams.delete('id');
      window.location.replace(
        `${url.pathname}${url.search}${url.hash}`,
      );
      return;
    }
  } catch {
    // Fall back to a normal reload if the URL cannot be parsed.
  }
  window.location.reload();
}
