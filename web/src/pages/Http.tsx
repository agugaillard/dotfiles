import { useEffect, useMemo, useState } from 'react';
import { profileStorageKey } from '../lib/profile';
import { useI18n } from '../lib/i18n';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import CodeEditor from '../CodeEditor';
import { parseCurlCommand } from '../lib/curl';
import { useUI } from '../ui';
import {
  api,
  type HttpEnvironment,
  type HttpEnvVariable,
  type HttpFolder,
  type HttpHeader,
  type HttpSendResult,
  type SavedHttpRequestSummary,
} from '../lib/api';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const DRAFT_KEY = profileStorageKey('xj-http-draft');
const ENV_KEY = profileStorageKey('xj-http-env-id');
const SPLIT_KEY = profileStorageKey('xj-http-split');
const TEMPLATE_RE = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

type StoredDraft = {
  name: string;
  method: string;
  url: string;
  headers: HttpHeader[];
  body: string;
  folderId: number | null;
  selectedId: number | null;
  result: HttpSendResult | null;
  requestTab: 'headers' | 'body';
  responseTab: 'body' | 'headers';
};

function readDraft(): StoredDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<StoredDraft>;
    if (!data || typeof data !== 'object') return null;
    return {
      name: typeof data.name === 'string' ? data.name : '',
      method: typeof data.method === 'string' && METHODS.includes(data.method) ? data.method : 'GET',
      url: typeof data.url === 'string' ? data.url : '',
      headers:
        Array.isArray(data.headers) && data.headers.length > 0
          ? data.headers
              .filter(
                (header): header is HttpHeader =>
                  Boolean(header) && typeof header.key === 'string' && typeof header.value === 'string',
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
      requestTab: data.requestTab === 'body' ? 'body' : 'headers',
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

const METHOD_TONE: Record<string, string> = {
  GET: 'ok',
  POST: 'warn',
  PUT: 'warn',
  PATCH: 'warn',
  DELETE: 'bad',
};

function responseTone(status: number): string {
  if (status >= 200 && status < 300) return 'ok';
  if (status >= 300 && status < 400) return 'warn';
  return 'bad';
}

function prettyBody(result: HttpSendResult): string {
  if (/json/i.test(result.contentType)) {
    try {
      return JSON.stringify(JSON.parse(result.body), null, 2);
    } catch {
      return result.body;
    }
  }
  return result.body;
}

function indent(depth: number): number {
  return 8 + depth * 14;
}

type EnvEditorState = {
  id: number | null;
  name: string;
  variables: HttpEnvVariable[];
};

const emptyEnvRow: HttpEnvVariable = { key: '', value: '', enabled: true, secret: false };

export default function Http() {
  const ui = useUI();
  const { t } = useI18n();
  const [searchParams] = useSearchParams();
  const requestParam = searchParams.get('request');
  const [initialDraft] = useState<StoredDraft | null>(readDraft);
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(profileStorageKey('xj-http-panel-collapsed')) === '1';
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
  const [treeFilter, setTreeFilter] = useState('');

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
  const [folderId, setFolderId] = useState<number | null>(initialDraft?.folderId ?? null);
  const [name, setName] = useState(initialDraft?.name ?? '');
  const [method, setMethod] = useState(initialDraft?.method ?? 'GET');
  const [url, setUrl] = useState(initialDraft?.url ?? '');
  const [headers, setHeaders] = useState<HttpHeader[]>(
    initialDraft?.headers ?? [{ key: '', value: '' }],
  );
  const [body, setBody] = useState(initialDraft?.body ?? '');
  const [requestTab, setRequestTab] = useState<'headers' | 'body'>(
    initialDraft?.requestTab ?? 'headers',
  );
  const [responseTab, setResponseTab] = useState<'body' | 'headers'>(
    initialDraft?.responseTab ?? 'body',
  );
  const [result, setResult] = useState<HttpSendResult | null>(initialDraft?.result ?? null);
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

  const urlPreview = useMemo(() => {
    if (!url.includes('{{')) return null;
    return resolveTemplate(url, activeEnv, true);
  }, [url, activeEnv]);

  const newRequest = (targetFolder: number | null = activeFolderId) => {
    setSelectedId(null);
    setName('');
    setMethod('GET');
    setUrl('');
    setHeaders([{ key: '', value: '' }]);
    setBody('');
    setFolderId(targetFolder);
    setActiveFolderId(targetFolder);
    setRequestTab('headers');
    setResult(null);
    setError(null);
  };

  const loadRequest = async (id: number) => {
    const data = await api.http.requests.get(id);
    setSelectedId(data.id);
    setName(data.name);
    setMethod(data.method);
    setUrl(data.url);
    setHeaders(data.headers.length > 0 ? data.headers : [{ key: '', value: '' }]);
    setBody(data.body);
    setFolderId(data.folderId);
    setActiveFolderId(data.folderId);
    setRequestTab(data.body ? 'body' : 'headers');
    setResponseTab('body');
    setResult(null);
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
        }
        if (alive) setInitialized(true);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(err instanceof Error ? err.message : t('Could not load requests', 'No se pudieron cargar las solicitudes'));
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
    if (!curlOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCurlOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [curlOpen]);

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

  useEffect(() => {
    try {
      localStorage.setItem(profileStorageKey('xj-http-panel-collapsed'), panelCollapsed ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [panelCollapsed]);

  const activeHeaders = headers.filter((header) => header.key.trim());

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

  const copyBody = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(prettyBody(result));
      ui.toast(t('Response copied', 'Respuesta copiada'), 'ok');
    } catch {
      ui.toast(t('Could not copy response', 'No se pudo copiar la respuesta'), 'danger');
    }
  };

  const importCurl = () => {
    try {
      const parsed = parseCurlCommand(curlInput);
      setSelectedId(null);
      setName('');
      setMethod(parsed.method);
      setUrl(parsed.url);
      setHeaders(parsed.headers.length > 0 ? parsed.headers : [{ key: '', value: '' }]);
      setBody(parsed.body);
      setRequestTab(parsed.body ? 'body' : 'headers');
      setResult(null);
      setError(null);
      setCurlError(null);
      setCurlOpen(false);
      setCurlInput('');
      ui.toast(t('cURL imported', 'cURL importado'), 'ok');
    } catch (err) {
      setCurlError(err instanceof Error ? err.message : t('Could not parse the cURL command', 'No se pudo analizar el comando cURL'));
    }
  };

  const copyCurl = async () => {
    if (!url.trim()) {
      setError(t('Enter a URL before exporting to cURL.', 'Introduce una URL antes de exportar a cURL.'));
      return;
    }
    const command = buildCurlCommand(method, url, activeHeaders, body, activeEnv);
    try {
      await navigator.clipboard.writeText(command);
      ui.toast(t('cURL command copied', 'Comando cURL copiado'), 'ok');
      setError(null);
    } catch {
      setError(t('Could not copy cURL command to clipboard.', 'No se pudo copiar el comando cURL al portapapeles.'));
    }
  };

  const payload = () => ({
    name: name.trim(),
    method,
    url: url.trim(),
    headers: activeHeaders,
    body,
    folderId,
  });

  const send = async () => {
    if (!url.trim()) {
      setError(t('Enter a URL.', 'Introduce una URL.'));
      return;
    }
    setSending(true);
    setError(null);
    try {
      setResult(
        await api.http.send({
          method,
          url: url.trim(),
          headers: activeHeaders,
          body,
          environmentId: selectedEnvId,
        }),
      );
      setResponseTab('body');
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : t('Could not send the request', 'No se pudo enviar la solicitud'));
    } finally {
      setSending(false);
    }
  };

  const save = async () => {
    if (!url.trim()) {
      setError(t('Enter a URL before saving.', 'Introduce una URL antes de guardar.'));
      return;
    }
    try {
      const data = selectedId
        ? await api.http.requests.update(selectedId, payload())
        : await api.http.requests.create(payload());
      setSelectedId(data.id);
      setName(data.name);
      setFolderId(data.folderId);
      setActiveFolderId(data.folderId);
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
      setError(err instanceof Error ? err.message : t('Could not save the request', 'No se pudo guardar la solicitud'));
    }
  };

  const openEnvModal = () => {
    setEnvModalOpen(true);
    setEnvError(null);
    if (activeEnv) {
      setEnvForm({
        id: activeEnv.id,
        name: activeEnv.name,
        variables:
          activeEnv.variables.length > 0 ? activeEnv.variables : [{ ...emptyEnvRow }],
      });
    } else if (environments[0]) {
      const first = environments[0];
      setEnvForm({
        id: first.id,
        name: first.name,
        variables: first.variables.length > 0 ? first.variables : [{ ...emptyEnvRow }],
      });
    } else {
      setEnvForm({ id: null, name: t('Local', 'Local'), variables: [{ ...emptyEnvRow }] });
    }
  };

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
        variables:
          savedEnv.variables.length > 0 ? savedEnv.variables : [{ ...emptyEnvRow }],
      });
      ui.toast(t('Environment "{name}" saved', 'Entorno "{name}" guardado', { name: savedEnv.name }), 'ok');
    } catch (err) {
      setEnvError(err instanceof Error ? err.message : t('Could not save environment', 'No se pudo guardar el entorno'));
    } finally {
      setSavingEnv(false);
    }
  };

  const removeEnvironment = async (env: HttpEnvironment) => {
    const ok = await ui.confirm({
      title: t('Delete environment', 'Eliminar entorno'),
      message: t('Delete "{name}" and all its variables?', '¿Eliminar "{name}" y todas sus variables?', { name: env.name }),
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
      setEnvError(err instanceof Error ? err.message : t('Could not delete environment', 'No se pudo eliminar el entorno'));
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
      ui.toast(t('Folder "{name}" created', 'Carpeta "{name}" creada', { name: folder.name }), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not create the folder', 'No se pudo crear la carpeta'));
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
      setError(err instanceof Error ? err.message : t('Could not rename the folder', 'No se pudo renombrar la carpeta'));
    }
  };

  const removeFolder = async (folder: HttpFolder) => {
    const ok = await ui.confirm({
      title: t('Delete folder', 'Eliminar carpeta'),
      message: t('Delete "{name}" and all its requests?', '¿Eliminar "{name}" y todas sus solicitudes?', { name: folder.name }),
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
      setError(err instanceof Error ? err.message : t('Could not delete the folder', 'No se pudo eliminar la carpeta'));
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
      setError(err instanceof Error ? err.message : t('Could not duplicate the request', 'No se pudo duplicar la solicitud'));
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
      setError(err instanceof Error ? err.message : t('Could not duplicate the folder', 'No se pudo duplicar la carpeta'));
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
      setError(err instanceof Error ? err.message : t('Could not delete the request', 'No se pudo eliminar la solicitud'));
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

  const flattenedFolders = (() => {
    const list: { folder: HttpFolder; depth: number }[] = [];
    const walk = (parentId: number | null, depth: number) => {
      for (const folder of folders.filter((item) => item.parentId === parentId)) {
        list.push({ folder, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return list;
  })();

  const normalizedFilter = treeFilter.trim().toLowerCase();
  const filteredSaved = useMemo(() => {
    if (!normalizedFilter) return saved;
    return saved.filter((item) =>
      `${item.method} ${item.name} ${item.url}`.toLowerCase().includes(normalizedFilter),
    );
  }, [saved, normalizedFilter]);

  const requestItem = (item: SavedHttpRequestSummary, depth: number) => (
    <div
      key={item.id}
      className={`http-saved${item.id === selectedId ? ' is-active' : ''}`}
    >
      <button
        className="http-saved-main"
        type="button"
        style={{ paddingLeft: indent(depth) }}
        onClick={() => void loadRequest(item.id)}
      >
        <span className={`badge badge-${METHOD_TONE[item.method] ?? 'neutral'} http-method-badge`}>
          {item.method}
        </span>
        <span className="http-saved-text">
          <strong>{item.name}</strong>
          <small>{item.url}</small>
        </span>
      </button>
      <button
        className="http-saved-duplicate"
        type="button"
        title={t('Duplicate request', 'Duplicar solicitud')}
        onClick={() => void duplicateRequest(item)}
      >
        <Icon name="copy" width={13} height={13} />
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title={t('Delete request', 'Eliminar solicitud')}
        onClick={() => void remove(item)}
      >
        <Icon name="x" width={13} height={13} />
      </button>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {folders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id}>
              <div
                className={`http-folder-row${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 4 + depth * 14 }}
              >
                <button
                  className="http-folder-toggle"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={isExpanded ? t('Collapse folder', 'Contraer carpeta') : t('Expand folder', 'Expandir carpeta')}
                >
                  <Icon name={isExpanded ? 'chevron-down' : 'chevron-right'} width={12} height={12} />
                </button>
                <button
                  className="http-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <Icon name="folder" width={14} height={14} />
                  <span>{folder.name}</span>
                </button>
                <span className="http-folder-actions">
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
                  <button type="button" title={t('Rename', 'Renombrar')} onClick={() => void renameFolder(folder)}>
                    <Icon name="edit" width={12} height={12} />
                  </button>
                  <button type="button" title={t('Delete', 'Eliminar')} onClick={() => void removeFolder(folder)}>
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
    <div className="http-page">
      <PageHeader
        icon="http"
        title="HTTP"
        subtitle={t('Send requests, use {{variables}} per environment, and import/export cURL.', 'Envía solicitudes, usa {{variables}} por entorno e importa/exporta cURL.')}
        actions={
          <>
            <select
              className="http-env-select"
              aria-label={t('HTTP environment', 'Entorno HTTP')}
              title={t('Active environment', 'Entorno activo')}
              value={selectedEnvId ?? ''}
              onChange={(event) => {
                const value = event.target.value ? Number(event.target.value) : null;
                setSelectedEnvId(value);
              }}
            >
              <option value="">{t('No environment', 'Sin entorno')}</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  {t('Env: {name} ({count})', 'Entorno: {name} ({count})', {
                    name: env.name,
                    count: env.variables.filter((v) => v.enabled).length,
                  })}
                </option>
              ))}
            </select>
            <button className="btn" type="button" onClick={openEnvModal}>
              {t('Environments', 'Entornos')}
            </button>
            <button
              className={`btn btn-icon-label http-split-toggle${splitView ? ' is-active' : ''}`}
              type="button"
              title={splitView ? t('Switch to stacked layout', 'Cambiar a diseño apilado') : t('Switch to side-by-side split layout', 'Cambiar a diseño dividido en paralelo')}
              onClick={() => setSplitView((value) => !value)}
            >
              <Icon name="split" width={14} height={14} />
              <span>{splitView ? t('Stacked', 'Apilado') : t('Split', 'Dividido')}</span>
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? t('Show panel', 'Mostrar panel') : t('Hide panel', 'Ocultar panel')}
            </button>
          </>
        }
      />

      <div className={`http-layout${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="http-list">
            <div className="http-list-head">
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => newRequest(activeFolderId)}
              >
                {t('+ Request', '+ Solicitud')}
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => void createFolder(activeFolderId)}
              >
                {t('+ Folder', '+ Carpeta')}
              </button>
            </div>
            <div className="tree-filter-wrap">
              <Icon name="search" width={13} height={13} className="tree-filter-icon" />
              <input
                className="tree-filter-input"
                value={treeFilter}
                placeholder={t('Filter requests…', 'Filtrar solicitudes…')}
                onChange={(event) => setTreeFilter(event.target.value)}
              />
            </div>
            <div className="http-saved-list">
              {normalizedFilter ? (
                filteredSaved.length > 0 ? (
                  filteredSaved.map((item) => requestItem(item, 0))
                ) : (
                  <p className="http-empty">{t('No matching requests.', 'No hay solicitudes coincidentes.')}</p>
                )
              ) : (
                <>
                  {renderTree(null, 0)}
                  {saved.length === 0 && folders.length === 0 && (
                    <p className="http-empty">{t('No saved requests.', 'No hay solicitudes guardadas.')}</p>
                  )}
                </>
              )}
            </div>
          </aside>
        )}

        <div className="http-main">
          {error && <div className="alert">{error}</div>}

          <div className={`http-workbench${splitView ? ' is-split' : ''}`}>
            <section className="http-card">
              <div className="http-url-row">
                <select
                  className="http-method"
                  value={method}
                  onChange={(event) => setMethod(event.target.value)}
                >
                  {METHODS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <input
                  className="http-url"
                  value={url}
                  placeholder={t('https://api.example.com/endpoint or {{baseUrl}}/endpoint', 'https://api.example.com/endpoint o {{baseUrl}}/endpoint')}
                  onChange={(event) => setUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => void send()}
                  disabled={sending}
                >
                  {sending ? t('Sending…', 'Enviando…') : t('Send', 'Enviar')}
                </button>
              </div>

              {urlPreview && (
                <div className="http-env-preview">
                  <span className="dim">{t('Resolved:', 'Resuelto:')}</span>
                  <code>{urlPreview.value}</code>
                  {urlPreview.missing.length > 0 && (
                    <span className="http-env-warn">
                      {t('Missing:', 'Faltan:')} {urlPreview.missing.map((v) => `{{${v}}}`).join(', ')}
                    </span>
                  )}
                </div>
              )}

              <div className="http-name-row">
                <input
                  className="http-name"
                  value={name}
                  maxLength={200}
                  placeholder={t('Name to save', 'Nombre para guardar')}
                  onChange={(event) => setName(event.target.value)}
                />
                <select
                  className="http-folder-select"
                  value={folderId ?? ''}
                  title={t('Folder', 'Carpeta')}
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
                  className="btn btn-sm"
                  type="button"
                  title={t('Import a request from a cURL command', 'Importar una solicitud desde un comando cURL')}
                  onClick={() => {
                    setCurlError(null);
                    setCurlOpen(true);
                  }}
                >
                  {t('Import cURL', 'Importar cURL')}
                </button>
                <button
                  className="btn btn-sm"
                  type="button"
                  title={t('Copy request as cURL command', 'Copiar solicitud como comando cURL')}
                  onClick={() => void copyCurl()}
                >
                  {t('Copy cURL', 'Copiar cURL')}
                </button>
                <button className="btn btn-sm" type="button" onClick={() => void save()}>
                  {selectedId ? t('Save changes', 'Guardar cambios') : t('Save', 'Guardar')}
                </button>
              </div>

              <div className="tabs http-tabs">
                <button
                  className={`tab${requestTab === 'headers' ? ' is-active' : ''}`}
                  type="button"
                  onClick={() => setRequestTab('headers')}
                >
                  {t('Headers', 'Cabeceras')}
                  <span className="tab-count">{activeHeaders.length}</span>
                </button>
                <button
                  className={`tab${requestTab === 'body' ? ' is-active' : ''}`}
                  type="button"
                  onClick={() => setRequestTab('body')}
                >
                  {t('Body', 'Cuerpo')}
                </button>
              </div>

              {requestTab === 'headers' ? (
                <div className="http-headers">
                  {headers.map((header, index) => (
                    <div className="http-header-row" key={index}>
                      <input
                        value={header.key}
                        placeholder={t('Header', 'Cabecera')}
                        onChange={(event) => updateHeader(index, 'key', event.target.value)}
                      />
                      <input
                        value={header.value}
                        placeholder={t('Value (supports {{var}})', 'Valor (admite {{var}})')}
                        onChange={(event) => updateHeader(index, 'value', event.target.value)}
                      />
                      <button
                        className="http-header-remove"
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
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => setHeaders((current) => [...current, { key: '', value: '' }])}
                  >
                    {t('+ Header', '+ Cabecera')}
                  </button>
                </div>
              ) : (
                <>
                  <div className="http-body-toolbar">
                    <span className="sql-hint">
                      {t('Supports {{var}} interpolation · Ctrl+Enter to send', 'Admite interpolación de {{var}} · Ctrl+Enter para enviar')}
                    </span>
                    <button className="btn btn-sm" type="button" onClick={formatBody}>
                      {t('Format JSON', 'Formatear JSON')}
                    </button>
                  </div>
                  <CodeEditor
                    language="json"
                    height={splitView ? '280px' : '200px'}
                    value={body}
                    onChange={setBody}
                    onRun={() => void send()}
                    placeholderText={
                      method === 'GET' || method === 'HEAD'
                        ? t('GET and HEAD do not send a body.', 'GET y HEAD no envían cuerpo.')
                        : '{"key": "value"}'
                    }
                  />
                </>
              )}
            </section>

            <section className="http-card http-response">
              <div className="http-response-head">
                <h2>{t('Response', 'Respuesta')}</h2>
                {result && (
                  <div className="http-response-meta">
                    <span className={`badge badge-${responseTone(result.status)}`}>
                      {result.status} {result.statusText}
                    </span>
                    <span>{result.durationMs} ms</span>
                    <span>{result.size} bytes</span>
                    <button className="btn btn-sm" type="button" onClick={() => void copyBody()}>
                      {t('Copy', 'Copiar')}
                    </button>
                  </div>
                )}
              </div>

              {sending ? (
                <div className="mt">
                  <Skeleton lines={6} height={16} />
                </div>
              ) : result ? (
                <>
                  <div className="tabs http-tabs">
                    <button
                      className={`tab${responseTab === 'body' ? ' is-active' : ''}`}
                      type="button"
                      onClick={() => setResponseTab('body')}
                    >
                      {t('Body', 'Cuerpo')}
                    </button>
                    <button
                      className={`tab${responseTab === 'headers' ? ' is-active' : ''}`}
                      type="button"
                      onClick={() => setResponseTab('headers')}
                    >
                      {t('Headers', 'Cabeceras')}
                      <span className="tab-count">{result.headers.length}</span>
                    </button>
                  </div>

                  {responseTab === 'body' ? (
                    <>
                      {result.truncated && <p className="sql-hint">{t('Response truncated to 2 MB.', 'Respuesta truncada a 2 MB.')}</p>}
                      <pre className="http-response-body">{prettyBody(result)}</pre>
                    </>
                  ) : (
                    <div className="http-response-headers">
                      {result.headers.map((header) => (
                        <div key={`${header.key}-${header.value}`}>
                          <span>{header.key}</span>
                          <code>{header.value}</code>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <EmptyState
                  icon="http"
                  title={t('No response yet', 'Aún no hay respuesta')}
                  description={t('Send a request to inspect status, headers, and formatted body.', 'Envía una solicitud para inspeccionar el estado, las cabeceras y el cuerpo formateado.')}
                />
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
                  {t('Use ', 'Usa ')}<code>{'{{variable}}'}</code>{t(' in URL, headers, or body.', ' en la URL, las cabeceras o el cuerpo.')}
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
                                ? env.variables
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
                              : t('{count} vars', '{count} variables', { count: env.variables.length })}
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
                <span className="muted">{t('Paste a curl command to load it into the editor.', 'Pega un comando curl para cargarlo en el editor.')}</span>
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
                {t('Supports -X, -H, -d, --json, -u, -b, --url and line continuations.', 'Admite -X, -H, -d, --json, -u, -b, --url y continuaciones de línea.')}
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

      <p className="terminal-hint">
        {t('The backend resolves environment variables and makes the request. Only http/https, 30 s timeout, and up to 2 MB of response.', 'El backend resuelve las variables de entorno y realiza la solicitud. Solo http/https, tiempo de espera de 30 s y hasta 2 MB de respuesta.')}
      </p>
    </div>
  );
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
