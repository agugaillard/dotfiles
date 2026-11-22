import { useEffect, useState } from 'react';
import { PageHeader } from '../components';
import {
  api,
  type HttpHeader,
  type HttpSendResult,
  type SavedHttpRequestSummary,
} from '../lib/api';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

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

export default function Http() {
  const [saved, setSaved] = useState<SavedHttpRequestSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<HttpHeader[]>([{ key: '', value: '' }]);
  const [body, setBody] = useState('');
  const [requestTab, setRequestTab] = useState<'headers' | 'body'>('headers');
  const [responseTab, setResponseTab] = useState<'body' | 'headers'>('body');
  const [result, setResult] = useState<HttpSendResult | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadRequest = async (id: number) => {
    const data = await api.http.requests.get(id);
    setSelectedId(data.id);
    setName(data.name);
    setMethod(data.method);
    setUrl(data.url);
    setHeaders(data.headers.length > 0 ? data.headers : [{ key: '', value: '' }]);
    setBody(data.body);
    setRequestTab(data.body ? 'body' : 'headers');
    setResponseTab('body');
    setResult(null);
    setError(null);
  };

  useEffect(() => {
    let alive = true;
    api.http.requests
      .list()
      .then(async (list) => {
        if (!alive) return;
        setSaved(list);
        if (list[0]) {
          await loadRequest(list[0].id);
        }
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

  const newRequest = () => {
    setSelectedId(null);
    setName('');
    setMethod('GET');
    setUrl('');
    setHeaders([{ key: '', value: '' }]);
    setBody('');
    setRequestTab('headers');
    setResult(null);
    setError(null);
  };

  const activeHeaders = headers.filter((header) => header.key.trim());

  const payload = () => ({
    name: name.trim(),
    method,
    url: url.trim(),
    headers: activeHeaders,
    body,
  });

  const send = async () => {
    if (!url.trim()) {
      setError('Ingresá una URL.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      setResult(await api.http.send(payload()));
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
      setSaved((current) => {
        const summary = {
          id: data.id,
          name: data.name,
          method: data.method,
          url: data.url,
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

  const remove = async (item: SavedHttpRequestSummary) => {
    if (!window.confirm(`¿Eliminar "${item.name}"?`)) return;
    try {
      await api.http.requests.remove(item.id);
      const remaining = saved.filter((entry) => entry.id !== item.id);
      setSaved(remaining);
      if (selectedId === item.id) {
        if (remaining[0]) await loadRequest(remaining[0].id);
        else newRequest();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar el request');
    }
  };

  const updateHeader = (index: number, field: 'key' | 'value', value: string) => {
    setHeaders((current) =>
      current.map((header, position) =>
        position === index ? { ...header, [field]: value } : header,
      ),
    );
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

  return (
    <div className="http-page">
      <PageHeader
        icon="http"
        title="HTTP"
        subtitle="Hacé requests y guardalas para volver a usarlas."
        actions={
          saveMessage ? <span className="scratchpad-status">{saveMessage}</span> : undefined
        }
      />

      <div className="http-layout">
        <aside className="http-list">
          <div className="http-list-head">
            <button className="btn btn-sm" type="button" onClick={newRequest}>
              + Nuevo request
            </button>
          </div>
          <div className="http-saved-list">
            {saved.map((item) => (
              <div
                key={item.id}
                className={`http-saved${item.id === selectedId ? ' is-active' : ''}`}
              >
                <button className="http-saved-main" type="button" onClick={() => void loadRequest(item.id)}>
                  <span className={`badge badge-${METHOD_TONE[item.method] ?? 'neutral'} http-method-badge`}>
                    {item.method}
                  </span>
                  <span className="http-saved-text">
                    <strong>{item.name}</strong>
                    <small>{item.url}</small>
                  </span>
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
            ))}
            {saved.length === 0 && <p className="http-empty">No hay requests guardadas.</p>}
          </div>
        </aside>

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
              <textarea
                className="http-body"
                value={body}
                spellCheck={false}
                placeholder={
                  method === 'GET' || method === 'HEAD'
                    ? 'GET y HEAD no envían body.'
                    : '{"clave": "valor"}'
                }
                onChange={(event) => setBody(event.target.value)}
              />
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
                    {result.truncated && (
                      <p className="sql-hint">Respuesta truncada a 2 MB.</p>
                    )}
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
