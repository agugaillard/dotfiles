/**
 * Per-profile accent colour. It is stored server-side in the profile and cached
 * in localStorage so the inline bootstrap can paint it before React mounts.
 * The special `mono` value follows the theme: black in light mode, white in dark.
 */
export const MONO_ACCENT = 'mono';

export function normalizeProfileColor(value: unknown): string | null {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === MONO_ACCENT) return MONO_ACCENT;
  return /^#[0-9a-f]{6}$/i.test(raw) ? raw : null;
}

export function normalizeAccent(value: unknown): string | null {
  const color = normalizeProfileColor(value);
  return color && color !== MONO_ACCENT ? color : null;
}

export function profileColorBackground(value: unknown): string {
  const color = normalizeProfileColor(value);
  if (!color || color === MONO_ACCENT) return 'var(--profile-mono)';
  return color;
}

export function accentStorageKey(profileId: number): string {
  return profileId === 1 ? 'xj-accent' : `xj-accent:${profileId}`;
}

function contrastFor(hex: string): string {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.6 ? '#1b1b1b' : '#ffffff';
}

/** Applies the colour to the document, or restores the theme default when null. */
export function applyAccent(value: unknown): void {
  const root = document.documentElement;
  const color = normalizeProfileColor(value);
  if (!color) {
    delete root.dataset.accent;
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-contrast');
    return;
  }
  if (color === MONO_ACCENT) {
    root.dataset.accent = MONO_ACCENT;
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-contrast');
    return;
  }
  root.dataset.accent = '1';
  root.style.setProperty('--accent', color);
  root.style.setProperty('--accent-contrast', contrastFor(color));
}

export function cacheAccent(profileId: number, value: unknown): void {
  const color = normalizeProfileColor(value);
  try {
    if (color) localStorage.setItem(accentStorageKey(profileId), color);
    else localStorage.removeItem(accentStorageKey(profileId));
  } catch {
    // no localStorage
  }
}

/** Default theme accent when a profile has no custom colour. */
export const DEFAULT_ACCENT = '#4f46e5';

/** The colour the picker should show: the profile's own, or the theme default. */
export function currentAccent(): string {
  const fromTheme = getComputedStyle(document.documentElement)
    .getPropertyValue('--accent')
    .trim();
  return normalizeAccent(fromTheme) ?? '#1f1f1f';
}

/** Preset accents offered in Settings; curated for crisp contrast in both themes. */
export const PASTEL_COLORS: { name: string; hex: string }[] = [
  { name: 'Blue', hex: DEFAULT_ACCENT },
  { name: 'Sky', hex: '#b7d8f0' },
  { name: 'Indigo', hex: '#818cf8' },
  { name: 'Periwinkle', hex: '#c3c9f2' },
  { name: 'Lavender', hex: '#d8cbf0' },
  { name: 'Lilac', hex: '#e6d0ea' },
  { name: 'Rose', hex: '#f2b8c6' },
  { name: 'Coral', hex: '#fb923c' },
  { name: 'Peach', hex: '#f7c8a8' },
  { name: 'Butter', hex: '#f2e0a3' },
  { name: 'Mint', hex: '#b9e3c6' },
  { name: 'Emerald', hex: '#34d399' },
  { name: 'Sage', hex: '#cfe0c3' },
  { name: 'Cloud', hex: '#d9dee3' },
];
