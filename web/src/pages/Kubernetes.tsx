import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, PageHeader } from '../components';
import {
  api,
  formatAge,
  type Deployment,
  type KubeEvent,
  type KubeStatus,
  type Pod,
} from '../lib/api';

type Tab = 'pods' | 'deployments' | 'events';

function statusTone(status: string): string {
  if (['Running', 'Completed', 'Succeeded', 'Active'].includes(status)) return 'ok';
  if (['Pending', 'ContainerCreating', 'PodInitializing', 'Terminating'].includes(status)) return 'warn';
  return 'bad';
}

function Badge({ status }: { status: string }) {
  return <span className={`badge badge-${statusTone(status)}`}>{status}</span>;
}

function SetupHelp() {
  return (
    <Card title="Falta el kubeconfig">
      <p className="muted-block">
        El dashboard lee el cluster con <code>@kubernetes/client-node</code>, así que no necesita{' '}
        <code>kubectl</code> instalado. Busca el kubeconfig en <code>KUBECONFIG</code>, o si no, en{' '}
        <code>~/.kube/config</code>.
      </p>
      <pre className="snippet">{`# usar otro archivo
K8S_CONFIG_PATH=~/.kube/mi-cluster.yaml npm run dev

# elegir un contexto por defecto
K8S_CONTEXT=mi-contexto npm run dev`}</pre>
      <p className="muted-block">
        Después recargá esta página. La integración es de solo lectura: lista pods, deployments, eventos y logs.
      </p>
    </Card>
  );
}

