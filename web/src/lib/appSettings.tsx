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
  opencodeModel: string;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
  ready: boolean;
  setTasksEnabled: (enabled: boolean) => void;
  setOpencodeModel: (model: string) => void;
  setOrcaSettings: (settings: Partial<OrcaSettings>) => void;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  // Start hidden until the stored setting is known, so a disabled Tasks
  // section never flashes in the sidebar on load.
  const [tasksEnabled, setTasksEnabledState] = useState(false);
  const [opencodeModel, setOpencodeModelState] = useState('');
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
        setOpencodeModelState(settings.opencodeModel);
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

  const setOpencodeModel = useCallback((model: string) => {
    setOpencodeModelState(model);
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
      opencodeModel,
      orcaProjectFilters,
      orcaShowToolCalls,
      ready,
      setTasksEnabled,
      setOpencodeModel,
      setOrcaSettings,
    }),
    [
      tasksEnabled,
      opencodeModel,
      orcaProjectFilters,
      orcaShowToolCalls,
      ready,
      setTasksEnabled,
      setOpencodeModel,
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
