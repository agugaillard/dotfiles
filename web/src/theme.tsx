import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from './icons';

export type ThemeMode = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'xj-theme';

const OPTIONS: { mode: ThemeMode; icon: IconName; label: string; description: string }[] = [
  {
    mode: 'system',
    icon: 'system',
    label: 'Sistema',
    description: 'Sigue la preferencia del equipo.',
  },
  {
    mode: 'light',
    icon: 'sun',
    label: 'Claro',
    description: 'Fondo blanco y bordes suaves.',
  },
  {
    mode: 'dark',
    icon: 'moon',
    label: 'Oscuro',
    description: 'Grises oscuros, sin azul.',
  },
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

type ThemeContextValue = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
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

  return <ThemeContext.Provider value={{ mode, setMode }}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme debe usarse dentro de ThemeProvider');
  return context;
}

export function ThemePicker() {
  const { mode, setMode } = useTheme();

  return (
    <div className="theme-options" role="radiogroup" aria-label="Tema de la interfaz">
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
              <strong>{option.label}</strong>
              <small>{option.description}</small>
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
