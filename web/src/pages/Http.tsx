import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components';
import { Icon } from '../icons';
import CodeEditor from '../CodeEditor';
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

const DRAFT_KEY = 'xj-http-draft';
const ENV_KEY = 'xj-http-env-id';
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
  const [searchParams] = useSearchParams();
  const requestParam = searchParams.get('request');
  const [initialDraft] = useState<StoredDraft | null>(readDraft);
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem('xj-http-panel-collapsed') === '1';
    } catch {
      return false;
    }
  });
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
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [curlCopied, setCurlCopied] = useState(false);
  const [initialized, setInitialized] = useState(false);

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
          setError(err instanceof Error ? err.message : 'Could not load requests');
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
    if (!saveMessage) return;
    const timer = window.setTimeout(() => setSaveMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [saveMessage]);

  useEffect(() => {
    try {
      if (selectedEnvId) localStorage.setItem(ENV_KEY, String(selectedEnvId));
      else localStorage.removeItem(ENV_KEY);
    } catch {
      // no localStorage
    }
  }, [selectedEnvId]);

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
      localStorage.setItem('xj-http-panel-collapsed', panelCollapsed ? '1' : '0');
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
      setError('Body is not valid JSON.');
    }
  };

  const copyBody = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(prettyBody(result));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const copyCurl = async () => {
    if (!url.trim()) {
      setError('Enter a URL before exporting to cURL.');
      return;
    }
    const command = buildCurlCommand(method, url, activeHeaders, body, activeEnv);
    try {
      await navigator.clipboard.writeText(command);
      setCurlCopied(true);
      setError(null);
      window.setTimeout(() => setCurlCopied(false), 1800);
    } catch {
      setError('Could not copy cURL command to clipboard.');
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
      setError('Enter a URL.');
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
      setError(err instanceof Error ? err.message : 'Could not send the request');
    } finally {
      setSending(false);
    }
  };

  const save = async () => {
    if (!url.trim()) {
      setError('Enter a URL before saving.');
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
      setSaveMessage('Saved');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the request');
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
      setEnvForm({ id: null, name: 'Local', variables: [{ ...emptyEnvRow }] });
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
      setSaveMessage(`Env "${savedEnv.name}" saved`);
    } catch (err) {
      setEnvError(err instanceof Error ? err.message : 'Could not save environment');
    } finally {
      setSavingEnv(false);
    }
  };

  const removeEnvironment = async (env: HttpEnvironment) => {
    if (!window.confirm(`Delete environment "${env.name}"?`)) return;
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
    } catch (err) {
      setEnvError(err instanceof Error ? err.message : 'Could not delete environment');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const nameValue = window.prompt(parentId ? 'Subfolder name' : 'Folder name')?.trim();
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the folder');
    }
  };

  const renameFolder = async (folder: HttpFolder) => {
    const nameValue = window.prompt('New name', folder.name)?.trim();
    if (!nameValue || nameValue === folder.name) return;
    try {
      const updated = await api.http.folders.update(folder.id, nameValue);
      setFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the folder');
    }
  };

  const removeFolder = async (folder: HttpFolder) => {
    if (!window.confirm(`Delete the folder "${folder.name}" and all its contents?`)) return;
    try {
      await api.http.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedId && !list.some((item) => item.id === selectedId)) newRequest(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the folder');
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
      setSaveMessage('Duplicated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the request');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the folder');
    }
  };

  const remove = async (item: SavedHttpRequestSummary) => {
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    try {
      await api.http.requests.remove(item.id);
      const remaining = saved.filter((entry) => entry.id !== item.id);
      setSaved(remaining);
      if (selectedId === item.id) {
        if (remaining[0]) await loadRequest(remaining[0].id);
        else newRequest(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the request');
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
        title="Duplicate request"
        onClick={() => void duplicateRequest(item)}
      >
        ⧉
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Delete request"
        onClick={() => void remove(item)}
      >
        ✕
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
                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
                >
                  {isExpanded ? '▾' : '▸'}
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
                    title="New subfolder"
                    onClick={() => void createFolder(folder.id)}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    title="Duplicate folder"
                    onClick={() => void duplicateFolder(folder)}
                  >
                    ⧉
                  </button>
                  <button type="button" title="Rename" onClick={() => void renameFolder(folder)}>
                    ✎
                  </button>
                  <button type="button" title="Delete" onClick={() => void removeFolder(folder)}>
                    ✕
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
        subtitle="Send requests, use {{variables}} per environment, and export to cURL."
        actions={
          <>
            {saveMessage && <span className="scratchpad-status">{saveMessage}</span>}
            <select
              className="http-env-select"
              aria-label="HTTP environment"
              title="Active environment"
              value={selectedEnvId ?? ''}
              onChange={(event) => {
                const value = event.target.value ? Number(event.target.value) : null;
                setSelectedEnvId(value);
              }}
            >
              <option value="">No environment</option>
              {environments.map((env) => (
                <option key={env.id} value={env.id}>
                  Env: {env.name} ({env.variables.filter((v) => v.enabled).length})
                </option>
              ))}
            </select>
            <button className="btn" type="button" onClick={openEnvModal}>
              Environments
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? 'Show panel' : 'Hide panel'}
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
                + Request
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => void createFolder(activeFolderId)}
              >
                + Folder
              </button>
            </div>
            <div className="http-saved-list">
              {renderTree(null, 0)}
              {saved.length === 0 && folders.length === 0 && (
                <p className="http-empty">No saved requests.</p>
              )}
            </div>
          </aside>
        )}

        <div className="http-main">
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
                placeholder="https://api.example.com/endpoint or {{baseUrl}}/endpoint"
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
                {sending ? 'Sending…' : 'Send'}
              </button>
            </div>

            {urlPreview && (
              <div className="http-env-preview">
                <span className="dim">Resolved:</span>
                <code>{urlPreview.value}</code>
                {urlPreview.missing.length > 0 && (
                  <span className="http-env-warn">
                    Missing: {urlPreview.missing.map((v) => `{{${v}}}`).join(', ')}
                  </span>
                )}
              </div>
            )}

            <div className="http-name-row">
              <input
                className="http-name"
                value={name}
                maxLength={200}
                placeholder="Name to save"
                onChange={(event) => setName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={folderId ?? ''}
                title="Folder"
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">No folder</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
              <button
                className="btn"
                type="button"
                title="Copy request as cURL command"
                onClick={() => void copyCurl()}
              >
                {curlCopied ? 'cURL copied' : 'Copy cURL'}
              </button>
              <button className="btn" type="button" onClick={() => void save()}>
                {selectedId ? 'Save changes' : 'Save'}
              </button>
            </div>

            <div className="tabs http-tabs">
              <button
                className={`tab${requestTab === 'headers' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setRequestTab('headers')}
              >
                Headers
                <span className="tab-count">{activeHeaders.length}</span>
              </button>
              <button
                className={`tab${requestTab === 'body' ? ' is-active' : ''}`}
                type="button"
                onClick={() => setRequestTab('body')}
              >
                Body
              </button>
            </div>

            {requestTab === 'headers' ? (
              <div className="http-headers">
                {headers.map((header, index) => (
                  <div className="http-header-row" key={index}>
                    <input
                      value={header.key}
                      placeholder="Header"
                      onChange={(event) => updateHeader(index, 'key', event.target.value)}
                    />
                    <input
                      value={header.value}
                      placeholder="Value (supports {{var}})"
                      onChange={(event) => updateHeader(index, 'value', event.target.value)}
                    />
                    <button
                      className="http-header-remove"
                      type="button"
                      title="Remove header"
                      onClick={() =>
                        setHeaders((current) =>
                          current.length === 1
                            ? [{ key: '', value: '' }]
                            : current.filter((_, position) => position !== index),
                        )
                      }
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => setHeaders((current) => [...current, { key: '', value: '' }])}
                >
                  + Header
                </button>
              </div>
            ) : (
              <>
                <div className="http-body-toolbar">
                  <span className="sql-hint">
                    Supports {'{{var}}'} interpolation · Ctrl+Enter to send
                  </span>
                  <button className="btn btn-sm" type="button" onClick={formatBody}>
                    Format JSON
                  </button>
                </div>
                <CodeEditor
                  language="json"
                  height="200px"
                  value={body}
                  onChange={setBody}
                  onRun={() => void send()}
                  placeholderText={
                    method === 'GET' || method === 'HEAD'
                      ? 'GET and HEAD do not send a body.'
                      : '{"key": "value"}'
                  }
                />
              </>
            )}
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="http-card http-response">
            <div className="http-response-head">
              <h2>Response</h2>
              {result && (
                <div className="http-response-meta">
                  <span className={`badge badge-${responseTone(result.status)}`}>
                    {result.status} {result.statusText}
                  </span>
                  <span>{result.durationMs} ms</span>
                  <span>{result.size} bytes</span>
                  <button className="btn btn-sm" type="button" onClick={() => void copyBody()}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>

            {result ? (
              <>
                <div className="tabs http-tabs">
                  <button
                    className={`tab${responseTab === 'body' ? ' is-active' : ''}`}
                    type="button"
                    onClick={() => setResponseTab('body')}
                  >
                    Body
                  </button>
                  <button
                    className={`tab${responseTab === 'headers' ? ' is-active' : ''}`}
                    type="button"
                    onClick={() => setResponseTab('headers')}
                  >
                    Headers
                    <span className="tab-count">{result.headers.length}</span>
                  </button>
                </div>

                {responseTab === 'body' ? (
                  <>
                    {result.truncated && <p className="sql-hint">Response truncated to 2 MB.</p>}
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
              <p className="connection-empty">
                {sending ? 'Waiting for response…' : 'Send a request to see the result.'}
              </p>
            )}
          </section>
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
                <strong>HTTP Environments</strong>
                <span className="muted">
                  Use <code>{'{{variable}}'}</code> in URL, headers, or body.
                </span>
              </div>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => setEnvModalOpen(false)}
              >
                Close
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
                  + Environment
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
                          <small>{env.variables.length} var(s)</small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="http-saved-delete"
                        title="Delete environment"
                        onClick={() => void removeEnvironment(env)}
                      >
                        ✕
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
                    <span>Environment name</span>
                    <input
                      required
                      maxLength={80}
                      value={envForm.name}
                      placeholder="local / staging / prod"
                      onChange={(event) =>
                        setEnvForm({ ...envForm, name: event.target.value })
                      }
                    />
                  </label>

                  <div className="env-vars">
                    <div className="env-var-head">
                      <span>On</span>
                      <span>Variable</span>
                      <span>Value</span>
                      <span>Secret</span>
                      <span />
                    </div>
                    {envForm.variables.map((item, idx) => (
                      <div className="env-var-row" key={idx}>
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          title="Enabled"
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
                          title="Mask in UI preview"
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
                          title="Remove variable"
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
                          ✕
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
                      + Variable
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
                        ? 'Saving…'
                        : envForm.id
                          ? 'Save environment'
                          : 'Create environment'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      <p className="terminal-hint">
        The backend resolves environment variables and makes the request. Only http/https, 30 s
        timeout, and up to 2 MB of response.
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
