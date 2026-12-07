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

type AppSettingsContextValue = {
  tasksEnabled: boolean;
  ready: boolean;
  setTasksEnabled: (enabled: boolean) => void;
};

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null);

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  // Start hidden until the stored setting is known, so a disabled Tasks
  // section never flashes in the sidebar on load.
  const [tasksEnabled, setTasksEnabledState] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    api.settings.app
      .get()
      .then((settings) => {
        if (!alive) return;
        setTasksEnabledState(settings.tasksEnabled);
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

  const value = useMemo(
    () => ({ tasksEnabled, ready, setTasksEnabled }),
    [tasksEnabled, ready, setTasksEnabled],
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
