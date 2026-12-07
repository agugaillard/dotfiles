import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from './api';

type OrcaSettings = {
  projectFilters: string;
  showToolCalls: boolean;
};

type AppSettingsContextValue = {
  tasksEnabled: boolean;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
  ready: boolean;
  setTasksEnabled: (enabled: boolean) => void;
  setOrcaSettings: (settings: Partial<OrcaSettings>) => void;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  // Start hidden until the stored setting is known, so a disabled Tasks
  // section never flashes in the sidebar on load.
  const [tasksEnabled, setTasksEnabledState] = useState(false);
  const [orcaProjectFilters, setOrcaProjectFilters] = useState('');
  const [orcaShowToolCalls, setOrcaShowToolCalls] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    api.settings.app
      .get()
      .then((settings) => {
        if (!alive) return;
        setTasksEnabledState(settings.tasksEnabled);
        setOrcaProjectFilters(settings.orcaProjectFilters);
        setOrcaShowToolCalls(settings.orcaShowToolCalls);
      })
      .catch(() => {
        // Keep Tasks hidden when the backend is unreachable.
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const setTasksEnabled = useCallback((enabled: boolean) => {
    setTasksEnabledState(enabled);
  }, []);

  const setOrcaSettings = useCallback((settings: Partial<OrcaSettings>) => {
    if (settings.projectFilters !== undefined) {
      setOrcaProjectFilters(settings.projectFilters);
    }
    if (settings.showToolCalls !== undefined) {
      setOrcaShowToolCalls(settings.showToolCalls);
    }
  }, []);

  const value = useMemo(
    () => ({
      tasksEnabled,
      orcaProjectFilters,
      orcaShowToolCalls,
      ready,
      setTasksEnabled,
      setOrcaSettings,
    }),
    [
      tasksEnabled,
      orcaProjectFilters,
      orcaShowToolCalls,
      ready,
      setTasksEnabled,
      setOrcaSettings,
    ],
  );

  return (
    <AppSettingsContext.Provider value={value}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings(): AppSettingsContextValue {
  const context = useContext(AppSettingsContext);
  if (!context) {
    throw new Error('useAppSettings must be used within AppSettingsProvider');
  }
  return context;
}
