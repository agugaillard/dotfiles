import { useEffect, useState } from 'react';
import { PageHeader } from '../components';
import { Icon } from '../icons';
import CodeEditor from '../CodeEditor';
import {
  api,
  type HttpFolder,
  type HttpHeader,
  type HttpSendResult,
  type SavedHttpRequestSummary,
} from '../lib/api';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const DRAFT_KEY = 'xj-http-draft';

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

export default function Http() {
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
    Promise.all([api.http.requests.list(), api.http.folders.list()])
      .then(async ([list, folderList]) => {
        if (!alive) return;
        setSaved(list);
        setFolders(folderList);
        setExpanded(new Set(folderList.map((folder) => folder.id)));
        if (list[0] && !initialDraft) await loadRequest(list[0].id);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'No pude cargar los requests');
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!saveMessage) return;
    const timer = window.setTimeout(() => setSaveMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [saveMessage]);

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
        // sin sessionStorage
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
      // sin localStorage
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
      setError('El body no es JSON válido.');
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
      setError('Ingresá una URL.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      setResult(await api.http.send({ method, url: url.trim(), headers: activeHeaders, body }));
      setResponseTab('body');
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'No pude enviar la request');
    } finally {
      setSending(false);
    }
  };

  const save = async () => {
    if (!url.trim()) {
      setError('Ingresá una URL antes de guardar.');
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
      setSaveMessage('Guardado');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude guardar el request');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const nameValue = window.prompt(parentId ? 'Nombre de la subcarpeta' : 'Nombre de la carpeta')?.trim();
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
      setError(err instanceof Error ? err.message : 'No pude crear la carpeta');
    }
  };

  const renameFolder = async (folder: HttpFolder) => {
    const nameValue = window.prompt('Nuevo nombre', folder.name)?.trim();
    if (!nameValue || nameValue === folder.name) return;
    try {
      const updated = await api.http.folders.update(folder.id, nameValue);
      setFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude renombrar la carpeta');
    }
  };

  const removeFolder = async (folder: HttpFolder) => {
    if (!window.confirm(`¿Eliminar la carpeta "${folder.name}" y todo su contenido?`)) return;
    try {
      await api.http.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedId && !list.some((item) => item.id === selectedId)) newRequest(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la carpeta');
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
      setSaveMessage('Duplicado');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude duplicar el request');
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
      setError(err instanceof Error ? err.message : 'No pude duplicar la carpeta');
    }
  };

  const remove = async (item: SavedHttpRequestSummary) => {
    if (!window.confirm(`¿Eliminar "${item.name}"?`)) return;
    try {
      await api.http.requests.remove(item.id);
      const remaining = saved.filter((entry) => entry.id !== item.id);
      setSaved(remaining);
      if (selectedId === item.id) {
        if (remaining[0]) await loadRequest(remaining[0].id);
        else newRequest(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar el request');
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
    const result: { folder: HttpFolder; depth: number }[] = [];
    const walk = (parentId: number | null, depth: number) => {
      for (const folder of folders.filter((item) => item.parentId === parentId)) {
        result.push({ folder, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return result;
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
        title="Duplicar request"
        onClick={() => void duplicateRequest(item)}
      >
        ⧉
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Eliminar request"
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
                  aria-label={isExpanded ? 'Contraer carpeta' : 'Expandir carpeta'}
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
                    title="Nueva subcarpeta"
                    onClick={() => void createFolder(folder.id)}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    title="Duplicar carpeta"
                    onClick={() => void duplicateFolder(folder)}
                  >
                    ⧉
                  </button>
                  <button type="button" title="Renombrar" onClick={() => void renameFolder(folder)}>
                    ✎
                  </button>
                  <button type="button" title="Eliminar" onClick={() => void removeFolder(folder)}>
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
        subtitle="Hacé requests y guardalas en carpetas."
        actions={
          <>
            {saveMessage && <span className="scratchpad-status">{saveMessage}</span>}
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? 'Mostrar panel' : 'Ocultar panel'}
            </button>
          </>
        }
      />

      <div className={`http-layout${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
        <aside className="http-list">
          <div className="http-list-head">
            <button className="btn btn-sm" type="button" onClick={() => newRequest(activeFolderId)}>
              + Request
            </button>
            <button className="btn btn-sm" type="button" onClick={() => void createFolder(activeFolderId)}>
              + Carpeta
            </button>
          </div>
          <div className="http-saved-list">
            {renderTree(null, 0)}
            {saved.length === 0 && folders.length === 0 && (
              <p className="http-empty">No hay requests guardadas.</p>
            )}
          </div>
        </aside>
        )}

        <div className="http-main">
          <section className="http-card">
            <div className="http-url-row">
              <select className="http-method" value={method} onChange={(event) => setMethod(event.target.value)}>
                {METHODS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
              <input
                className="http-url"
                value={url}
                placeholder="https://api.example.com/endpoint"
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              <button className="btn btn-primary" type="button" onClick={() => void send()} disabled={sending}>
                {sending ? 'Enviando…' : 'Enviar'}
              </button>
            </div>

            <div className="http-name-row">
              <input
                className="http-name"
                value={name}
                maxLength={200}
                placeholder="Nombre para guardar"
                onChange={(event) => setName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={folderId ?? ''}
                title="Carpeta"
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">Sin carpeta</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
              <button className="btn" type="button" onClick={() => void save()}>
                {selectedId ? 'Guardar cambios' : 'Guardar'}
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
                      placeholder="Valor"
                      onChange={(event) => updateHeader(index, 'value', event.target.value)}
                    />
                    <button
                      className="http-header-remove"
                      type="button"
                      title="Quitar header"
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
                  <span className="sql-hint">Ctrl+Enter para enviar</span>
                  <button className="btn btn-sm" type="button" onClick={formatBody}>
                    Formatear JSON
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
                      ? 'GET y HEAD no envían body.'
                      : '{"clave": "valor"}'
                  }
                />
              </>
            )}
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="http-card http-response">
            <div className="http-response-head">
              <h2>Respuesta</h2>
              {result && (
                <div className="http-response-meta">
                  <span className={`badge badge-${responseTone(result.status)}`}>
                    {result.status} {result.statusText}
                  </span>
                  <span>{result.durationMs} ms</span>
                  <span>{result.size} bytes</span>
                  <button className="btn btn-sm" type="button" onClick={() => void copyBody()}>
                    {copied ? 'Copiado' : 'Copiar'}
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
                    {result.truncated && <p className="sql-hint">Respuesta truncada a 2 MB.</p>}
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
                {sending ? 'Esperando respuesta…' : 'Enviá una request para ver el resultado.'}
              </p>
            )}
          </section>
        </div>
      </div>

      <p className="terminal-hint">
        El request lo hace el backend. Solo http/https, timeout de 30 s y hasta 2 MB de respuesta.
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
