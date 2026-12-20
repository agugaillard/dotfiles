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
  recentChatsLimit: number;
};

type AppSettingsContextValue = {
  tasksEnabled: boolean;
  tableEnabled: boolean;
  opencodeModel: string;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
  orcaRecentChatsLimit: number;
  ready: boolean;
  setTasksEnabled: (enabled: boolean) => void;
  setTableEnabled: (enabled: boolean) => void;
  setOpencodeModel: (model: string) => void;
  setOrcaSettings: (settings: Partial<OrcaSettings>) => void;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  // Start hidden until the stored setting is known, so disabled experimental
  // sections never flash in the sidebar on load.
  const [tasksEnabled, setTasksEnabledState] = useState(false);
  const [tableEnabled, setTableEnabledState] = useState(false);
  const [opencodeModel, setOpencodeModelState] = useState('');
  const [orcaProjectFilters, setOrcaProjectFilters] = useState('');
  const [orcaShowToolCalls, setOrcaShowToolCalls] = useState(false);
  const [orcaRecentChatsLimit, setOrcaRecentChatsLimit] = useState(10);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    api.settings.app
      .get()
      .then((settings) => {
        if (!alive) return;
        setTasksEnabledState(settings.tasksEnabled);
        setTableEnabledState(settings.tableEnabled);
        setOpencodeModelState(settings.opencodeModel);
        setOrcaProjectFilters(settings.orcaProjectFilters);
        setOrcaShowToolCalls(settings.orcaShowToolCalls);
        setOrcaRecentChatsLimit(settings.orcaRecentChatsLimit);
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

  const setTableEnabled = useCallback((enabled: boolean) => {
    setTableEnabledState(enabled);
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
    if (settings.recentChatsLimit !== undefined) {
      setOrcaRecentChatsLimit(settings.recentChatsLimit);
    }
  }, []);

  const value = useMemo(
    () => ({
      tasksEnabled,
      tableEnabled,
      opencodeModel,
      orcaProjectFilters,
      orcaShowToolCalls,
      orcaRecentChatsLimit,
      ready,
      setTasksEnabled,
      setTableEnabled,
      setOpencodeModel,
      setOrcaSettings,
    }),
    [
      tasksEnabled,
      tableEnabled,
      opencodeModel,
      orcaProjectFilters,
      orcaShowToolCalls,
      orcaRecentChatsLimit,
      ready,
      setTasksEnabled,
      setTableEnabled,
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
