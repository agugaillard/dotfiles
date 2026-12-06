import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from './icons';
import { useI18n } from './lib/i18n';
import { profileStorageKey } from './lib/profile';

export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = profileStorageKey('xj-theme');

const OPTIONS: {
  mode: ThemeMode;
  icon: IconName;
  label: [string, string];
  description: [string, string];
}[] = [
  {
    mode: 'system',
    icon: 'system',
    label: ['System', 'Sistema'],
    description: [
      'Syncs automatically with your OS appearance.',
      'Se sincroniza automáticamente con la apariencia del sistema.',
    ],
  },
  {
    mode: 'light',
    icon: 'sun',
    label: ['Light', 'Claro'],
    description: [
      'Crisp alabaster canvas with elevated white surfaces.',
      'Lienzo alabastro con superficies blancas elevadas.',
    ],
  },
  {
    mode: 'dark',
    icon: 'moon',
    label: ['Dark', 'Oscuro'],
    description: [
      'Neutral dark grays, no blue.',
      'Grises oscuros neutros, sin azul.',
    ],
  },
];

function storedMode(): ThemeMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    // no localStorage
  }
  return 'system';
}

type ThemeContextValue = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  resolved: 'light' | 'dark';
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function currentResolved(): 'light' | 'dark' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(storedMode);
  const [resolved, setResolved] = useState<'light' | 'dark'>(currentResolved);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const next = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
      setResolved(next);
      try {
        localStorage.setItem(STORAGE_KEY, mode);
      } catch {
        // no localStorage
      }
    };

    apply();
    if (mode !== 'system') return;

    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [mode]);

  return (
    <ThemeContext.Provider value={{ mode, setMode, resolved }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}

export function ThemePicker() {
  const { mode, setMode } = useTheme();
  const { t } = useI18n();

  return (
    <div
      className="theme-options"
      role="radiogroup"
      aria-label={t('Interface theme', 'Tema de la interfaz')}
    >
      {OPTIONS.map((option) => {
        const selected = mode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`theme-option${selected ? ' is-selected' : ''}`}
            onClick={() => setMode(option.mode)}
          >
            <span className="theme-option-icon">
              <Icon name={option.icon} />
            </span>
            <span className="theme-option-text">
              <strong>{t(option.label[0], option.label[1])}</strong>
              <small>{t(option.description[0], option.description[1])}</small>
            </span>
            <span className="theme-option-check" aria-hidden="true">
              {selected ? '✓' : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