export default function Kubernetes() {
  const [status, setStatus] = useState<KubeStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [context, setContext] = useState('');
  const [namespace, setNamespace] = useState('');

  const [tab, setTab] = useState<Tab>('pods');
  const [pods, setPods] = useState<Pod[]>([]);
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [events, setEvents] = useState<KubeEvent[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [logPod, setLogPod] = useState<Pod | null>(null);
  const [logContainer, setLogContainer] = useState<string>('');
  const [logs, setLogs] = useState('');
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async (ctx?: string, silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      const data = await api.k8s.status(ctx);
      setStatus(data);
      if (data.context) setContext(data.context);
    } catch (err) {
      setStatus({
        configured: true,
        reachable: false,
        context: ctx ?? null,
        cluster: null,
        server: null,
        version: null,
        contexts: [],
        error: err instanceof Error ? err.message : 'No pude consultar la API',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const reachable = status?.reachable ?? false;

  const loadData = useCallback(async () => {
    if (!reachable) return;
    setDataLoading(true);
    try {
      const [p, d, e, ns] = await Promise.all([
        api.k8s.pods(context, namespace),
        api.k8s.deployments(context, namespace),
        api.k8s.events(context, namespace),
        api.k8s.namespaces(context).catch(() => [] as string[]),
      ]);
      setPods(p);
      setDeployments(d);
      setEvents(e);
      setNamespaces(ns);
      setDataError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'No pude leer el cluster');
      // Si el cluster dejó de responder, actualizamos el estado de conexión.
      void loadStatus(context || undefined, true);
    } finally {
      setDataLoading(false);
    }
  }, [context, namespace, reachable]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void loadData();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadData]);

  // Si el cluster estaba caído, reintentamos la conexión sin intervención.
  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(context || undefined, true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, context, loadStatus]);

  const loadLogs = useCallback(async () => {
    if (!logPod) return;
    setLogsLoading(true);
    try {
      const data = await api.k8s.logs(context, logPod.namespace, logPod.name, logContainer || undefined);
      setLogs(data.logs);
      setLogsError(null);
    } catch (err) {
      setLogs('');
      setLogsError(err instanceof Error ? err.message : 'No pude leer los logs');
    } finally {
      setLogsLoading(false);
    }
  }, [context, logPod, logContainer]);

  useEffect(() => {
    if (logPod) void loadLogs();
  }, [logPod, logContainer, loadLogs]);

  useEffect(() => {
    if (!logPod) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLogPod(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [logPod]);

  const openLogs = (pod: Pod) => {
    setLogPod(pod);
    setLogContainer(pod.containers[0]?.name ?? '');
    setLogs('');
    setLogsError(null);
    setCopied(false);
  };

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(logs);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const running = pods.filter((p) => p.status === 'Running').length;
  const unhealthy = pods.filter((p) => statusTone(p.status) === 'bad').length;
  const restarts = pods.reduce((sum, pod) => sum + pod.restarts, 0);
  const readyDeployments = deployments.filter((d) => d.readyCount >= d.replicas && d.replicas > 0).length;
  const warnings = events.filter((event) => event.type === 'Warning').length;

  const term = search.trim().toLowerCase();
  const filteredPods = useMemo(
    () =>
      pods.filter(
        (pod) =>
          !term ||
          pod.name.toLowerCase().includes(term) ||
          pod.namespace.toLowerCase().includes(term) ||
          pod.status.toLowerCase().includes(term) ||
          (pod.node ?? '').toLowerCase().includes(term),
      ),
    [pods, term],
  );
  const filteredDeployments = useMemo(
    () =>
      deployments.filter(
        (dep) =>
          !term ||
          dep.name.toLowerCase().includes(term) ||
          dep.namespace.toLowerCase().includes(term) ||
          dep.images.some((image) => image.toLowerCase().includes(term)),
      ),
    [deployments, term],
  );
  const filteredEvents = useMemo(
    () =>
      events.filter(
        (event) =>
          !term ||
          event.reason.toLowerCase().includes(term) ||
          event.message.toLowerCase().includes(term) ||
          event.object.toLowerCase().includes(term) ||
          event.namespace.toLowerCase().includes(term),
      ),
    [events, term],
  );

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="kubernetes"
          title="Kubernetes"
          subtitle="Listá pods, deployments, eventos y logs sin salir del dashboard."
          actions={<span className="pill pill-bad">sin kubeconfig</span>}
        />
        <SetupHelp />
        {status.error && <div className="alert mt">{status.error}</div>}
      </>
    );
  }

  return (
    <>
      <PageHeader
        icon="kubernetes"
        title="Kubernetes"
        subtitle={
          status?.reachable
            ? `${status.context}${status.cluster ? ` · ${status.cluster}` : ''}${status.version ? ` · ${status.version}` : ''}`
            : 'Conectando con el cluster…'
        }
        actions={
          <>
            {lastUpdated && (
              <span className="meta-info muted mono">
                {dataLoading ? 'actualizando…' : `actualizado ${lastUpdated.toLocaleTimeString('es-AR')}`}
              </span>
            )}
            <button className="btn" onClick={() => void loadStatus(context)} disabled={statusLoading}>
              Reconectar
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'conectando' : status?.reachable ? 'conectado' : 'sin conexión'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'No pude hablar con el cluster.'}
          <span className="alert-hint">
            Revisá que el contexto <code>{status.context}</code> sea accesible desde esta máquina. Reintentando
            automáticamente cada 15 segundos.
          </span>
        </div>
      )}

      {dataError && (
        <div className="alert">
          {dataError}
          <span className="alert-hint">
            Puede ser un problema de permisos del contexto <code>{context}</code>.
          </span>
        </div>
      )}

      <div className="grid grid-4">
        <Card title="Pods" hint={namespace || 'todo el cluster'}>
          <span className="big-number">{pods.length}</span>
          <span className="muted">
            {running} running
            {unhealthy > 0 ? ` · ${unhealthy} con problemas` : ''}
          </span>
        </Card>
        <Card title="Restarts">
          <span className="big-number">{restarts}</span>
          <span className="muted">suma de todos los contenedores</span>
        </Card>
        <Card title="Deployments">
          <span className="big-number">
            {readyDeployments}/{deployments.length}
          </span>
          <span className="muted">con todos sus pods listos</span>
        </Card>
        <Card title="Eventos">
          <span className="big-number">{events.length}</span>
          <span className="muted">{warnings} warnings en los últimos 100</span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {status && status.contexts.length > 1 && (
            <label className="field">
              <span>Contexto</span>
              <select
                value={context}
                onChange={(event) => {
                  const next = event.target.value;
                  setContext(next);
                  setNamespace('');
                  void loadStatus(next);
                }}
              >
                {status.contexts.map((ctx) => (
                  <option key={ctx.name} value={ctx.name}>
                    {ctx.name}
                    {ctx.cluster && ctx.cluster !== ctx.name ? ` · ${ctx.cluster}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span>Namespace</span>
            <select value={namespace} onChange={(event) => setNamespace(event.target.value)}>
              <option value="">todos</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          </label>

          <label className="field grow">
            <span>Buscar</span>
            <input
              type="search"
              placeholder="pod, deployment, imagen, nodo…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>

        <button className="btn btn-ghost" onClick={() => void loadData()} disabled={dataLoading || !reachable}>
          {dataLoading ? 'Cargando…' : 'Refrescar'}
        </button>
      </div>

      <div className="tabs">
        {(['pods', 'deployments', 'events'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'pods' ? 'Pods' : item === 'deployments' ? 'Deployments' : 'Eventos'}
            <span className="tab-count">
              {item === 'pods' ? pods.length : item === 'deployments' ? deployments.length : events.length}
            </span>
          </button>
        ))}
      </div>

      {tab === 'pods' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Namespace</th>
                <th>Estado</th>
                <th>Ready</th>
                <th className="num">Restarts</th>
                <th>Nodo</th>
                <th className="num">Edad</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredPods.map((pod) => (
                <tr key={`${pod.namespace}/${pod.name}`}>
                  <td className="mono strong">{pod.name}</td>
                  <td className="mono dim">{pod.namespace}</td>
                  <td>
                    <Badge status={pod.status} />
                  </td>
                  <td className="mono">{pod.ready}</td>
                  <td className={`num mono${pod.restarts > 0 ? ' text-warn' : ''}`}>{pod.restarts}</td>
                  <td className="mono dim">{pod.node ?? '—'}</td>
                  <td className="num mono dim">{formatAge(pod.ageSeconds)}</td>
                  <td className="actions-cell">
                    <button className="link-btn" onClick={() => openLogs(pod)}>
                      logs
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredPods.length === 0 && (
            <p className="table-empty">{dataLoading ? 'Cargando pods…' : 'No hay pods que coincidan.'}</p>
          )}
        </div>
      )}

      {tab === 'deployments' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Namespace</th>
                <th>Ready</th>
                <th className="num">Actualizados</th>
                <th className="num">Disponibles</th>
                <th>Imágenes</th>
                <th className="num">Edad</th>
              </tr>
            </thead>
            <tbody>
              {filteredDeployments.map((dep) => (
                <tr key={`${dep.namespace}/${dep.name}`}>
                  <td className="mono strong">{dep.name}</td>
                  <td className="mono dim">{dep.namespace}</td>
                  <td>
                    <span className={`mono ${dep.readyCount >= dep.replicas ? 'text-ok' : 'text-warn'}`}>
                      {dep.ready}
                    </span>
                  </td>
                  <td className="num mono">{dep.updated}</td>
                  <td className="num mono">{dep.available}</td>
                  <td className="mono dim images-cell" title={dep.images.join('\n')}>
                    {dep.images[0] ?? '—'}
                    {dep.images.length > 1 ? ` +${dep.images.length - 1}` : ''}
                  </td>
                  <td className="num mono dim">{formatAge(dep.ageSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredDeployments.length === 0 && (
            <p className="table-empty">{dataLoading ? 'Cargando deployments…' : 'No hay deployments que coincidan.'}</p>
          )}
        </div>
      )}

      {tab === 'events' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Tipo</th>
                <th>Razón</th>
                <th>Objeto</th>
                <th>Namespace</th>
                <th>Mensaje</th>
                <th className="num">Edad</th>
              </tr>
            </thead>
            <tbody>
              {filteredEvents.map((event) => (
                <tr key={`${event.namespace}/${event.name}`}>
                  <td>
                    <span className={`badge ${event.type === 'Warning' ? 'badge-bad' : 'badge-neutral'}`}>
                      {event.type}
                    </span>
                  </td>
                  <td className="mono strong">{event.reason}</td>
                  <td className="mono dim">{event.object}</td>
                  <td className="mono dim">{event.namespace}</td>
                  <td className="message-cell" title={event.message}>
                    {event.message || '—'}
                  </td>
                  <td className="num mono dim">{formatAge(event.ageSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredEvents.length === 0 && (
            <p className="table-empty">{dataLoading ? 'Cargando eventos…' : 'No hay eventos que coincidan.'}</p>
          )}
        </div>
      )}

      {logPod && (
        <div className="drawer-backdrop" onClick={() => setLogPod(null)}>
          <aside className="drawer" onClick={(event) => event.stopPropagation()}>
            <header className="drawer-head">
              <div>
                <h2 className="mono">{logPod.name}</h2>
                <p className="muted">
                  {logPod.namespace} · {logPod.status} · {logPod.ready} ready
                </p>
              </div>
              <button className="icon-btn" onClick={() => setLogPod(null)} aria-label="Cerrar">
                ✕
              </button>
            </header>

            <div className="drawer-toolbar">
              {logPod.containers.length > 1 ? (
                <select value={logContainer} onChange={(event) => setLogContainer(event.target.value)}>
                  {logPod.containers.map((container) => (
                    <option key={container.name} value={container.name}>
                      {container.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="mono dim">{logPod.containers[0]?.name ?? 'container'}</span>
              )}
              <div className="drawer-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => void loadLogs()} disabled={logsLoading}>
                  {logsLoading ? 'Cargando…' : 'Refrescar'}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => void copyLogs()} disabled={!logs}>
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            </div>

            {logsError ? (
              <div className="alert alert-tight">{logsError}</div>
            ) : (
              <pre className="log-view">{logsLoading && !logs ? 'Cargando logs…' : logs || 'Sin logs.'}</pre>
            )}

            <footer className="drawer-foot">
              <span className="image-line" title={logPod.containers[0]?.image}>
                {logPod.containers[0]?.image ?? ''}
              </span>
              <span className="muted mono">últimas 200 líneas</span>
            </footer>
          </aside>
        </div>
      )}
    </>
  );
}
