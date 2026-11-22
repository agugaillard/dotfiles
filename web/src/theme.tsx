import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';

export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'xj-theme';

const OPTIONS: { mode: ThemeMode; icon: IconName; label: string }[] = [
  { mode: 'system', icon: 'system', label: 'Seguir al sistema' },
  { mode: 'light', icon: 'sun', label: 'Tema claro' },
  { mode: 'dark', icon: 'moon', label: 'Tema oscuro' },
];

function storedMode(): ThemeMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    // sin localStorage
  }
  return 'system';
}

export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(storedMode);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const resolved = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
      try {
        localStorage.setItem(STORAGE_KEY, mode);
      } catch {
        // sin localStorage
      }
    };

    apply();
    if (mode !== 'system') return;

    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [mode]);

  return { mode, setMode };
}

export function ThemeToggle({
  mode,
  onChange,
}: {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}) {
  return (
    <div className="theme-switch" role="group" aria-label="Tema de la interfaz">
      {OPTIONS.map((option) => (
        <button
          key={option.mode}
          type="button"
          className={`theme-btn${mode === option.mode ? ' is-active' : ''}`}
          onClick={() => onChange(option.mode)}
          title={option.label}
          aria-label={option.label}
          aria-pressed={mode === option.mode}
        >
          <Icon name={option.icon} />
        </button>
      ))}
    </div>
  );
}
