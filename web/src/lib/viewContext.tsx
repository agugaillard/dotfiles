import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { profileStorageKey } from './profile';

export type ViewContextDetails = Record<
  string,
  string | string[] | null | undefined
>;

export type ViewContext = {
  page: string;
  route: string;
  summary?: string;
  details?: ViewContextDetails;
  recent?: string[];
};

type ViewContextValue = {
  context: ViewContext;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  setPageContext: (context: ViewContext | null) => void;
};

const CONTEXT_ENABLED_KEY = profileStorageKey('xj-side-chat-context-enabled');

const PAGE_LABELS: Record<string, string> = {
  '/': 'Home',
  '/orca': 'Agents',
  '/github': 'GitHub',
  '/jira': 'Jira',
  '/services': 'Services',
  '/docker': 'Docker',
  '/kubernetes': 'Kubernetes',
  '/aws': 'AWS',
  '/sql': 'SQL',
  '/redis': 'Redis',
  '/http': 'HTTP',
  '/tasks': 'Tasks',
  '/table': 'Table',
  '/automations': 'Automations & Skills',
  '/settings': 'Settings',
};

const ViewContextReact = createContext<ViewContextValue | null>(null);

function readContextEnabled(): boolean {
  try {
    return localStorage.getItem(CONTEXT_ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeContextEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CONTEXT_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

export function ViewContextProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [pageContext, setPageContext] = useState<ViewContext | null>(null);
  const [heading, setHeading] = useState('');
  const [enabled, setEnabledState] = useState(readContextEnabled);

  useEffect(() => {
    setPageContext(null);
    setHeading('');
    let alive = true;
    const timer = window.setTimeout(() => {
      if (!alive) return;
      const content = document.querySelector('.content');
      const node = content?.querySelector(
        'h1, h2, .page-heading, .orca-stage-title',
      );
      setHeading(node?.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    }, 80);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [location.pathname, location.search]);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    writeContextEnabled(next);
  }, []);

  const page = PAGE_LABELS[location.pathname] ?? 'xj';
  const route = `${location.pathname}${location.search}`;
  const fallback = useMemo<ViewContext>(
    () => ({
      page,
      route,
      ...(heading ? { summary: heading } : {}),
    }),
    [page, route, heading],
  );

  const context = pageContext ?? fallback;
  const value = useMemo(
    () => ({ context, enabled, setEnabled, setPageContext }),
    [context, enabled, setEnabled],
  );

  return (
    <ViewContextReact.Provider value={value}>
      {children}
    </ViewContextReact.Provider>
  );
}

function useViewContextValue(): ViewContextValue {
  const value = useContext(ViewContextReact);
  if (!value) {
    throw new Error('useViewContext must be used within ViewContextProvider');
  }
  return value;
}

export function useViewContext(): ViewContext {
  return useViewContextValue().context;
}

export function useSideChatContext(): {
  context: ViewContext;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
} {
  const { context, enabled, setEnabled } = useViewContextValue();
  return { context, enabled, setEnabled };
}

export function useSetViewContext(context: ViewContext | null): void {
  const { setPageContext } = useViewContextValue();
  const key = context ? JSON.stringify(context) : '';

  useEffect(() => {
    setPageContext(key ? (JSON.parse(key) as ViewContext) : null);
    return () => setPageContext(null);
  }, [key, setPageContext]);
}

export function formatViewContext(context: ViewContext): string {
  const lines = [`Page: ${context.page}`, `Route: ${context.route}`];
  if (context.summary) lines.push(`Viewing: ${context.summary}`);
  for (const [key, value] of Object.entries(context.details ?? {})) {
    if (value === null || value === undefined) continue;
    const text = Array.isArray(value) ? value.join('; ') : value;
    if (text.trim()) lines.push(`${key}: ${text.trim()}`);
  }
  if (context.recent && context.recent.length > 0) {
    lines.push('Recent messages:');
    for (const message of context.recent.slice(-6)) {
      const trimmed = message.trim();
      if (trimmed) lines.push(`- ${trimmed.slice(0, 700)}`);
    }
  }
  return lines.join('\n').slice(0, 8_000);
}

export function viewContextLabel(context: ViewContext): string {
  return context.summary
    ? `${context.page} · ${context.summary}`
    : context.page;
}
