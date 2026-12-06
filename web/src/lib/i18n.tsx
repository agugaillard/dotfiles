import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { profileStorageKey } from './profile';

export type Language = 'en' | 'es';

const STORAGE_KEY = profileStorageKey('xj-language');

type TranslationParams = Record<string, string | number>;

export type I18nContextValue = {
  language: Language;
  locale: string;
  setLanguage: (language: Language) => void;
  /**
   * Pick the string for the active language. English is the source language, so
   * call sites carry both variants next to each other.
   */
  t: (en: string, es: string, params?: TranslationParams) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

function detectLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'en' || stored === 'es') return stored;
  } catch {
    // no localStorage
  }
  if (typeof navigator !== 'undefined') {
    const candidates = [navigator.language, ...(navigator.languages ?? [])];
    if (candidates.some((value) => value?.toLowerCase().startsWith('es'))) return 'es';
  }
  return 'en';
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(detectLanguage);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    try {
      localStorage.setItem(STORAGE_KEY, language);
    } catch {
      // no localStorage
    }
  }, [language]);

  const t = useCallback(
    (en: string, es: string, params?: TranslationParams) =>
      interpolate(language === 'es' ? es : en, params),
    [language],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      locale: language === 'es' ? 'es-ES' : 'en-US',
      setLanguage,
      t,
    }),
    [language, setLanguage, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used within I18nProvider');
  return context;
}

const LANGUAGE_OPTIONS: {
  language: Language;
  label: string;
  description: [string, string];
}[] = [
  {
    language: 'en',
    label: 'English',
    description: ['English interface.', 'Interfaz en inglés.'],
  },
  {
    language: 'es',
    label: 'Español',
    description: ['Spanish interface.', 'Interfaz en español.'],
  },
];

export function LanguagePicker() {
  const { language, setLanguage, t } = useI18n();

  return (
    <div
      className="theme-options is-two"
      role="radiogroup"
      aria-label={t('Interface language', 'Idioma de la interfaz')}
    >
      {LANGUAGE_OPTIONS.map((option) => {
        const selected = language === option.language;
        return (
          <button
            key={option.language}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`theme-option${selected ? ' is-selected' : ''}`}
            onClick={() => setLanguage(option.language)}
          >
            <span className="theme-option-icon">
              <span className="language-option-code">{option.language.toUpperCase()}</span>
            </span>
            <span className="theme-option-text">
              <strong>{option.label}</strong>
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
