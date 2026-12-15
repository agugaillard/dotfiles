import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import CodeEditor, { type CodeLanguage } from '../CodeEditor';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  type HttpEnvironment,
  type HttpEnvVariable,
  type HttpFolder,
  type HttpHeader,
  type HttpSendResult,
  type SavedHttpRequestSummary,
} from '../lib/api';
import { parseCurlCommand } from '../lib/curl';
import { highlightedCode } from '../lib/highlight';
import { useI18n } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

const DRAFT_KEY = profileStorageKey('xj-http-draft');
const ENV_KEY = profileStorageKey('xj-http-env-id');
const SPLIT_KEY = profileStorageKey('xj-http-split');
const PANEL_KEY = profileStorageKey('xj-http-panel-collapsed');
const HEIGHT_KEY = profileStorageKey('xj-http-request-height');
const HISTORY_KEY = profileStorageKey('xj-http-history');

const DEFAULT_REQUEST_HEIGHT = 230;
const MIN_REQUEST_HEIGHT = 140;
const MAX_REQUEST_HEIGHT = 540;
const MAX_HISTORY_ITEMS = 30;
const MAX_HIGHLIGHT_CHARS = 200_000;
const TEMPLATE_RE = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

const IS_MAC =
  typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+';

type RequestTab = 'params' | 'headers' | 'body';
type ResponseTab = 'body' | 'headers';
type SidebarTab = 'saved' | 'vars' | 'history';

type QueryParam = {
  key: string;
  value: string;
};

type StoredDraft = {
  name: string;
  method: string;
  url: string;
  headers: HttpHeader[];
  body: string;
  folderId: number | null;
  selectedId: number | null;
  result: HttpSendResult | null;
  requestTab: RequestTab;
  responseTab: ResponseTab;
};

type SavedSnapshot = {
  name: string;
  method: string;
  url: string;
  headers: string;
  body: string;
  folderId: number | null;
};

type HistoryEntry = {
  id: string;
  method: string;
  url: string;
  headers: HttpHeader[];
  body: string;
  environmentId: number | null;
  environmentName: string | null;
  status: number | null;
  statusText: string | null;
  durationMs: number | null;
  size: number | null;
  error: string | null;
  ranAt: number;
};

type EnvEditorState = {
  id: number | null;
  name: string;
  variables: HttpEnvVariable[];
};

const emptyEnvRow: HttpEnvVariable = { key: '', value: '', enabled: true, secret: false };

function normalizeHeadersForCompare(headers: HttpHeader[]): string {
  return JSON.stringify(
    headers
      .filter((header) => header.key.trim().length > 0)
      .map((header) => ({ key: header.key.trim(), value: header.value })),
  );
}

function readDraft(): StoredDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredDraft>;
    if (!data || typeof data !== 'object') return null;
    const requestTab: RequestTab =
      data.requestTab === 'body' || data.requestTab === 'params' ? data.requestTab : 'headers';
    return {
      name: typeof data.name === 'string' ? data.name : '',
      method:
        typeof data.method === 'string' &&
        (METHODS as readonly string[]).includes(data.method)
          ? data.method
          : 'GET',
      url: typeof data.url === 'string' ? data.url : '',
      headers:
        Array.isArray(data.headers) && data.headers.length > 0
          ? data.headers
              .filter(
                (header): header is HttpHeader =>
                  Boolean(header) &&
                  typeof header.key === 'string' &&
                  typeof header.value === 'string',
              )
              .map((header) => ({ key: header.key, value: header.value }))
          : [{ key: '', value: '' }],
      body: typeof data.body === 'string' ? data.body : '',
      folderId:
        typeof data.folderId === 'number' && Number.isInteger(data.folderId)
          ? data.folderId
          : null,
      selectedId:
        typeof data.selectedId === 'number' && Number.isInteger(data.selectedId)
          ? data.selectedId
          : null,
      result:
        data.result && typeof data.result === 'object' && typeof data.result.status === 'number'
          ? data.result
          : null,
      requestTab,
      responseTab: data.responseTab === 'headers' ? 'headers' : 'body',
    };
  } catch {
    return null;
  }
}

function readStoredEnvId(): number | null {
  try {
    const raw = localStorage.getItem(ENV_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]).slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: HistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // localStorage unavailable
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replaceAll('+', ' '));
  } catch {
    return value;
  }
}

function encodePreservingTemplates(value: string): string {
  return value
    .split(/(\{\{[^{}]*\}\})/g)
    .map((part) => (/^\{\{[^{}]*\}\}$/.test(part) ? part : encodeURIComponent(part)))
    .join('');
}

function parseQueryParamsFromUrl(rawUrl: string): QueryParam[] {
  const hashIndex = rawUrl.indexOf('#');
  const beforeHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  if (queryIndex === -1) return [];
  const queryString = beforeHash.slice(queryIndex + 1);
  if (!queryString) return [];
  return queryString
    .split('&')
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const eqIndex = segment.indexOf('=');
      if (eqIndex === -1) return { key: safeDecode(segment), value: '' };
      return {
        key: safeDecode(segment.slice(0, eqIndex)),
        value: safeDecode(segment.slice(eqIndex + 1)),
      };
    });
}

function applyQueryParamsToUrl(rawUrl: string, params: QueryParam[]): string {
  const hashIndex = rawUrl.indexOf('#');
  const hash = hashIndex === -1 ? '' : rawUrl.slice(hashIndex);
  const beforeHash = hashIndex === -1 ? rawUrl : rawUrl.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const base = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);

  const pairs = params
    .filter((param) => param.key.length > 0 || param.value.length > 0)
    .map(
      (param) =>
        `${encodePreservingTemplates(param.key)}=${encodePreservingTemplates(param.value)}`,
    );

  if (pairs.length === 0) return `${base}${hash}`;
  return `${base}?${pairs.join('&')}${hash}`;
}

function resolveTemplate(
  text: string,
  env: HttpEnvironment | null,
  maskSecrets = false,
): { value: string; missing: string[] } {
  const vars = new Map<string, HttpEnvVariable>();
  if (env) {
    for (const item of env.variables) {
      if (item.enabled && item.key.trim()) {
        vars.set(item.key.trim(), item);
      }
    }
  }
  const missing: string[] = [];
  const value = text.replace(TEMPLATE_RE, (match, rawName: string) => {
    const key = rawName.trim();
    const found = vars.get(key);
    if (!found) {
      if (!missing.includes(key)) missing.push(key);
      return match;
    }
    return maskSecrets && found.secret ? '••••••' : found.value;
  });
  return { value, missing };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function buildCurlCommand(
  method: string,
  rawUrl: string,
  headers: HttpHeader[],
  body: string,
  env: HttpEnvironment | null,
): string {
  const resolvedUrl = resolveTemplate(rawUrl.trim(), env, false).value;
  const resolvedHeaders = headers
    .filter((header) => header.key.trim())
    .map((header) => ({
      key: resolveTemplate(header.key.trim(), env, false).value,
      value: resolveTemplate(header.value, env, false).value,
    }));
  const hasBody = method !== 'GET' && method !== 'HEAD' && body.length > 0;
  const resolvedBody = hasBody ? resolveTemplate(body, env, false).value : '';

  const parts: string[] = ['curl'];
  if (method === 'HEAD') {
    parts.push('-I');
  } else if (method !== 'GET' || hasBody) {
    parts.push(`-X ${method}`);
  }
  parts.push(shellQuote(resolvedUrl));

  for (const header of resolvedHeaders) {
    parts.push(`-H ${shellQuote(`${header.key}: ${header.value}`)}`);
  }

  if (hasBody) {
    parts.push(`--data-raw ${shellQuote(resolvedBody)}`);
  }

  if (parts.length <= 2) return parts.join(' ');
  const [first, ...rest] = parts;
  return `${first} ${rest.join(' \\\n  ')}`;
}

function methodClass(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'is-get';
    case 'POST':
      return 'is-post';
    case 'PUT':
      return 'is-put';
    case 'PATCH':
      return 'is-patch';
    case 'DELETE':
      return 'is-delete';
    default:
      return 'is-other';
  }
}

function statusTone(status: number): 'ok' | 'info' | 'warn' | 'bad' {
  if (status >= 200 && status < 300) return 'ok';
  if (status >= 300 && status < 400) return 'info';
  if (status >= 400 && status < 500) return 'warn';
  return 'bad';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRelativeTime(timestamp: number, t: (en: string, es: string) => string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return t('just now', 'ahora');
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

function shortContentType(contentType: string): string | null {
  const clean = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!clean) return null;
  if (clean.includes('json')) return 'JSON';
  if (clean.includes('html')) return 'HTML';
  if (clean.includes('xml')) return 'XML';
  if (clean.includes('javascript')) return 'JS';
  if (clean.includes('css')) return 'CSS';
  if (clean.includes('yaml')) return 'YAML';
  if (clean.startsWith('text/')) return 'TEXT';
  return clean;
}

function detectResponseHighlightLang(contentType: string, body: string): string | null {
  const clean = contentType.toLowerCase();
  if (clean.includes('json')) return 'json';
  if (clean.includes('html') || clean.includes('xml') || clean.includes('svg')) return 'xml';
  if (clean.includes('javascript')) return 'javascript';
  if (clean.includes('css')) return 'css';
  if (clean.includes('yaml')) return 'yaml';
  const trimmed = body.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      return null;
    }
  }
  return null;
}

function detectRequestBodyLanguage(headers: HttpHeader[]): CodeLanguage {
  const contentType = headers
    .find((header) => header.key.trim().toLowerCase() === 'content-type')
    ?.value.toLowerCase();
  if (!contentType) return 'json';
  if (contentType.includes('json')) return 'json';
  if (contentType.includes('html') || contentType.includes('xml')) return 'html';
  if (contentType.includes('javascript')) return 'javascript';
  if (contentType.includes('yaml')) return 'yaml';
  if (contentType.includes('css')) return 'css';
  if (contentType.includes('text/plain') || contentType.includes('x-www-form-urlencoded')) {
    return 'text';
  }
  return 'json';
}

