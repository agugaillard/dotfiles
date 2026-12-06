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

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = profileStorageKey('xj-theme');

const OPTIONS: {
  mode: ThemeMode;
  icon: IconName;
  label: [string, string];
  description: [string, string];
}[] = [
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

function systemMode(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function storedMode(): ThemeMode {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // no localStorage
  }
  // Profiles saved with the old "System" option start from the OS appearance.
  return systemMode();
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
    document.documentElement.dataset.theme = mode;
    document.documentElement.style.colorScheme = mode;
    setResolved(mode);
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // no localStorage
    }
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
      className="theme-options is-two"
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