function tryFormatJsonBody(result: HttpSendResult): { text: string; isFormattedJson: boolean } {
  const looksJson =
    /json/i.test(result.contentType) ||
    /^\s*[{[]/.test(result.body);
  if (looksJson && result.body.trim().length > 0) {
    try {
      return { text: JSON.stringify(JSON.parse(result.body), null, 2), isFormattedJson: true };
    } catch {
      return { text: result.body, isFormattedJson: false };
    }
  }
  return { text: result.body, isFormattedJson: false };
}

function downloadExtension(contentType: string, isJson: boolean): string {
  if (isJson || /json/i.test(contentType)) return 'json';
  if (/html/i.test(contentType)) return 'html';
  if (/xml/i.test(contentType)) return 'xml';
  if (/css/i.test(contentType)) return 'css';
  if (/javascript/i.test(contentType)) return 'js';
  if (/csv/i.test(contentType)) return 'csv';
  return 'txt';
}

function withUpdatedHeader(
  headers: HttpHeader[],
  index: number,
  field: 'key' | 'value',
  value: string,
): HttpHeader[] {
  return headers.map((header, position) =>
    position === index ? { ...header, [field]: value } : header,
  );
}

export default function Http() {
  const ui = useUI();
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const requestParam = searchParams.get('request');
  const [initialDraft] = useState<StoredDraft | null>(readDraft);

  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [splitView, setSplitView] = useState(() => {
    try {
      return localStorage.getItem(SPLIT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [requestHeight, setRequestHeight] = useState(() => {
    try {
      const savedHeight = Number(localStorage.getItem(HEIGHT_KEY));
      if (
        Number.isFinite(savedHeight) &&
        savedHeight >= MIN_REQUEST_HEIGHT &&
        savedHeight <= MAX_REQUEST_HEIGHT
      ) {
        return savedHeight;
      }
    } catch {
      // ignore
    }
    return DEFAULT_REQUEST_HEIGHT;
  });
  const [resizing, setResizing] = useState(false);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('saved');
  const [treeFilter, setTreeFilter] = useState('');
  const [varFilter, setVarFilter] = useState('');

  const [folders, setFolders] = useState<HttpFolder[]>([]);
  const [saved, setSaved] = useState<SavedHttpRequestSummary[]>([]);
  const [environments, setEnvironments] = useState<HttpEnvironment[]>([]);
  const [selectedEnvId, setSelectedEnvId] = useState<number | null>(readStoredEnvId);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envForm, setEnvForm] = useState<EnvEditorState | null>(null);
  const [envError, setEnvError] = useState<string | null>(null);
  const [savingEnv, setSavingEnv] = useState(false);

  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolderId, setActiveFolderId] = useState<number | null>(
    initialDraft?.folderId ?? null,
  );
  const [selectedId, setSelectedId] = useState<number | null>(initialDraft?.selectedId ?? null);
  const [savedSnapshot, setSavedSnapshot] = useState<SavedSnapshot | null>(null);
  const [folderId, setFolderId] = useState<number | null>(initialDraft?.folderId ?? null);
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [method, setMethod] = useState(initialDraft?.method ?? 'GET');
  const [url, setUrl] = useState(initialDraft?.url ?? '');
  const [paramRows, setParamRows] = useState<QueryParam[]>(() => {
    const parsed = parseQueryParamsFromUrl(initialDraft?.url ?? '');
    return parsed.length > 0 ? parsed : [{ key: '', value: '' }];
  });
  const [headers, setHeaders] = useState<HttpHeader[]>(
    initialDraft?.headers ?? [{ key: '', value: '' }],
  );
  const [body, setBody] = useState(initialDraft?.body ?? '');
  const [bodyLangOverride, setBodyLangOverride] = useState<CodeLanguage | null>(null);
  const [requestTab, setRequestTab] = useState<RequestTab>(initialDraft?.requestTab ?? 'headers');
  const [responseTab, setResponseTab] = useState<ResponseTab>(
    initialDraft?.responseTab ?? 'body',
  );
  const [result, setResult] = useState<HttpSendResult | null>(initialDraft?.result ?? null);
  const [responsePretty, setResponsePretty] = useState(true);
  const [responseWrap, setResponseWrap] = useState(true);
  const [responseFilter, setResponseFilter] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [curlOpen, setCurlOpen] = useState(false);
  const [curlInput, setCurlInput] = useState('');
  const [curlError, setCurlError] = useState<string | null>(null);

  const activeEnv = useMemo(
    () => environments.find((env) => env.id === selectedEnvId) ?? null,
    [environments, selectedEnvId],
  );

  const activeEnvEnabledVars = useMemo(
    () => (activeEnv ? activeEnv.variables.filter((v) => v.enabled && v.key.trim()) : []),
    [activeEnv],
  );

  const activeHeaders = useMemo(
    () => headers.filter((header) => header.key.trim().length > 0),
    [headers],
  );

  const activeParamCount = useMemo(
    () => paramRows.filter((param) => param.key.trim().length > 0).length,
    [paramRows],
  );

  const urlPreview = useMemo(() => {
    if (!url.includes('{{')) return null;
    return resolveTemplate(url, activeEnv, true);
  }, [url, activeEnv]);

  const allMissingVars = useMemo(() => {
    const missing = new Set<string>();
    for (const v of resolveTemplate(url, activeEnv, true).missing) missing.add(v);
    for (const h of activeHeaders) {
      for (const v of resolveTemplate(h.key, activeEnv, true).missing) missing.add(v);
      for (const v of resolveTemplate(h.value, activeEnv, true).missing) missing.add(v);
    }
    if (method !== 'GET' && method !== 'HEAD' && body) {
      for (const v of resolveTemplate(body, activeEnv, true).missing) missing.add(v);
    }
    return [...missing];
  }, [url, activeHeaders, body, method, activeEnv]);

  const effectiveBodyLang: CodeLanguage = useMemo(
    () => bodyLangOverride ?? detectRequestBodyLanguage(activeHeaders),
    [bodyLangOverride, activeHeaders],
  );

  const isDirty = useMemo(() => {
    if (!selectedId || !savedSnapshot) return false;
    return (
      savedSnapshot.name !== name.trim() ||
      savedSnapshot.method !== method ||
      savedSnapshot.url !== url.trim() ||
      savedSnapshot.headers !== normalizeHeadersForCompare(headers) ||
      savedSnapshot.body !== body ||
      savedSnapshot.folderId !== folderId
    );
  }, [selectedId, savedSnapshot, name, method, url, headers, body, folderId]);

  useSetViewContext({
    page: 'HTTP',
    route: `/http${selectedId ? `?request=${selectedId}` : ''}`,
    summary: `${method} ${url || name || 'New request'}`,
    details: {
      Request: name || undefined,
      Method: method,
      URL: urlPreview?.value ?? url,
      Environment: activeEnv?.name,
      Headers: activeHeaders.map((header) => `${header.key}: ${header.value}`),
      Body: body.trim().slice(0, 2_000) || undefined,
      Response: result
        ? `${result.status} ${result.statusText} · ${result.durationMs} ms · ${formatBytes(result.size)}`
        : undefined,
      Error: error ?? undefined,
    },
  });

  const syncUrlAndParams = (nextUrl: string) => {
    setUrl(nextUrl);
    const parsed = parseQueryParamsFromUrl(nextUrl);
    setParamRows(parsed.length > 0 ? parsed : [{ key: '', value: '' }]);
  };

  const updateParamRow = (index: number, field: 'key' | 'value', value: string) => {
    setParamRows((current) => {
      const next = current.map((row, position) =>
        position === index ? { ...row, [field]: value } : row,
      );
      setUrl((currentUrl) => applyQueryParamsToUrl(currentUrl, next));
      return next;
    });
  };

  const removeParamRow = (index: number) => {
    setParamRows((current) => {
      const next =
        current.length === 1
          ? [{ key: '', value: '' }]
          : current.filter((_, position) => position !== index);
      setUrl((currentUrl) => applyQueryParamsToUrl(currentUrl, next));
      return next;
    });
  };

  const openEnvModal = useCallback(
    (targetEnvId?: number | null) => {
      const envToEdit =
        environments.find((env) => env.id === (targetEnvId ?? selectedEnvId)) ??
        environments[0] ??
        null;
      if (envToEdit) {
        setEnvForm({
          id: envToEdit.id,
          name: envToEdit.name,
          variables:
            envToEdit.variables.length > 0
              ? envToEdit.variables.map((v) => ({ ...v }))
              : [{ ...emptyEnvRow }],
        });
      } else {
        setEnvForm({ id: null, name: '', variables: [{ ...emptyEnvRow }] });
      }
      setEnvError(null);
      setEnvModalOpen(true);
    },
    [environments, selectedEnvId],
  );

  const newRequest = (targetFolder: number | null = activeFolderId) => {
    setSelectedId(null);
    setSavedSnapshot(null);
    setName('');
    setMethod('GET');
    syncUrlAndParams('');
    setHeaders([{ key: '', value: '' }]);
    setBody('');
    setBodyLangOverride(null);
    setFolderId(targetFolder);
    setActiveFolderId(targetFolder);
    setRequestTab('headers');
    setResult(null);
    setResponseFilter('');
    setError(null);
  };

  const loadRequest = async (id: number) => {
    const data = await api.http.requests.get(id);
    setSelectedId(data.id);
    setName(data.name);
    setMethod(data.method);
    syncUrlAndParams(data.url);
    const nextHeaders = data.headers.length > 0 ? data.headers : [{ key: '', value: '' }];
    setHeaders(nextHeaders);
    setBody(data.body);
    setBodyLangOverride(null);
    setFolderId(data.folderId);
    setActiveFolderId(data.folderId);
    setSavedSnapshot({
      name: data.name,
      method: data.method,
      url: data.url,
      headers: normalizeHeadersForCompare(data.headers),
      body: data.body,
      folderId: data.folderId,
    });
    setRequestTab(data.body ? 'body' : 'headers');
    setResponseTab('body');
    setResult(null);
    setResponseFilter('');
    setError(null);
  };

  const refreshLists = async () => {
    const [list, folderList] = await Promise.all([
      api.http.requests.list(),
      api.http.folders.list(),
    ]);
    setSaved(list);
    setFolders(folderList);
    setExpanded((current) => {
      const next = new Set(current);
      for (const folder of folderList) next.add(folder.id);
      return next;
    });
    return list;
  };

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.http.requests.list(),
      api.http.folders.list(),
      api.http.environments.list(),
    ])
      .then(async ([list, folderList, envList]) => {
        if (!alive) return;
        setSaved(list);
        setFolders(folderList);
        setEnvironments(envList);
        setSelectedEnvId((current) =>
          current && envList.some((env) => env.id === current) ? current : null,
        );
        setExpanded(new Set(folderList.map((folder) => folder.id)));

        const requestedId = requestParam ? Number(requestParam) : null;
        if (requestedId && list.some((item) => item.id === requestedId)) {
          await loadRequest(requestedId);
        } else if (list[0] && !initialDraft) {
          await loadRequest(list[0].id);
        } else if (initialDraft?.selectedId) {
          const match = list.find((item) => item.id === initialDraft.selectedId);
          if (match) {
            try {
              const detail = await api.http.requests.get(match.id);
              if (alive) {
                setSavedSnapshot({
                  name: detail.name,
                  method: detail.method,
                  url: detail.url,
                  headers: normalizeHeadersForCompare(detail.headers),
                  body: detail.body,
                  folderId: detail.folderId,
                });
              }
            } catch {
              // ignore snapshot fetch failure
            }
          }
        }
        if (alive) setInitialized(true);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : t('Could not load requests', 'No se pudieron cargar las solicitudes'),
          );
          setInitialized(true);
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!initialized || !requestParam) return;
    const requestedId = Number(requestParam);
    if (
      Number.isInteger(requestedId) &&
      requestedId !== selectedId &&
      saved.some((item) => item.id === requestedId)
    ) {
      void loadRequest(requestedId);
    }
  }, [requestParam, initialized, saved, selectedId]);

  useEffect(() => {
    if (!curlOpen && !envModalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (curlOpen) setCurlOpen(false);
        else if (envModalOpen) setEnvModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [curlOpen, envModalOpen]);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [exportOpen]);

  useEffect(() => {
    try {
      if (selectedEnvId) localStorage.setItem(ENV_KEY, String(selectedEnvId));
      else localStorage.removeItem(ENV_KEY);
    } catch {
      // no localStorage
    }
  }, [selectedEnvId]);

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_KEY, splitView ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [splitView]);

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, panelCollapsed ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [panelCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(HEIGHT_KEY, String(requestHeight));
    } catch {
      // no localStorage
    }
  }, [requestHeight]);

  useEffect(() => {
    const draft: StoredDraft = {
      name,
      method,
      url,
      headers,
      body,
      folderId,
      selectedId,
      result,
      requestTab,
      responseTab,
    };
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      try {
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, result: null }));
      } catch {
        // no sessionStorage
      }
    }
  }, [
    name,
    method,
    url,
    headers,
    body,
    folderId,
    selectedId,
    result,
    requestTab,
    responseTab,
  ]);

  const recordHistory = useCallback((entry: Omit<HistoryEntry, 'id' | 'ranAt'>) => {
    setHistory((current) => {
      const next: HistoryEntry[] = [
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          ranAt: Date.now(),
        },
        ...current,
      ].slice(0, MAX_HISTORY_ITEMS);
      saveHistory(next);
      return next;
    });
  }, []);

  const copyText = useCallback(
    async (value: string, label?: string) => {
      try {
        await navigator.clipboard.writeText(value);
        ui.toast(
          label
            ? t('Copied {label}', 'Se copió {label}', { label })
            : t('Copied to clipboard', 'Copiado al portapapeles'),
          'ok',
        );
      } catch {
        ui.toast(
          t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
          'danger',
        );
      }
    },
    [ui, t],
  );

  const updateHeader = (index: number, field: 'key' | 'value', value: string) => {
    setHeaders((current) => withUpdatedHeader(current, index, field, value));
  };

  const formatBody = () => {
    if (!body.trim()) return;
    try {
      setBody(JSON.stringify(JSON.parse(body), null, 2));
      setError(null);
    } catch {
      setError(t('Body is not valid JSON.', 'El cuerpo no es JSON válido.'));
    }
  };

  const importCurl = () => {
    try {
      const parsed = parseCurlCommand(curlInput);
      setSelectedId(null);
      setSavedSnapshot(null);
      setName('');
      setMethod(parsed.method);
      syncUrlAndParams(parsed.url);
      setHeaders(parsed.headers.length > 0 ? parsed.headers : [{ key: '', value: '' }]);
      setBody(parsed.body);
      setBodyLangOverride(null);
      setRequestTab(parsed.body ? 'body' : 'headers');
      setResult(null);
      setResponseFilter('');
      setError(null);
      setCurlError(null);
      setCurlOpen(false);
      setCurlInput('');
      ui.toast(t('cURL imported', 'cURL importado'), 'ok');
    } catch (err) {
      setCurlError(
        err instanceof Error
          ? err.message
          : t('Could not parse the cURL command', 'No se pudo analizar el comando cURL'),
      );
    }
  };

  const copyCurl = async () => {
    if (!url.trim()) {
      setError(
        t(
          'Enter a URL before exporting to cURL.',
          'Introduce una URL antes de exportar a cURL.',
        ),
      );
      return;
    }
    const command = buildCurlCommand(method, url, activeHeaders, body, activeEnv);
    try {
      await navigator.clipboard.writeText(command);
      ui.toast(t('cURL command copied', 'Comando cURL copiado'), 'ok');
      setError(null);
    } catch {
      setError(
        t(
          'Could not copy cURL command to clipboard.',
          'No se pudo copiar el comando cURL al portapapeles.',
        ),
      );
    }
  };

  const send = useCallback(async () => {
    if (!url.trim()) {
      setError(t('Enter a URL.', 'Introduce una URL.'));
      return;
    }
    setSending(true);
    setError(null);
    setResponseFilter('');
    const trimmedUrl = url.trim();
    const sentHeaders = headers.filter((header) => header.key.trim().length > 0);
    const envName = activeEnv?.name ?? null;
    try {
      const res = await api.http.send({
        method,
        url: trimmedUrl,
        headers: sentHeaders,
        body,
        environmentId: selectedEnvId,
      });
      setResult(res);
      setResponseTab('body');
      recordHistory({
        method,
        url: trimmedUrl,
        headers: sentHeaders,
        body,
        environmentId: selectedEnvId,
        environmentName: envName,
        status: res.status,
        statusText: res.statusText,
        durationMs: res.durationMs,
        size: res.size,
        error: null,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : t('Could not send the request', 'No se pudo enviar la solicitud');
      setResult(null);
      setError(message);
      recordHistory({
        method,
        url: trimmedUrl,
        headers: sentHeaders,
        body,
        environmentId: selectedEnvId,
        environmentName: envName,
        status: null,
        statusText: null,
        durationMs: null,
        size: null,
        error: message,
      });
    } finally {
      setSending(false);
    }
  }, [url, headers, activeEnv, method, body, selectedEnvId, recordHistory, t]);

  const save = useCallback(async () => {
    if (!url.trim()) {
      setError(t('Enter a URL before saving.', 'Introduce una URL antes de guardar.'));
      return;
    }
    const nextPayload = {
      name: name.trim(),
      method,
      url: url.trim(),
      headers: activeHeaders,
      body,
      folderId,
    };
    try {
      const data = selectedId
        ? await api.http.requests.update(selectedId, nextPayload)
        : await api.http.requests.create(nextPayload);
      setSelectedId(data.id);
      setName(data.name);
      setFolderId(data.folderId);
      setActiveFolderId(data.folderId);
      setSavedSnapshot({
        name: data.name,
        method: data.method,
        url: data.url,
        headers: normalizeHeadersForCompare(data.headers),
        body: data.body,
        folderId: data.folderId,
      });
      setSaved((current) => {
        const summary = {
          id: data.id,
          name: data.name,
          method: data.method,
          url: data.url,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        };
        return current.some((item) => item.id === data.id)
          ? current.map((item) => (item.id === data.id ? summary : item))
          : [summary, ...current];
      });
      ui.toast(t('Request saved', 'Solicitud guardada'), 'ok');
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not save the request', 'No se pudo guardar la solicitud'),
      );
    }
  }, [name, method, url, activeHeaders, body, folderId, selectedId, ui, t]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (envModalOpen || curlOpen) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!sending) void send();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save, send, sending, envModalOpen, curlOpen]);

  const saveEnvironment = async () => {
    if (!envForm) return;
    setSavingEnv(true);
    setEnvError(null);
    const cleanedVars = envForm.variables
      .map((item) => ({
        key: item.key.trim(),
        value: item.value,
        enabled: item.enabled,
        secret: item.secret,
      }))
      .filter((item) => item.key.length > 0);
    try {
      const savedEnv = envForm.id
        ? await api.http.environments.update(envForm.id, {
            name: envForm.name.trim(),
            variables: cleanedVars,
          })
        : await api.http.environments.create({
            name: envForm.name.trim(),
            variables: cleanedVars,
          });
      const updatedList = await api.http.environments.list();
      setEnvironments(updatedList);
      setSelectedEnvId(savedEnv.id);
      setEnvForm({
        id: savedEnv.id,
        name: savedEnv.name,
        variables: savedEnv.variables.length > 0 ? savedEnv.variables : [{ ...emptyEnvRow }],
      });
      ui.toast(
        t('Environment "{name}" saved', 'Entorno "{name}" guardado', { name: savedEnv.name }),
        'ok',
      );
    } catch (err) {
      setEnvError(
        err instanceof Error
          ? err.message
          : t('Could not save environment', 'No se pudo guardar el entorno'),
      );
    } finally {
      setSavingEnv(false);
    }
  };

  const removeEnvironment = async (env: HttpEnvironment) => {
    const ok = await ui.confirm({
      title: t('Delete environment', 'Eliminar entorno'),
      message: t(
        'Delete "{name}" and all its variables?',
        '¿Eliminar "{name}" y todas sus variables?',
        { name: env.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.http.environments.remove(env.id);
      const updatedList = await api.http.environments.list();
      setEnvironments(updatedList);
      if (selectedEnvId === env.id) setSelectedEnvId(null);
      if (updatedList[0]) {
        setEnvForm({
          id: updatedList[0].id,
          name: updatedList[0].name,
          variables:
            updatedList[0].variables.length > 0
              ? updatedList[0].variables
              : [{ ...emptyEnvRow }],
        });
      } else {
        setEnvForm({ id: null, name: '', variables: [{ ...emptyEnvRow }] });
      }
      ui.toast(t('Environment deleted', 'Entorno eliminado'));
    } catch (err) {
      setEnvError(
        err instanceof Error
          ? err.message
          : t('Could not delete environment', 'No se pudo eliminar el entorno'),
      );
    }
  };

  const createFolder = async (parentId: number | null) => {
    const nameValue = await ui.prompt({
      title: parentId ? t('New subfolder', 'Nueva subcarpeta') : t('New folder', 'Nueva carpeta'),
      label: t('Folder name', 'Nombre de la carpeta'),
      placeholder: t('Auth', 'Auth'),
      confirmLabel: t('Create', 'Crear'),
    });
    if (!nameValue) return;
    try {
      const folder = await api.http.folders.create(nameValue, parentId);
      setFolders((current) => [...current, folder]);
      setExpanded((current) => {
        const next = new Set(current);
        next.add(folder.id);
        if (parentId) next.add(parentId);
        return next;
      });
      setActiveFolderId(folder.id);
      ui.toast(
        t('Folder "{name}" created', 'Carpeta "{name}" creada', { name: folder.name }),
        'ok',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not create the folder', 'No se pudo crear la carpeta'),
      );
    }
  };

  const renameFolder = async (folder: HttpFolder) => {
    const nameValue = await ui.prompt({
      title: t('Rename folder', 'Renombrar carpeta'),
      label: t('New name', 'Nuevo nombre'),
      initialValue: folder.name,
      confirmLabel: t('Rename', 'Renombrar'),
    });
    if (!nameValue || nameValue === folder.name) return;
    try {
      const updated = await api.http.folders.update(folder.id, nameValue);
      setFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
      ui.toast(t('Folder renamed', 'Carpeta renombrada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not rename the folder', 'No se pudo renombrar la carpeta'),
      );
    }
  };

  const removeFolder = async (folder: HttpFolder) => {
    const ok = await ui.confirm({
      title: t('Delete folder', 'Eliminar carpeta'),
      message: t(
        'Delete "{name}" and all its requests?',
        '¿Eliminar "{name}" y todas sus solicitudes?',
        { name: folder.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.http.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedId && !list.some((item) => item.id === selectedId)) newRequest(null);
      ui.toast(t('Folder deleted', 'Carpeta eliminada'));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the folder', 'No se pudo eliminar la carpeta'),
      );
    }
  };

  const duplicateRequest = async (item: SavedHttpRequestSummary) => {
    try {
      const data = await api.http.requests.duplicate(item.id);
      setSaved((current) => [
        {
          id: data.id,
          name: data.name,
          method: data.method,
          url: data.url,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        },
        ...current,
      ]);
      await loadRequest(data.id);
      ui.toast(t('Request duplicated', 'Solicitud duplicada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not duplicate the request', 'No se pudo duplicar la solicitud'),
      );
    }
  };

  const duplicateFolder = async (folder: HttpFolder) => {
    try {
      const copy = await api.http.folders.duplicate(folder.id);
      setExpanded((current) => {
        const next = new Set(current);
        next.add(copy.id);
        if (copy.parentId) next.add(copy.parentId);
        return next;
      });
      setActiveFolderId(copy.id);
      await refreshLists();
      ui.toast(t('Folder duplicated', 'Carpeta duplicada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not duplicate the folder', 'No se pudo duplicar la carpeta'),
      );
    }
  };

  const remove = async (item: SavedHttpRequestSummary) => {
    const ok = await ui.confirm({
      title: t('Delete request', 'Eliminar solicitud'),
      message: t('Delete "{name}"?', '¿Eliminar "{name}"?', { name: item.name }),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.http.requests.remove(item.id);
      const remaining = saved.filter((entry) => entry.id !== item.id);
      setSaved(remaining);
      if (selectedId === item.id) {
        if (remaining[0]) await loadRequest(remaining[0].id);
        else newRequest(null);
      }
      ui.toast(t('Request deleted', 'Solicitud eliminada'));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the request', 'No se pudo eliminar la solicitud'),
      );
    }
  };

  const toggleFolder = (id: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const insertVariableToken = (varKey: string) => {
    const token = `{{${varKey}}}`;
    if (requestTab === 'body' && method !== 'GET' && method !== 'HEAD') {
      setBody((current) => `${current}${token}`);
      ui.toast(t('Inserted {token} into body', 'Se insertó {token} en el cuerpo', { token }), 'ok');
    } else {
      syncUrlAndParams(`${url}${token}`);
      ui.toast(t('Inserted {token} into URL', 'Se insertó {token} en la URL', { token }), 'ok');
    }
  };

  const restoreHistoryEntry = (entry: HistoryEntry) => {
    setSelectedId(null);
    setSavedSnapshot(null);
    setName('');
    setMethod(entry.method);
    syncUrlAndParams(entry.url);
    setHeaders(entry.headers.length > 0 ? entry.headers : [{ key: '', value: '' }]);
    setBody(entry.body);
    setBodyLangOverride(null);
    if (entry.environmentId && environments.some((env) => env.id === entry.environmentId)) {
      setSelectedEnvId(entry.environmentId);
    }
    setError(null);
  };

  const clearHistory = () => {
    setHistory([]);
    saveHistory([]);
  };

  const startResize = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = requestHeight;
    setResizing(true);

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientY - startY;
      const clamped = Math.min(
        MAX_REQUEST_HEIGHT,
        Math.max(MIN_REQUEST_HEIGHT, startHeight + delta),
      );
      setRequestHeight(clamped);
    };

    const onUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const flattenedFolders = useMemo(() => {
    const list: { folder: HttpFolder; depth: number }[] = [];
    const walk = (parentId: number | null, depth: number) => {
      for (const folder of folders.filter((item) => item.parentId === parentId)) {
        list.push({ folder, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return list;
  }, [folders]);

  const normalizedFilter = treeFilter.trim().toLowerCase();
  const filteredSaved = useMemo(() => {
    if (!normalizedFilter) return saved;
    return saved.filter((item) =>
      `${item.method} ${item.name} ${item.url}`.toLowerCase().includes(normalizedFilter),
    );
  }, [saved, normalizedFilter]);

  const filteredEnvVars = useMemo(() => {
    if (!activeEnv) return [];
    const needle = varFilter.trim().toLowerCase();
    if (!needle) return activeEnv.variables;
    return activeEnv.variables.filter(
      (v) =>
        v.key.toLowerCase().includes(needle) ||
        (!v.secret && v.value.toLowerCase().includes(needle)),
    );
  }, [activeEnv, varFilter]);

  const formattedResponse = useMemo(() => {
    if (!result) return null;
    return tryFormatJsonBody(result);
  }, [result]);

  const displayedResponseText = useMemo(() => {
    if (!result || !formattedResponse) return '';
    return responsePretty && formattedResponse.isFormattedJson
      ? formattedResponse.text
      : result.body;
  }, [result, formattedResponse, responsePretty]);

  const responseHighlightLang = useMemo(() => {
    if (!result) return null;
    return detectResponseHighlightLang(result.contentType, displayedResponseText);
  }, [result, displayedResponseText]);

  const highlightedResponseHtml = useMemo(() => {
    if (!displayedResponseText || responseFilter.trim()) return null;
    if (displayedResponseText.length > MAX_HIGHLIGHT_CHARS) return null;
    if (!responseHighlightLang) return null;
    return highlightedCode(displayedResponseText, responseHighlightLang);
  }, [displayedResponseText, responseHighlightLang, responseFilter]);

  const filteredResponseLines = useMemo(() => {
    const needle = responseFilter.trim().toLowerCase();
    if (!needle || !displayedResponseText) return null;
    const lines = displayedResponseText.split('\n');
    const matches: { lineNumber: number; text: string }[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(needle)) {
        matches.push({ lineNumber: i + 1, text: lines[i] });
      }
    }
    return { matches, totalLines: lines.length };
  }, [displayedResponseText, responseFilter]);

  const filteredResponseHeaders = useMemo(() => {
    if (!result) return [];
    const needle = responseFilter.trim().toLowerCase();
    if (!needle) return result.headers;
    return result.headers.filter(
      (header) =>
        header.key.toLowerCase().includes(needle) || header.value.toLowerCase().includes(needle),
    );
  }, [result, responseFilter]);

  const handleDownloadResponse = () => {
    if (!result) return;
    setExportOpen(false);
    const ext = downloadExtension(result.contentType, formattedResponse?.isFormattedJson ?? false);
    const blob = new Blob([displayedResponseText], {
      type: result.contentType || 'text/plain;charset=utf-8',
    });
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const baseName = (name.trim() || `${method.toLowerCase()}-response`)
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase();
    anchor.href = blobUrl;
    anchor.download = `${baseName}.${ext}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(blobUrl);
    ui.toast(t('Response downloaded', 'Respuesta descargada'), 'ok');
  };

  const envStatus = allMissingVars.length > 0 ? 'warn' : activeEnv ? 'ok' : 'idle';
  const contentTypeBadge = result ? shortContentType(result.contentType) : null;
  const wasRedirected = Boolean(result && result.finalUrl && result.finalUrl !== result.url);

  const requestItem = (item: SavedHttpRequestSummary, depth: number) => (
    <div
      key={item.id}
      className={`http-tree-req${item.id === selectedId ? ' is-active' : ''}`}
    >
      <button
        className="http-tree-req-main"
        type="button"
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => void loadRequest(item.id)}
      >
        <span className={`http-method-pill ${methodClass(item.method)}`}>{item.method}</span>
        <span className="http-tree-req-text">
          <strong>{item.name || item.url}</strong>
          <small className="mono">{item.url}</small>
        </span>
      </button>
      <span className="http-tree-actions">
        <button
          type="button"
          title={t('Duplicate request', 'Duplicar solicitud')}
          onClick={() => void duplicateRequest(item)}
        >
          <Icon name="copy" width={12} height={12} />
        </button>
        <button
          type="button"
          className="is-danger"
          title={t('Delete request', 'Eliminar solicitud')}
          onClick={() => void remove(item)}
        >
          <Icon name="x" width={12} height={12} />
        </button>
      </span>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {folders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id} className="http-tree-folder-group">
              <div
                className={`http-tree-folder${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 6 + depth * 14 }}
              >
                <button
                  className="http-tree-chevron"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={
                    isExpanded
                      ? t('Collapse folder', 'Contraer carpeta')
                      : t('Expand folder', 'Expandir carpeta')
                  }
                >
                  <Icon
                    name={isExpanded ? 'chevron-down' : 'chevron-right'}
                    width={12}
                    height={12}
                  />
                </button>
                <button
                  className="http-tree-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <Icon name="folder" width={13} height={13} />
                  <span>{folder.name}</span>
                </button>
                <span className="http-tree-actions">
                  <button
                    type="button"
                    title={t('New subfolder', 'Nueva subcarpeta')}
                    onClick={() => void createFolder(folder.id)}
                  >
                    <Icon name="plus" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    title={t('Duplicate folder', 'Duplicar carpeta')}
                    onClick={() => void duplicateFolder(folder)}
                  >
                    <Icon name="copy" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    title={t('Rename', 'Renombrar')}
                    onClick={() => void renameFolder(folder)}
                  >
                    <Icon name="edit" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    title={t('Delete', 'Eliminar')}
                    onClick={() => void removeFolder(folder)}
                  >
                    <Icon name="x" width={12} height={12} />
                  </button>
                </span>
              </div>
              {isExpanded && renderTree(folder.id, depth + 1)}
            </div>
          );
        })}
      {saved.filter((item) => item.folderId === parentId).map((item) => requestItem(item, depth))}
    </>
  );

  return (
    <div className={`http-wb${resizing ? ' is-resizing' : ''}`}>
      <header className="http-topbar">
        <div className="http-topbar-left">
          <button
            type="button"
            className={`http-icon-btn${!panelCollapsed ? ' is-active' : ''}`}
            onClick={() => setPanelCollapsed((value) => !value)}
            title={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
            aria-label={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
          >
            <Icon name="sidebar" width={15} height={15} />
          </button>

          <div className="http-env-picker">
            <span
              className={`http-env-dot is-${envStatus}`}
              title={
                envStatus === 'warn'
                  ? t('Missing variables: {vars}', 'Faltan variables: {vars}', {
                      vars: allMissingVars.join(', '),
                    })
                  : envStatus === 'ok'
                    ? t('Environment active', 'Entorno activo')
                    : t('No environment selected', 'Sin entorno seleccionado')
              }
            />
            <span className={`http-env-badge${activeEnv ? ' is-active' : ''}`}>ENV</span>
            <select
              className="http-env-picker-select"
              aria-label={t('HTTP environment', 'Entorno HTTP')}
              value={selectedEnvId ?? ''}
              onChange={(event) => {
                const next = event.target.value ? Number(event.target.value) : null;
                setSelectedEnvId(next);
              }}
            >
              <option value="">{t('No environment', 'Sin entorno')}</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {env.name}
                </option>
              ))}
            </select>
          </div>

          <span className="http-topbar-meta mono">
            {activeEnv
              ? `${activeEnvEnabledVars.length} ${
                  activeEnvEnabledVars.length === 1
                    ? t('variable', 'variable')
                    : t('variables', 'variables')
                }`
              : t('Use {{var}} with an environment', 'Usa {{var}} con un entorno')}
          </span>
        </div>

        <div className="http-topbar-right">
          <span
            className="http-info-pill"
            title={t(
              'The backend resolves environment variables and makes the request. Only http/https, 30 s timeout, and up to 2 MB of response.',
              'El backend resuelve las variables de entorno y realiza la solicitud. Solo http/https, tiempo de espera de 30 s y hasta 2 MB de respuesta.',
            )}
          >
            <Icon name="server" width={11} height={11} />
            <span>30s · 2 MB</span>
          </span>

          <button
            type="button"
            className={`http-icon-btn${splitView ? ' is-active' : ''}`}
            onClick={() => setSplitView((value) => !value)}
            title={
              splitView
                ? t('Switch to stacked layout', 'Cambiar a vista apilada')
                : t('Switch to split layout', 'Cambiar a vista dividida')
            }
            aria-label={
              splitView
                ? t('Switch to stacked layout', 'Cambiar a vista apilada')
                : t('Switch to split layout', 'Cambiar a vista dividida')
            }
          >
            <Icon name="split" width={14} height={14} />
          </button>

          <button
            type="button"
            className="btn btn-sm http-topbar-btn"
            onClick={() => {
              setCurlError(null);
              setCurlOpen(true);
            }}
            title={t(
              'Import a request from a cURL command',
              'Importar una solicitud desde un comando cURL',
            )}
          >
            <Icon name="terminal" width={13} height={13} />
            <span>{t('Import cURL', 'Importar cURL')}</span>
          </button>

          <button
            type="button"
            className="btn btn-sm http-topbar-btn"
            onClick={() => openEnvModal()}
            title={t('Manage HTTP environments', 'Administrar entornos HTTP')}
          >
            <Icon name="layers" width={13} height={13} />
            <span>{t('Environments', 'Entornos')}</span>
          </button>
        </div>
      </header>

      <div className={`http-wb-body${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="http-sidebar">
            <div className="http-sidebar-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'saved'}
                className={`http-sidebar-tab${sidebarTab === 'saved' ? ' is-active' : ''}`}
                onClick={() => setSidebarTab('saved')}
              >
                <span>{t('Saved', 'Guardadas')}</span>
                <span className="http-tab-badge">{saved.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'vars'}
                className={`http-sidebar-tab${sidebarTab === 'vars' ? ' is-active' : ''}`}
                onClick={() => setSidebarTab('vars')}
              >
                <span>{t('Vars', 'Vars')}</span>
                <span className="http-tab-badge">{activeEnvEnabledVars.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === 'history'}
                className={`http-sidebar-tab${sidebarTab === 'history' ? ' is-active' : ''}`}
                onClick={() => setSidebarTab('history')}
              >
                <span>{t('History', 'Historial')}</span>
                {history.length > 0 && (
                  <span className="http-tab-badge">{history.length}</span>
                )}
              </button>
            </div>

            {sidebarTab === 'saved' && (
              <>
                <div className="http-sidebar-actions">
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => newRequest(activeFolderId)}
                  >
                    <Icon name="plus" width={12} height={12} />
                    <span>{t('Request', 'Solicitud')}</span>
                  </button>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => void createFolder(activeFolderId)}
                  >
                    <Icon name="folder" width={12} height={12} />
                    <span>{t('Folder', 'Carpeta')}</span>
                  </button>
                </div>
                <div className="http-sidebar-search">
                  <Icon name="search" width={13} height={13} />
                  <input
                    value={treeFilter}
                    placeholder={t('Filter requests…', 'Filtrar solicitudes…')}
                    onChange={(event) => setTreeFilter(event.target.value)}
                  />
                  {treeFilter && (
                    <button
                      type="button"
                      className="http-input-clear"
                      onClick={() => setTreeFilter('')}
                      aria-label={t('Clear filter', 'Limpiar filtro')}
                    >
                      <Icon name="x" width={11} height={11} />
                    </button>
                  )}
                </div>
                <div className="http-sidebar-scroll">
                  {normalizedFilter ? (
                    filteredSaved.length > 0 ? (
                      filteredSaved.map((item) => requestItem(item, 0))
                    ) : (
                      <p className="http-sidebar-empty">
                        {t('No matching requests.', 'No hay solicitudes coincidentes.')}
                      </p>
                    )
                  ) : (
                    <>
                      {renderTree(null, 0)}
                      {saved.length === 0 && folders.length === 0 && (
                        <p className="http-sidebar-empty">
                          {t('No saved requests yet.', 'Aún no hay solicitudes guardadas.')}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {sidebarTab === 'vars' && (
              <>
                <div className="http-sidebar-actions">
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => openEnvModal()}
                  >
                    <Icon name="edit" width={12} height={12} />
                    <span>
                      {activeEnv
                        ? t('Edit environment', 'Editar entorno')
                        : t('Manage environments', 'Gestionar entornos')}
                    </span>
                  </button>
                </div>
                {activeEnv && (
                  <div className="http-sidebar-search">
                    <Icon name="search" width={13} height={13} />
                    <input
                      value={varFilter}
                      placeholder={t('Filter variables…', 'Filtrar variables…')}
                      onChange={(event) => setVarFilter(event.target.value)}
                    />
                    {varFilter && (
                      <button
                        type="button"
                        className="http-input-clear"
                        onClick={() => setVarFilter('')}
                        aria-label={t('Clear filter', 'Limpiar filtro')}
                      >
                        <Icon name="x" width={11} height={11} />
                      </button>
                    )}
                  </div>
                )}
                <div className="http-sidebar-scroll">
                  {!activeEnv ? (
                    environments.length > 0 ? (
                      <div className="http-env-quicklist">
                        <p className="http-env-quicklist-hint">
                          {t(
                            'Select an environment to inspect and insert variables:',
                            'Selecciona un entorno para inspeccionar e insertar variables:',
                          )}
                        </p>
                        {environments.map((env) => (
                          <button
                            key={env.id}
                            type="button"
                            className="http-env-quick-item"
                            onClick={() => setSelectedEnvId(env.id)}
                          >
                            <Icon name="layers" width={13} height={13} />
                            <strong>{env.name}</strong>
                            <span className="http-tab-badge">{env.variables.length}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="http-sidebar-empty">
                        {t(
                          'Create an environment to reuse {{baseUrl}} and tokens across requests.',
                          'Crea un entorno para reutilizar {{baseUrl}} y tokens entre solicitudes.',
                        )}
                      </p>
                    )
                  ) : filteredEnvVars.length === 0 ? (
                    <p className="http-sidebar-empty">
                      {activeEnv.variables.length === 0
                        ? t('No variables in this environment.', 'No hay variables en este entorno.')
                        : t('No matching variables.', 'No hay variables coincidentes.')}
                    </p>
                  ) : (
                    filteredEnvVars.map((item, idx) => (
                      <div
                        key={`${item.key}-${idx}`}
                        className={`http-var-item${!item.enabled ? ' is-disabled' : ''}`}
                      >
                        <button
                          type="button"
                          className="http-var-main"
                          title={t(
                            'Click to copy {{{{key}}}}',
                            'Haz clic para copiar {{{{key}}}}',
                            { key: item.key },
                          )}
                          onClick={() => void copyText(`{{${item.key}}}`, `{{${item.key}}}`)}
                        >
                          <span className="http-var-head">
                            {item.secret && (
                              <Icon name="lock" width={10} height={10} className="http-var-lock" />
                            )}
                            <strong className="mono">{`{{${item.key}}}`}</strong>
                          </span>
                          <small className="mono">
                            {item.secret ? '••••••••' : item.value || '—'}
                          </small>
                        </button>
                        <button
                          type="button"
                          className="http-var-insert"
                          title={t('Insert into request', 'Insertar en la solicitud')}
                          onClick={() => insertVariableToken(item.key)}
                        >
                          <Icon name="plus" width={12} height={12} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}

            {sidebarTab === 'history' && (
              <>
                {history.length > 0 && (
                  <div className="http-history-head">
                    <span>
                      {t('{count} recent', '{count} recientes', { count: history.length })}
                    </span>
                    <button type="button" className="http-text-btn" onClick={clearHistory}>
                      {t('Clear', 'Limpiar')}
                    </button>
                  </div>
                )}
                <div className="http-sidebar-scroll">
                  {history.length === 0 ? (
                    <p className="http-sidebar-empty">
                      {t(
                        'Sent requests will appear here.',
                        'Las solicitudes enviadas aparecerán aquí.',
                      )}
                    </p>
                  ) : (
                    history.map((entry) => {
                      const tone = entry.status ? statusTone(entry.status) : 'bad';
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          className={`http-history-item${entry.error ? ' is-error' : ''}`}
                          onClick={() => restoreHistoryEntry(entry)}
                        >
                          <div className="http-history-top">
                            <span className={`http-method-pill ${methodClass(entry.method)}`}>
                              {entry.method}
                            </span>
                            <span className="http-history-url mono">{entry.url}</span>
                          </div>
                          <div className="http-history-meta">
                            <span className={`http-history-status is-${tone}`} />
                            <span className="http-history-code mono">
                              {entry.error ? t('Error', 'Error') : entry.status}
                            </span>
                            {entry.environmentName && (
                              <span className="http-history-env">{entry.environmentName}</span>
                            )}
                            {entry.durationMs !== null && (
                              <span className="http-history-stats mono">
                                {entry.durationMs}ms
                              </span>
                            )}
                            <span className="http-history-time">
                              {formatRelativeTime(entry.ranAt, t)}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </aside>
        )}

        <div className={`http-workspace${splitView ? ' is-split' : ''}`}>
          {error && (
            <div className="http-error-banner" role="alert">
              <Icon name="alert-triangle" width={15} height={15} className="http-error-icon" />
              <div className="http-error-content">
                <strong>{t('Request error', 'Error en la solicitud')}</strong>
                <span className="mono">{error}</span>
              </div>
              <button
                type="button"
                className="http-error-dismiss"
                onClick={() => setError(null)}
                aria-label={t('Dismiss', 'Cerrar')}
              >
                <Icon name="x" width={13} height={13} />
              </button>
            </div>
          )}

          <div className={`http-panes${splitView ? ' is-split' : ''}`}>
            <section className="http-request-card">
              <div className="http-request-header">
                <div className="http-req-identity">
                  <input
                    className="http-req-title"
                    value={name}
                    maxLength={200}
                    placeholder={t('Untitled request…', 'Solicitud sin título…')}
                    onChange={(event) => setName(event.target.value)}
                  />
                  {isDirty && (
                    <span
                      className="http-dirty-dot"
                      title={t('Unsaved changes', 'Cambios sin guardar')}
                    />
                  )}
                </div>

                <div className="http-req-controls">
                  <select
                    className="http-folder-picker"
                    value={folderId ?? ''}
                    title={t('Folder', 'Carpeta')}
                    aria-label={t('Folder', 'Carpeta')}
                    onChange={(event) => {
                      const value = event.target.value ? Number(event.target.value) : null;
                      setFolderId(value);
                      setActiveFolderId(value);
                    }}
                  >
                    <option value="">{t('No folder', 'Sin carpeta')}</option>
                    {flattenedFolders.map(({ folder, depth }) => (
                      <option key={folder.id} value={folder.id}>
                        {'— '.repeat(depth)}
                        {folder.name}
                      </option>
                    ))}
                  </select>

                  <button
                    className="btn btn-sm http-tool-btn"
                    type="button"
                    onClick={() => void copyCurl()}
                    disabled={!url.trim()}
                    title={t('Copy request as cURL command', 'Copiar solicitud como comando cURL')}
                  >
                    <Icon name="copy" width={13} height={13} />
                    <span>cURL</span>
                  </button>

                  <button
                    className={`btn btn-sm http-tool-btn${isDirty ? ' is-dirty' : ''}`}
                    type="button"
                    onClick={() => void save()}
                    title={`${
                      selectedId ? t('Save changes', 'Guardar cambios') : t('Save', 'Guardar')
                    } (${MOD_LABEL}S)`}
                  >
                    <Icon name="save" width={13} height={13} />
                    <span>{t('Save', 'Guardar')}</span>
                  </button>
                </div>
              </div>

              <div className="http-url-strip">
                <div className="http-url-group">
                  <select
                    className={`http-method-select ${methodClass(method)}`}
                    aria-label={t('HTTP method', 'Método HTTP')}
                    value={method}
                    onChange={(event) => setMethod(event.target.value)}
                  >
                    {METHODS.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <span className="http-url-divider" aria-hidden="true" />
                  <input
                    className="http-url-input mono"
                    value={url}
                    placeholder="https://api.example.com/endpoint"
                    onChange={(event) => syncUrlAndParams(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                        event.preventDefault();
                        void send();
                      }
                    }}
                  />
                </div>

                <button
                  className="btn btn-primary http-send-btn"
                  type="button"
                  onClick={() => void send()}
                  disabled={sending || !url.trim()}
                >
                  <Icon
                    name={sending ? 'refresh' : 'play'}
                    width={13}
                    height={13}
                    className={sending ? 'sql-spin' : undefined}
                  />
                  <span>{sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')}</span>
                </button>
              </div>

              {urlPreview && (
                <div className="http-resolved-bar">
                  <span className="http-resolved-label">{t('Resolved', 'Resuelto')}</span>
                  <code className="http-resolved-url">{urlPreview.value}</code>
                  {urlPreview.missing.length > 0 && (
                    <button
                      type="button"
                      className="http-missing-pill"
                      onClick={() => openEnvModal()}
                      title={t('Open environments to define missing variables', 'Abrir entornos para definir variables faltantes')}
                    >
                      <Icon name="alert-triangle" width={11} height={11} />
                      <span>
                        {t('Missing:', 'Faltan:')}{' '}
                        {urlPreview.missing.map((v) => `{{${v}}}`).join(', ')}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <div className="http-subtabs-bar">
                <div className="http-subtabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestTab === 'params'}
                    className={`http-subtab${requestTab === 'params' ? ' is-active' : ''}`}
                    onClick={() => setRequestTab('params')}
                  >
                    <span>{t('Params', 'Parámetros')}</span>
                    {activeParamCount > 0 && (
                      <span className="http-tab-badge">{activeParamCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestTab === 'headers'}
                    className={`http-subtab${requestTab === 'headers' ? ' is-active' : ''}`}
                    onClick={() => setRequestTab('headers')}
                  >
                    <span>{t('Headers', 'Cabeceras')}</span>
                    <span className="http-tab-badge">{activeHeaders.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestTab === 'body'}
                    className={`http-subtab${requestTab === 'body' ? ' is-active' : ''}`}
                    onClick={() => setRequestTab('body')}
                  >
                    <span>{t('Body', 'Cuerpo')}</span>
                    {body.trim().length > 0 && <span className="http-subtab-dot" />}
                  </button>
                </div>

                {requestTab === 'body' && (
                  <div className="http-subtab-tools">
                    <select
                      className="http-lang-select"
                      aria-label={t('Body syntax', 'Sintaxis del cuerpo')}
                      value={effectiveBodyLang}
                      onChange={(event) =>
                        setBodyLangOverride(event.target.value as CodeLanguage)
                      }
                    >
                      <option value="json">JSON</option>
                      <option value="text">Text</option>
                      <option value="html">HTML / XML</option>
                      <option value="yaml">YAML</option>
                      <option value="javascript">JavaScript</option>
                    </select>
                    {effectiveBodyLang === 'json' && (
                      <button
                        className="btn btn-sm http-tool-btn"
                        type="button"
                        disabled={!body.trim()}
                        onClick={formatBody}
                      >
                        <Icon name="code" width={12} height={12} />
                        <span>{t('Format', 'Formatear')}</span>
                      </button>
                    )}
                  </div>
                )}

                {requestTab === 'headers' && (
                  <div className="http-subtab-tools">
                    <button
                      className="btn btn-sm http-tool-btn"
                      type="button"
                      onClick={() => setHeaders((current) => [...current, { key: '', value: '' }])}
                    >
                      <Icon name="plus" width={12} height={12} />
                      <span>{t('Header', 'Cabecera')}</span>
                    </button>
                  </div>
                )}

                {requestTab === 'params' && (
                  <div className="http-subtab-tools">
                    <button
                      className="btn btn-sm http-tool-btn"
                      type="button"
                      onClick={() =>
                        setParamRows((current) => [...current, { key: '', value: '' }])
                      }
                    >
                      <Icon name="plus" width={12} height={12} />
                      <span>{t('Param', 'Parámetro')}</span>
                    </button>
                  </div>
                )}
              </div>

              <div
                className="http-request-surface"
                style={splitView ? undefined : { height: requestHeight }}
              >
                {requestTab === 'params' && (
                  <div className="http-kv-wrap">
                    <div className="http-kv-head">
                      <span>{t('Parameter', 'Parámetro')}</span>
                      <span>{t('Value', 'Valor')}</span>
                      <span />
                    </div>
                    {paramRows.map((param, index) => (
                      <div className="http-kv-row" key={index}>
                        <input
                          value={param.key}
                          placeholder={t('page', 'page')}
                          onChange={(event) => updateParamRow(index, 'key', event.target.value)}
                        />
                        <input
                          value={param.value}
                          placeholder={t('Value (supports {{var}})', 'Valor (admite {{var}})')}
                          onChange={(event) => updateParamRow(index, 'value', event.target.value)}
                        />
                        <button
                          className="http-kv-remove"
                          type="button"
                          title={t('Remove parameter', 'Eliminar parámetro')}
                          onClick={() => removeParamRow(index)}
                        >
                          <Icon name="x" width={12} height={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {requestTab === 'headers' && (
                  <div className="http-kv-wrap">
                    <div className="http-kv-head">
                      <span>{t('Header', 'Cabecera')}</span>
                      <span>{t('Value', 'Valor')}</span>
                      <span />
                    </div>
                    {headers.map((header, index) => (
                      <div className="http-kv-row" key={index}>
                        <input
                          value={header.key}
                          placeholder={t('Authorization', 'Authorization')}
                          onChange={(event) => updateHeader(index, 'key', event.target.value)}
                        />
                        <input
                          value={header.value}
                          placeholder={t(
                            'Bearer {{token}}',
                            'Bearer {{token}}',
                          )}
                          onChange={(event) => updateHeader(index, 'value', event.target.value)}
                        />
                        <button
                          className="http-kv-remove"
                          type="button"
                          title={t('Remove header', 'Eliminar cabecera')}
                          onClick={() =>
                            setHeaders((current) =>
                              current.length === 1
                                ? [{ key: '', value: '' }]
                                : current.filter((_, position) => position !== index),
                            )
                          }
                        >
                          <Icon name="x" width={12} height={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {requestTab === 'body' && (
                  <div className="http-body-surface">
                    {(method === 'GET' || method === 'HEAD') && (
                      <div className="http-body-notice">
                        <Icon name="alert-triangle" width={12} height={12} />
                        <span>
                          {t(
                            'GET and HEAD requests do not send a request body.',
                            'Las solicitudes GET y HEAD no envían cuerpo.',
                          )}
                        </span>
                      </div>
                    )}
                    <div className="http-body-editor-fill">
                      <CodeEditor
                        className="http-code-editor"
                        language={effectiveBodyLang}
                        height="100%"
                        value={body}
                        onChange={setBody}
                        onRun={() => void send()}
                        placeholderText={
                          method === 'GET' || method === 'HEAD'
                            ? t('GET and HEAD do not send a body.', 'GET y HEAD no envían cuerpo.')
                            : '{"key": "value"}'
                        }
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="http-request-footer">
                <div className="http-shortcuts">
                  <span className="http-shortcut-item">
                    <kbd className="kbd">{MOD_LABEL}Enter</kbd>
                    <span>{t('Send', 'Enviar')}</span>
                  </span>
                  <span className="http-shortcut-item">
                    <kbd className="kbd">{MOD_LABEL}S</kbd>
                    <span>{t('Save', 'Guardar')}</span>
                  </span>
                </div>

                <div className="http-footer-status">
                  {allMissingVars.length > 0 ? (
                    <button
                      type="button"
                      className="http-missing-pill"
                      onClick={() => openEnvModal()}
                    >
                      <Icon name="alert-triangle" width={11} height={11} />
                      <span>
                        {allMissingVars.length === 1
                          ? t('1 undefined var', '1 variable sin definir')
                          : t('{count} undefined vars', '{count} variables sin definir', {
                              count: allMissingVars.length,
                            })}
                      </span>
                    </button>
                  ) : (
                    <span className="http-footer-meta mono">
                      {activeHeaders.length}{' '}
                      {activeHeaders.length === 1
                        ? t('header', 'cabecera')
                        : t('headers', 'cabeceras')}
                      {body.length > 0 ? ` · ${formatBytes(new Blob([body]).size)}` : ''}
                    </span>
                  )}
                </div>
              </div>
            </section>

            {!splitView && (
              <div
                className="http-resizer"
                role="separator"
                aria-orientation="horizontal"
                aria-label={t('Resize request panel', 'Redimensionar panel de solicitud')}
                title={t(
                  'Drag to resize · Double-click to reset',
                  'Arrastra para redimensionar · Doble clic para restablecer',
                )}
                onMouseDown={startResize}
                onDoubleClick={() => setRequestHeight(DEFAULT_REQUEST_HEIGHT)}
              >
                <span className="http-resizer-grip" />
              </div>
            )}

            <section className="http-response-card">
              <div className="http-response-header">
                <div className="http-response-meta">
                  <h2>{t('Response', 'Respuesta')}</h2>
                  {result && (
                    <>
                      <span className={`http-stat-pill is-${statusTone(result.status)}`}>
                        <span className="http-stat-dot" />
                        <span className="mono">
                          {result.status} {result.statusText}
                        </span>
                      </span>
                      <span className="http-stat-pill mono">{result.durationMs} ms</span>
                      <span className="http-stat-pill mono">{formatBytes(result.size)}</span>
                      {contentTypeBadge && (
                        <span
                          className="http-stat-pill mono"
                          title={result.contentType}
                        >
                          {contentTypeBadge}
                        </span>
                      )}
                      {wasRedirected && (
                        <span
                          className="http-stat-pill is-info"
                          title={t('Redirected to {url}', 'Redirigido a {url}', {
                            url: result.finalUrl,
                          })}
                        >
                          <Icon name="arrow-right" width={11} height={11} />
                          <span>{t('Redirected', 'Redirigido')}</span>
                        </span>
                      )}
                      {result.truncated && (
                        <span className="http-stat-pill is-warn">
                          {t('Truncated (2 MB)', 'Truncado (2 MB)')}
                        </span>
                      )}
                    </>
                  )}
                </div>

                {result && (
                  <div className="http-response-tools">
                    <div className="http-response-search">
                      <Icon name="search" width={13} height={13} />
                      <input
                        value={responseFilter}
                        placeholder={
                          responseTab === 'headers'
                            ? t('Filter headers…', 'Filtrar cabeceras…')
                            : t('Filter lines…', 'Filtrar líneas…')
                        }
                        onChange={(event) => setResponseFilter(event.target.value)}
                      />
                      {responseFilter && (
                        <button
                          type="button"
                          className="http-input-clear"
                          onClick={() => setResponseFilter('')}
                          aria-label={t('Clear filter', 'Limpiar filtro')}
                        >
                          <Icon name="x" width={11} height={11} />
                        </button>
                      )}
                    </div>

                    {responseTab === 'body' && formattedResponse?.isFormattedJson && (
                      <div className="http-segmented">
                        <button
                          type="button"
                          className={responsePretty ? 'is-active' : undefined}
                          onClick={() => setResponsePretty(true)}
                        >
                          {t('Pretty', 'Formateado')}
                        </button>
                        <button
                          type="button"
                          className={!responsePretty ? 'is-active' : undefined}
                          onClick={() => setResponsePretty(false)}
                        >
                          {t('Raw', 'Crudo')}
                        </button>
                      </div>
                    )}

                    {responseTab === 'body' && (
                      <button
                        type="button"
                        className={`http-icon-btn http-icon-btn-sm${responseWrap ? ' is-active' : ''}`}
                        onClick={() => setResponseWrap((value) => !value)}
                        title={
                          responseWrap
                            ? t('Disable line wrap', 'Desactivar ajuste de línea')
                            : t('Wrap lines', 'Ajustar líneas')
                        }
                        aria-label={t('Toggle line wrap', 'Alternar ajuste de línea')}
                      >
                        <Icon name="wrap" width={13} height={13} />
                      </button>
                    )}

                    <div className="http-export-wrap" ref={exportMenuRef}>
                      <button
                        type="button"
                        className="btn btn-sm http-tool-btn"
                        onClick={() => setExportOpen((open) => !open)}
                      >
                        <Icon name="download" width={13} height={13} />
                        <span>{t('Export', 'Exportar')}</span>
                      </button>
                      {exportOpen && (
                        <div className="http-export-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setExportOpen(false);
                              void copyText(
                                displayedResponseText,
                                t('response body', 'cuerpo de la respuesta'),
                              );
                            }}
                          >
                            <Icon name="copy" width={13} height={13} />
                            <span>{t('Copy body', 'Copiar cuerpo')}</span>
                          </button>
                          {formattedResponse?.isFormattedJson && responsePretty && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setExportOpen(false);
                                void copyText(
                                  result.body,
                                  t('raw body', 'cuerpo crudo'),
                                );
                              }}
                            >
                              <Icon name="code" width={13} height={13} />
                              <span>{t('Copy raw', 'Copiar crudo')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setExportOpen(false);
                              const headersObj = Object.fromEntries(
                                result.headers.map((h) => [h.key, h.value]),
                              );
                              void copyText(
                                JSON.stringify(headersObj, null, 2),
                                t('headers', 'cabeceras'),
                              );
                            }}
                          >
                            <Icon name="copy" width={13} height={13} />
                            <span>{t('Copy headers (JSON)', 'Copiar cabeceras (JSON)')}</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={handleDownloadResponse}
                          >
                            <Icon name="download" width={13} height={13} />
                            <span>{t('Download body', 'Descargar cuerpo')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {sending ? (
                <div className="http-response-skeleton">
                  <Skeleton lines={7} height={18} />
                </div>
              ) : result ? (
                <>
                  <div className="http-subtabs-bar">
                    <div className="http-subtabs" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={responseTab === 'body'}
                        className={`http-subtab${responseTab === 'body' ? ' is-active' : ''}`}
                        onClick={() => setResponseTab('body')}
                      >
                        <span>{t('Body', 'Cuerpo')}</span>
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={responseTab === 'headers'}
                        className={`http-subtab${responseTab === 'headers' ? ' is-active' : ''}`}
                        onClick={() => setResponseTab('headers')}
                      >
                        <span>{t('Headers', 'Cabeceras')}</span>
                        <span className="http-tab-badge">{result.headers.length}</span>
                      </button>
                    </div>

                    {responseTab === 'body' && filteredResponseLines && (
                      <span className="http-filter-count mono">
                        {filteredResponseLines.matches.length} / {filteredResponseLines.totalLines}{' '}
                        {t('lines', 'líneas')}
                      </span>
                    )}
                    {responseTab === 'headers' && responseFilter.trim() && (
                      <span className="http-filter-count mono">
                        {filteredResponseHeaders.length} / {result.headers.length}
                      </span>
                    )}
                  </div>

                  {responseTab === 'body' ? (
                    <div className="http-response-content">
                      {!displayedResponseText ? (
                        <p className="http-grid-empty">
                          {t('Empty response body.', 'Cuerpo de respuesta vacío.')}
                        </p>
                      ) : filteredResponseLines ? (
                        filteredResponseLines.matches.length === 0 ? (
                          <div className="http-grid-empty">
                            <span>
                              {t(
                                'No lines match "{query}".',
                                'Ninguna línea coincide con "{query}".',
                                { query: responseFilter },
                              )}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setResponseFilter('')}
                            >
                              {t('Clear filter', 'Limpiar filtro')}
                            </button>
                          </div>
                        ) : (
                          <div className={`http-filtered-lines${responseWrap ? ' is-wrap' : ''}`}>
                            {filteredResponseLines.matches.map((line) => (
                              <div className="http-filtered-line" key={line.lineNumber}>
                                <span className="http-line-num mono">{line.lineNumber}</span>
                                <code className="http-line-text">{line.text}</code>
                              </div>
                            ))}
                          </div>
                        )
                      ) : highlightedResponseHtml ? (
                        <pre
                          className={`http-wb-body-code${responseWrap ? ' is-wrap' : ''}`}
                        >
                          <code
                            dangerouslySetInnerHTML={{ __html: highlightedResponseHtml }}
                          />
                        </pre>
                      ) : (
                        <pre className={`http-wb-body-code${responseWrap ? ' is-wrap' : ''}`}>
                          {displayedResponseText}
                        </pre>
                      )}
                    </div>
                  ) : (
                    <div className="http-headers-grid-wrap">
                      {filteredResponseHeaders.length === 0 ? (
                        <div className="http-grid-empty">
                          <span>
                            {responseFilter.trim()
                              ? t(
                                  'No headers match "{query}".',
                                  'Ninguna cabecera coincide con "{query}".',
                                  { query: responseFilter },
                                )
                              : t('No response headers.', 'Sin cabeceras de respuesta.')}
                          </span>
                          {responseFilter.trim() && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setResponseFilter('')}
                            >
                              {t('Clear filter', 'Limpiar filtro')}
                            </button>
                          )}
                        </div>
                      ) : (
                        <table className="http-headers-grid">
                          <thead>
                            <tr>
                              <th>{t('Header', 'Cabecera')}</th>
                              <th>{t('Value', 'Valor')}</th>
                              <th className="http-headers-grid-act" />
                            </tr>
                          </thead>
                          <tbody>
                            {filteredResponseHeaders.map((header, idx) => (
                              <tr key={`${header.key}-${idx}`}>
                                <td className="http-header-key mono">{header.key}</td>
                                <td className="http-header-val mono">{header.value}</td>
                                <td className="http-headers-grid-act">
                                  <button
                                    type="button"
                                    className="http-row-copy-btn"
                                    title={t('Copy value', 'Copiar valor')}
                                    aria-label={t('Copy value', 'Copiar valor')}
                                    onClick={() =>
                                      void copyText(header.value, `"${header.key}"`)
                                    }
                                  >
                                    <Icon name="copy" width={12} height={12} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="http-response-empty">
                  <EmptyState
                    icon="http"
                    title={t('Ready to send', 'Listo para enviar')}
                    description={t(
                      'Enter a URL and press {shortcut}, import a cURL command, or pick a saved request from the explorer.',
                      'Introduce una URL y pulsa {shortcut}, importa un comando cURL o elige una solicitud guardada del explorador.',
                      { shortcut: `${MOD_LABEL}Enter` },
                    )}
                  />
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {envModalOpen && (
        <div className="modal-backdrop" onMouseDown={() => setEnvModalOpen(false)}>
          <div
            className="move-dialog env-dialog"
            role="dialog"
            aria-modal="true"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('HTTP Environments', 'Entornos HTTP')}</strong>
                <span className="muted">
                  {t('Use ', 'Usa ')}
                  <code>{'{{variable}}'}</code>
                  {t(
                    ' in URL, headers, or body.',
                    ' en la URL, las cabeceras o el cuerpo.',
                  )}
                </span>
              </div>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => setEnvModalOpen(false)}
              >
                {t('Close', 'Cerrar')}
              </button>
            </div>

            <div className="env-dialog-content">
              <aside className="env-sidebar">
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => {
                    setEnvForm({ id: null, name: '', variables: [{ ...emptyEnvRow }] });
                    setEnvError(null);
                  }}
                >
                  {t('+ Environment', '+ Entorno')}
                </button>
                <div className="env-list">
                  {environments.map((env) => (
                    <div
                      key={env.id}
                      className={`http-saved${envForm?.id === env.id ? ' is-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="http-saved-main"
                        onClick={() => {
                          setEnvForm({
                            id: env.id,
                            name: env.name,
                            variables:
                              env.variables.length > 0
                                ? env.variables.map((v) => ({ ...v }))
                                : [{ ...emptyEnvRow }],
                          });
                          setEnvError(null);
                        }}
                      >
                        <span className="http-saved-text">
                          <strong>{env.name}</strong>
                          <small>
                            {env.variables.length === 1
                              ? t('1 var', '1 variable')
                              : t('{count} vars', '{count} variables', {
                                  count: env.variables.length,
                                })}
                          </small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="http-saved-delete"
                        title={t('Delete environment', 'Eliminar entorno')}
                        onClick={() => void removeEnvironment(env)}
                      >
                        <Icon name="x" width={12} height={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </aside>

              {envForm && (
                <form
                  className="env-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveEnvironment();
                  }}
                >
                  <label className="field">
                    <span>{t('Environment name', 'Nombre del entorno')}</span>
                    <input
                      required
                      maxLength={80}
                      value={envForm.name}
                      placeholder={t('local / staging / prod', 'local / staging / prod')}
                      onChange={(event) =>
                        setEnvForm({ ...envForm, name: event.target.value })
                      }
                    />
                  </label>

                  <div className="env-vars">
                    <div className="env-var-head">
                      <span>{t('On', 'Activo')}</span>
                      <span>{t('Variable', 'Variable')}</span>
                      <span>{t('Value', 'Valor')}</span>
                      <span>{t('Secret', 'Secreto')}</span>
                      <span />
                    </div>
                    {envForm.variables.map((item, idx) => (
                      <div className="env-var-row" key={idx}>
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          title={t('Enabled', 'Activado')}
                          onChange={(event) =>
                            setEnvForm({
                              ...envForm,
                              variables: envForm.variables.map((v, i) =>
                                i === idx ? { ...v, enabled: event.target.checked } : v,
                              ),
                            })
                          }
                        />
                        <input
                          value={item.key}
                          placeholder="baseUrl"
                          onChange={(event) =>
                            setEnvForm({
                              ...envForm,
                              variables: envForm.variables.map((v, i) =>
                                i === idx ? { ...v, key: event.target.value } : v,
                              ),
                            })
                          }
                        />
                        <input
                          type={item.secret ? 'password' : 'text'}
                          value={item.value}
                          placeholder="https://api.example.com"
                          onChange={(event) =>
                            setEnvForm({
                              ...envForm,
                              variables: envForm.variables.map((v, i) =>
                                i === idx ? { ...v, value: event.target.value } : v,
                              ),
                            })
                          }
                        />
                        <input
                          type="checkbox"
                          checked={item.secret}
                          title={t('Mask in UI preview', 'Ocultar en la vista previa')}
                          onChange={(event) =>
                            setEnvForm({
                              ...envForm,
                              variables: envForm.variables.map((v, i) =>
                                i === idx ? { ...v, secret: event.target.checked } : v,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          className="http-header-remove"
                          title={t('Remove variable', 'Eliminar variable')}
                          onClick={() =>
                            setEnvForm({
                              ...envForm,
                              variables:
                                envForm.variables.length === 1
                                  ? [{ ...emptyEnvRow }]
                                  : envForm.variables.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          <Icon name="x" width={12} height={12} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        setEnvForm({
                          ...envForm,
                          variables: [...envForm.variables, { ...emptyEnvRow }],
                        })
                      }
                    >
                      {t('+ Variable', '+ Variable')}
                    </button>
                  </div>

                  {envError && <div className="alert">{envError}</div>}

                  <div className="move-dialog-actions">
                    <button
                      className="btn btn-primary"
                      type="submit"
                      disabled={savingEnv}
                    >
                      {savingEnv
                        ? t('Saving…', 'Guardando…')
                        : envForm.id
                          ? t('Save environment', 'Guardar entorno')
                          : t('Create environment', 'Crear entorno')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {curlOpen && (
        <div className="modal-backdrop" onMouseDown={() => setCurlOpen(false)}>
          <div
            className="move-dialog curl-import-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('Import cURL', 'Importar cURL')}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="move-dialog-head">
              <div className="move-dialog-title">
                <strong>{t('Import cURL', 'Importar cURL')}</strong>
                <span className="muted">
                  {t(
                    'Paste a curl command to load it into the editor.',
                    'Pega un comando curl para cargarlo en el editor.',
                  )}
                </span>
              </div>
            </header>
            <div className="move-dialog-body">
              <textarea
                className="curl-import-input"
                autoFocus
                value={curlInput}
                placeholder={`curl 'https://api.example.com/users' \\\n  -H 'Accept: application/json' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name":"Ada"}'`}
                onChange={(event) => {
                  setCurlInput(event.target.value);
                  setCurlError(null);
                }}
                onKeyDown={(event) => {
                  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                    event.preventDefault();
                    importCurl();
                  }
                }}
              />
              {curlError && <div className="alert mt">{curlError}</div>}
            </div>
            <footer className="move-dialog-footer">
              <span className="muted">
                {t(
                  'Supports -X, -H, -d, --json, -u, -b, --url and line continuations.',
                  'Admite -X, -H, -d, --json, -u, -b, --url y continuaciones de línea.',
                )}
              </span>
              <div className="curl-import-actions">
                <button className="btn" type="button" onClick={() => setCurlOpen(false)}>
                  {t('Cancel', 'Cancelar')}
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!curlInput.trim()}
                  onClick={importCurl}
                >
                  {t('Import', 'Importar')}
                </button>
              </div>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
