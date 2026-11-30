import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccountSelect, useIntegrationAccounts } from '../accounts';
import { Card, PageHeader } from '../components';
import { useUI } from '../ui';
import {
  api,
  formatAge,
  formatBytes,
  type Deployment,
  type KubeLogRecording,
  type KubeStatus,
  type KubeTunnel,
  type Pod,
} from '../lib/api';

type Tab = 'pods' | 'deployments' | 'tunnels';

function statusTone(status: string): string {
  if (['Running', 'Completed', 'Succeeded', 'Active'].includes(status)) return 'ok';
  if (['Pending', 'ContainerCreating', 'PodInitializing', 'Terminating'].includes(status)) return 'warn';
  return 'bad';
}

function Badge({ status }: { status: string }) {
  return <span className={`badge badge-${statusTone(status)}`}>{status}</span>;
}

function isoAge(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '—';
  return formatAge(Math.max(0, Math.round((Date.now() - timestamp) / 1000)));
}

function SetupHelp() {
  return (
    <Card title="kubeconfig is missing">
      <p className="muted-block">
        The dashboard reads the cluster with <code>@kubernetes/client-node</code>, so it does not need{' '}
        <code>kubectl</code> installed. Add a Kubernetes kubeconfig in{' '}
        <strong>Settings → Integrations</strong> with its kubeconfig path and optional
        context, or set a default kubeconfig in <strong>Settings → Application</strong>.
      </p>
      <p className="muted-block">
        Then reload this page. Cluster browsing is read-only; tunnels and log recordings are handled locally.
      </p>
    </Card>
  );
}

export default function Kubernetes() {
  const ui = useUI();
  const { accounts, accountId, setAccountId } = useIntegrationAccounts('k8s', 'xj-k8s-account');
  const [status, setStatus] = useState<KubeStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [context, setContext] = useState('');
  const [namespace, setNamespace] = useState('');

  const [tab, setTab] = useState<Tab>('pods');
  const [tunnels, setTunnels] = useState<KubeTunnel[]>([]);
  const [recordings, setRecordings] = useState<KubeLogRecording[]>([]);
  const [tunnelsError, setTunnelsError] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState<string | null>(null);
  const [tunnelForm, setTunnelForm] = useState({
    kind: 'pod' as 'pod' | 'service' | 'deployment',
    namespace: '',
    target: '',
    remotePort: '8080',
    localPort: '0',
  });
  const [pods, setPods] = useState<Pod[]>([]);
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataWarning, setDataWarning] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [kubeconfigBusy, setKubeconfigBusy] = useState(false);
  const [kubeconfigNotice, setKubeconfigNotice] = useState<{
    ok: boolean;
    command: string;
    output: string;
  } | null>(null);

  const [detailPod, setDetailPod] = useState<Pod | null>(null);
  const [manifest, setManifest] = useState<string | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [logPod, setLogPod] = useState<Pod | null>(null);
  const [logContainer, setLogContainer] = useState<string>('');
  const [logs, setLogs] = useState('');
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadAux = useCallback(async () => {
    try {
      const [nextTunnels, nextRecordings] = await Promise.all([
        api.k8s.tunnels.list(),
        api.k8s.recordings.list(),
      ]);
      const selected = accountId ?? null;
      setTunnels(nextTunnels.filter((tunnel) => tunnel.accountId === selected));
      setRecordings(
        nextRecordings.filter((recording) => recording.accountId === selected),
      );
      setTunnelsError(null);
    } catch (err) {
      setTunnelsError(err instanceof Error ? err.message : 'Could not load tunnels');
    }
  }, [accountId]);

  useEffect(() => {
    void loadAux();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadAux();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadAux]);

  useEffect(() => {
    setTunnelForm((current) =>
      current.namespace ? current : { ...current, namespace: namespace || 'default' },
    );
  }, [namespace]);

  const loadStatus = useCallback(async (ctx?: string, silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      const data = await api.k8s.status(ctx, accountId ?? undefined);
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
        refreshMode: 'none',
        contexts: [],
        error: err instanceof Error ? err.message : 'Could not query the API',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    setContext('');
    setNamespace('');
    setPods([]);
    setDeployments([]);
  }, [accountId]);

  const reachable = status?.reachable ?? false;

  const loadData = useCallback(async () => {
    if (!reachable) return;
    setDataLoading(true);
    // A forbidden resource must not hide the ones that did load.
    const [p, d, ns] = await Promise.allSettled([
      api.k8s.pods(context, namespace, accountId ?? undefined),
      api.k8s.deployments(context, namespace, accountId ?? undefined),
      api.k8s.namespaces(context, accountId ?? undefined),
    ]);

    if (p.status === 'fulfilled') setPods(p.value);
    if (d.status === 'fulfilled') setDeployments(d.value);
    if (ns.status === 'fulfilled') setNamespaces(ns.value);
    if (ns.status === 'rejected') setNamespaces([]);

    const failures = [
      ['pods', p],
      ['deployments', d],
    ].filter(([, result]) => (result as PromiseSettledResult<unknown>).status === 'rejected');

    if (p.status === 'rejected') setPods([]);
    if (d.status === 'rejected') setDeployments([]);

    if (failures.length === 0) {
      setDataError(null);
      setDataWarning(null);
    } else if (failures.length === 2) {
      const first = failures[0]?.[1] as PromiseRejectedResult;
      setDataError(
        first.reason instanceof Error ? first.reason.message : 'Could not read the cluster',
      );
      setDataWarning(null);
      // If the cluster stopped responding, update the connection status.
      void loadStatus(context || undefined, true);
    } else {
      setDataError(null);
      const detail = failures
        .map(([name, result]) => {
          const reason = (result as PromiseRejectedResult).reason;
          return `${name}: ${reason instanceof Error ? reason.message : String(reason)}`;
        })
        .join(' · ');
      setDataWarning(detail);
    }

    setLastUpdated(new Date());
    setDataLoading(false);
  }, [accountId, context, namespace, reachable, loadStatus]);

  const refreshKubeconfig = useCallback(async () => {
    setKubeconfigBusy(true);
    setKubeconfigNotice(null);
    try {
      const result = await api.k8s.refreshKubeconfig(accountId ?? undefined, context || undefined);
      setKubeconfigNotice(result);
      if (result.ok) await loadStatus(context || undefined, true);
    } catch (err) {
      setKubeconfigNotice({
        ok: false,
        command: '',
        output: err instanceof Error ? err.message : 'Could not update the kubeconfig',
      });
    } finally {
      setKubeconfigBusy(false);
    }
  }, [accountId, context, loadStatus]);

  useEffect(() => {
    if (!detailPod) return;
    let alive = true;
    setManifest(null);
    setManifestError(null);
    api.k8s
      .manifest(detailPod.namespace, detailPod.name, context || undefined, accountId ?? undefined)
      .then((data) => {
        if (alive) setManifest(data.yaml);
      })
      .catch((err: unknown) => {
        if (alive) {
          setManifestError(err instanceof Error ? err.message : 'Could not read the manifest');
        }
      });
    return () => {
      alive = false;
    };
  }, [detailPod, context, accountId]);

  const copyManifest = async () => {
    if (!manifest) return;
    try {
      await navigator.clipboard.writeText(manifest);
      ui.toast('Manifest copied');
    } catch {
      ui.toast('Could not copy the manifest', 'danger');
    }
  };

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void loadData();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadData]);

  // If the cluster was down, retry the connection without intervention.
  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(context || undefined, true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [accountId, status?.configured, status?.reachable, context, loadStatus]);

  const loadLogs = useCallback(async () => {
    if (!logPod) return;
    setLogsLoading(true);
    try {
      const data = await api.k8s.logs(
        context,
        logPod.namespace,
        logPod.name,
        logContainer || undefined,
        200,
        accountId ?? undefined,
      );
      setLogs(data.logs);
      setLogsError(null);
    } catch (err) {
      setLogs('');
      setLogsError(err instanceof Error ? err.message : 'Could not read the logs');
    } finally {
      setLogsLoading(false);
    }
  }, [accountId, context, logPod, logContainer]);

  useEffect(() => {
    if (logPod) void loadLogs();
  }, [logPod, logContainer, loadLogs]);

  // Escape closes the open panel first, before anything else reacts.
  useEffect(() => {
    if (!detailPod && !logPod) return;
    const onKey = (event: KeyboardEvent) => {
      // Escape is the natural key, but browsers reserve it to leave fullscreen,
      // so "q" (k9s style) closes the panel without touching fullscreen.
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      const isEscape = event.key === 'Escape';
      const isCloseKey = !isEscape && !typing && event.key.toLowerCase() === 'q';
      if (!isEscape && !isCloseKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (detailPod) setDetailPod(null);
      else setLogPod(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [detailPod, logPod]);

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

  const activeRecording = logPod
    ? recordings.find(
        (recording) =>
          recording.status === 'recording' &&
          recording.pod === logPod.name &&
          recording.container === logContainer,
      )
    : undefined;

  const startRecording = async () => {
    if (!logPod || !logContainer) return;
    const safeContext = (context || 'context').replace(/[^A-Za-z0-9_.-]+/g, '_');
    const defaultPath = `data/logs/k8s/${safeContext}/${logPod.namespace}/${logPod.name}_${logContainer}.log`;
    const filePath = await ui.prompt({
      title: 'Record logs to file',
      label: 'File path',
      initialValue: defaultPath,
      confirmLabel: 'Start recording',
    });
    if (filePath === null) return;
    try {
      const recording = await api.k8s.recordings.start({
        context: context || undefined,
        account: accountId ?? undefined,
        namespace: logPod.namespace,
        pod: logPod.name,
        container: logContainer,
        filePath,
      });
      setRecordings((current) => [recording, ...current]);
      ui.toast(`Recording logs to ${recording.filePath}`, 'ok');
    } catch (err) {
      ui.toast(err instanceof Error ? err.message : 'Could not start recording', 'danger');
    }
  };

  const stopRecording = async (recording: KubeLogRecording) => {
    try {
      const result = await api.k8s.recordings.stop(recording.id);
      setRecordings((current) =>
        current.map((item) => (item.id === recording.id ? result.recording : item)),
      );
      ui.toast('Log recording stopped', 'ok');
    } catch (err) {
      ui.toast(err instanceof Error ? err.message : 'Could not stop recording', 'danger');
    }
  };

  const startForward = async () => {
    const namespaceValue = tunnelForm.namespace.trim();
    const target = tunnelForm.target.trim();
    const remotePort = Number(tunnelForm.remotePort);
    const localPort = Number(tunnelForm.localPort || 0);
    if (!namespaceValue || !target || !Number.isInteger(remotePort) || remotePort < 1) {
      setTunnelsError('Enter a namespace, target, and target port.');
      return;
    }
    setTunnelBusy('start');
    setTunnelsError(null);
    try {
      const tunnel = await api.k8s.tunnels.start({
        context: context || undefined,
        account: accountId ?? undefined,
        namespace: namespaceValue,
        kind: tunnelForm.kind,
        target,
        remotePort,
        localPort: Number.isInteger(localPort) ? localPort : 0,
      });
      setTunnels((current) => [...current, tunnel]);
      ui.toast(
        `Forwarding 127.0.0.1:${tunnel.localPort} to ${tunnel.target}:${tunnel.remotePort}`,
        'ok',
      );
      setTunnelForm((current) => ({ ...current, target: '' }));
    } catch (err) {
      setTunnelsError(err instanceof Error ? err.message : 'Could not start tunnel');
    } finally {
      setTunnelBusy(null);
    }
  };

  const stopForward = async (tunnel: KubeTunnel) => {
    const ok = await ui.confirm({
      title: `Stop tunnel to ${tunnel.target}:${tunnel.remotePort}?`,
      message: `Local port 127.0.0.1:${tunnel.localPort} will be closed.`,
      confirmLabel: 'Stop tunnel',
      danger: true,
    });
    if (!ok) return;
    setTunnelBusy(tunnel.id);
    try {
      await api.k8s.tunnels.stop(tunnel.id);
      setTunnels((current) => current.filter((item) => item.id !== tunnel.id));
      ui.toast('Tunnel stopped', 'ok');
    } catch (err) {
      ui.toast(err instanceof Error ? err.message : 'Could not stop tunnel', 'danger');
    } finally {
      setTunnelBusy(null);
    }
  };

  const openTunnelForPod = (pod: Pod) => {
    setTunnelForm({
      kind: 'pod',
      namespace: pod.namespace,
      target: pod.name,
      remotePort: '8080',
      localPort: '0',
    });
    setTab('tunnels');
  };

  const tunnelTargets = useMemo(() => {
    const source =
      tunnelForm.kind === 'pod'
        ? pods
        : tunnelForm.kind === 'deployment'
          ? deployments
          : [];
    return source
      .filter(
        (item) =>
          !tunnelForm.namespace || item.namespace === tunnelForm.namespace,
      )
      .map((item) => item.name)
      .slice(0, 500);
  }, [tunnelForm.kind, tunnelForm.namespace, pods, deployments]);

  const running = pods.filter((p) => p.status === 'Running').length;
  const unhealthy = pods.filter((p) => statusTone(p.status) === 'bad').length;
  const restarts = pods.reduce((sum, pod) => sum + pod.restarts, 0);
  const readyDeployments = deployments.filter((d) => d.readyCount >= d.replicas && d.replicas > 0).length;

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
  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="kubernetes"
          title="Kubernetes"
          subtitle="List pods, deployments, and logs without leaving the dashboard."
          actions={
            <>
              <AccountSelect
                accounts={accounts}
                value={accountId}
                onChange={setAccountId}
                label="Kubeconfig"
              />
              <span className="pill pill-bad">no kubeconfig</span>
            </>
          }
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
            : 'Connecting to the cluster…'
        }
        actions={
          <>
            <AccountSelect
                accounts={accounts}
                value={accountId}
                onChange={setAccountId}
                label="Kubeconfig"
              />
            {lastUpdated && (
              <span className="meta-info muted mono">
                {dataLoading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
              </span>
            )}
            {status?.refreshMode !== 'none' && (
              <button
                className="btn"
                type="button"
                onClick={() => void refreshKubeconfig()}
                disabled={kubeconfigBusy}
                title={
                  status?.refreshMode === 'custom'
                    ? 'Run the configured refresh command'
                    : 'aws eks update-kubeconfig (like the dia/dcp aliases)'
                }
              >
                {kubeconfigBusy ? 'Updating…' : 'Update kubeconfig'}
              </button>
            )}
            <button className="btn" onClick={() => void loadStatus(context)} disabled={statusLoading}>
              Reconnect
            </button>
            <span className={`pill ${status?.reachable ? 'pill-ok' : 'pill-bad'}`}>
              {statusLoading ? 'connecting' : status?.reachable ? 'connected' : 'disconnected'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'Could not talk to the cluster.'}
          <span className="alert-hint">
            Check that the context <code>{status.context}</code> is reachable from this machine. Retrying
            automatically every 15 seconds.
          </span>
          {status.refreshMode !== 'none' && (
            <button
              className="btn btn-sm mt"
              type="button"
              disabled={kubeconfigBusy}
              onClick={() => void refreshKubeconfig()}
            >
              {kubeconfigBusy ? 'Updating…' : 'Update kubeconfig'}
            </button>
          )}
        </div>
      )}

      {kubeconfigNotice && !kubeconfigNotice.ok && (
        <div className="alert">
          Could not update the kubeconfig.
          <span className="alert-hint">
            Si el error es de credenciales, renová la sesión de AWS en la página AWS.
          </span>
          <pre className="saml-log-output">
            {kubeconfigNotice.command}
            {'\n'}
            {kubeconfigNotice.output}
          </pre>
        </div>
      )}

      {kubeconfigNotice?.ok && <div className="alert alert-tight">Kubeconfig actualizado.</div>}

      {dataError && (
        <div className="alert">
          {dataError}
          <span className="alert-hint">
            It may be a permissions issue with the context <code>{context}</code>.
          </span>
        </div>
      )}

      {dataWarning && (
        <div className="alert alert-tight">
          Partial data. {dataWarning}
          <span className="alert-hint">
            The rest of the page loaded normally.
          </span>
        </div>
      )}

      <div className="grid grid-3">
        <Card title="Pods" hint={namespace || 'whole cluster'}>
          <span className="big-number">{pods.length}</span>
          <span className="muted">
            {running} running
            {unhealthy > 0 ? ` · ${unhealthy} with problems` : ''}
          </span>
        </Card>
        <Card title="Restarts">
          <span className="big-number">{restarts}</span>
          <span className="muted">sum of all containers</span>
        </Card>
        <Card title="Deployments">
          <span className="big-number">
            {readyDeployments}/{deployments.length}
          </span>
          <span className="muted">with all pods ready</span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {status && status.contexts.length > 1 && (
            <label className="field">
              <span>Context</span>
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
              <option value="">all</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          </label>

          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder="pod, deployment, image, node…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>

        <button className="btn btn-ghost" onClick={() => void loadData()} disabled={dataLoading || !reachable}>
          {dataLoading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      <div className="tabs">
        {(['pods', 'deployments', 'tunnels'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'pods' ? 'Pods' : item === 'deployments' ? 'Deployments' : 'Tunnels'}
            <span className="tab-count">
              {item === 'pods'
                ? pods.length
                : item === 'deployments'
                  ? deployments.length
                  : tunnels.length}
            </span>
          </button>
        ))}
      </div>

      {tab === 'pods' && (
        <div className="table-wrap">
          <table className="table table-fixed">
            <colgroup>
              <col />
              <col style={{ width: '90px' }} />
              <col style={{ width: '100px' }} />
              <col style={{ width: '55px' }} />
              <col style={{ width: '70px' }} />
              <col style={{ width: '300px' }} />
              <col style={{ width: '55px' }} />
              <col style={{ width: '110px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>Name</th>
                <th className="kube-ns-cell">Namespace</th>
                <th>Status</th>
                <th>Ready</th>
                <th className="num">Restarts</th>
                <th>Image</th>
                <th className="num">Age</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredPods.map((pod) => (
                <tr key={`${pod.namespace}/${pod.name}`}>
                  <td className="mono strong">
                    <button
                      className="kube-pod-name"
                      type="button"
                      title={pod.name}
                      onClick={() => setDetailPod(pod)}
                    >
                      {pod.name}
                    </button>
                  </td>
                  <td className="mono dim kube-ns-cell">{pod.namespace}</td>
                  <td>
                    <Badge status={pod.status} />
                  </td>
                  <td className="mono">{pod.ready}</td>
                  <td className={`num mono${pod.restarts > 0 ? ' text-warn' : ''}`}>{pod.restarts}</td>
                  <td
                    className="mono dim"
                    title={pod.containers.map((container) => container.image).join('\n')}
                  >
                    {pod.containers[0]?.image ?? '—'}
                    {pod.containers.length > 1 ? ` +${pod.containers.length - 1}` : ''}
                  </td>
                  <td className="num mono dim">{formatAge(pod.ageSeconds)}</td>
                  <td className="actions-cell">
                    <div className="kube-row-actions">
                      <button className="link-btn" onClick={() => openLogs(pod)}>
                        logs
                      </button>
                      <button className="link-btn" onClick={() => openTunnelForPod(pod)}>
                        forward
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredPods.length === 0 && (
            <p className="table-empty">{dataLoading ? 'Loading pods…' : 'No matching pods.'}</p>
          )}
        </div>
      )}

      {tab === 'deployments' && (
        <div className="table-wrap">
          <table className="table table-fixed">
            <colgroup>
              <col style={{ width: '240px' }} />
              <col style={{ width: '90px' }} />
              <col style={{ width: '80px' }} />
              <col style={{ width: '85px' }} />
              <col style={{ width: '85px' }} />
              <col />
              <col style={{ width: '55px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>Name</th>
                <th>Namespace</th>
                <th>Ready</th>
                <th className="num">Updated</th>
                <th className="num">Available</th>
                <th>Images</th>
                <th className="num">Age</th>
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
            <p className="table-empty">{dataLoading ? 'Loading deployments…' : 'No matching deployments.'}</p>
          )}
        </div>
      )}

      {tab === 'tunnels' && (
        <div className="kube-tunnels">
          {tunnelsError && <div className="alert">{tunnelsError}</div>}

          <Card title="New port forward">
            <div className="kube-tunnel-form">
              <label className="field">
                <span>Target</span>
                <select
                  value={tunnelForm.kind}
                  onChange={(event) =>
                    setTunnelForm((current) => ({
                      ...current,
                      kind: event.target.value as 'pod' | 'service' | 'deployment',
                      target: '',
                    }))
                  }
                >
                  <option value="pod">Pod</option>
                  <option value="service">Service</option>
                  <option value="deployment">Deployment</option>
                </select>
              </label>

              <label className="field">
                <span>Namespace</span>
                <input
                  list="kube-tunnel-namespaces"
                  value={tunnelForm.namespace}
                  placeholder="default"
                  onChange={(event) =>
                    setTunnelForm((current) => ({ ...current, namespace: event.target.value }))
                  }
                />
                <datalist id="kube-tunnel-namespaces">
                  {namespaces.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span>Name</span>
                <input
                  list="kube-tunnel-targets"
                  value={tunnelForm.target}
                  placeholder={
                    tunnelForm.kind === 'service' ? 'my-service' : 'my-pod'
                  }
                  onChange={(event) =>
                    setTunnelForm((current) => ({ ...current, target: event.target.value }))
                  }
                />
                <datalist id="kube-tunnel-targets">
                  {tunnelTargets.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </label>

              <label className="field">
                <span>Target port</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={tunnelForm.remotePort}
                  onChange={(event) =>
                    setTunnelForm((current) => ({ ...current, remotePort: event.target.value }))
                  }
                />
              </label>

              <label className="field">
                <span>Local port</span>
                <input
                  type="number"
                  min={0}
                  max={65535}
                  value={tunnelForm.localPort}
                  title="0 picks a free port"
                  onChange={(event) =>
                    setTunnelForm((current) => ({ ...current, localPort: event.target.value }))
                  }
                />
              </label>

              <button
                className="btn btn-primary"
                type="button"
                onClick={() => void startForward()}
                disabled={tunnelBusy === 'start'}
              >
                {tunnelBusy === 'start' ? 'Starting…' : 'Start tunnel'}
              </button>
            </div>
            <p className="sql-hint">
              Binds only to <code>127.0.0.1</code>. Use local port <code>0</code> to pick a free
              port automatically.
            </p>
          </Card>

          <Card title="Active tunnels">
            {tunnels.length === 0 ? (
              <p className="connection-empty">No active tunnels.</p>
            ) : (
              <div className="table-wrap">
                <table className="table table-fixed">
                  <colgroup>
                    <col style={{ width: '120px' }} />
                    <col />
                    <col style={{ width: '110px' }} />
                    <col style={{ width: '90px' }} />
                    <col style={{ width: '70px' }} />
                    <col style={{ width: '60px' }} />
                    <col style={{ width: '100px' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Local</th>
                      <th>Target</th>
                      <th>Namespace</th>
                      <th>Status</th>
                      <th className="num">Clients</th>
                      <th className="num">Age</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {tunnels.map((tunnel) => (
                      <tr key={tunnel.id}>
                        <td className="mono strong">127.0.0.1:{tunnel.localPort}</td>
                        <td className="mono dim" title={`${tunnel.kind}/${tunnel.target}:${tunnel.remotePort}`}>
                          {tunnel.kind}/{tunnel.target}:{tunnel.remotePort}
                        </td>
                        <td className="mono dim">{tunnel.namespace}</td>
                        <td>
                          <span
                            className={`badge badge-${
                              tunnel.status === 'running'
                                ? 'ok'
                                : tunnel.status === 'error'
                                  ? 'bad'
                                  : 'warn'
                            }`}
                            title={tunnel.lastError}
                          >
                            {tunnel.status}
                          </span>
                        </td>
                        <td className="num mono dim">{tunnel.clients}</td>
                        <td className="num mono dim">{isoAge(tunnel.startedAt)}</td>
                        <td className="actions-cell">
                          <button
                            className="link-btn link-btn-danger"
                            type="button"
                            disabled={Boolean(tunnelBusy)}
                            onClick={() => void stopForward(tunnel)}
                          >
                            Stop
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Log recordings">
            {recordings.length === 0 ? (
              <p className="connection-empty">
                Open a pod's logs and use <strong>Record to file</strong>.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Pod</th>
                      <th>File</th>
                      <th>Status</th>
                      <th className="num">Bytes</th>
                      <th className="num">Started</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {recordings.map((recording) => (
                      <tr key={recording.id}>
                        <td>
                          <div className="cell-stack">
                            <span className="mono strong">{recording.pod}</span>
                            <span className="sub">
                              {recording.namespace} / {recording.container}
                            </span>
                          </div>
                        </td>
                        <td className="mono dim kube-recording-file" title={recording.filePath}>
                          {recording.filePath}
                        </td>
                        <td>
                          <span
                            className={`badge badge-${
                              recording.status === 'recording'
                                ? 'ok'
                                : recording.status === 'error'
                                  ? 'bad'
                                  : 'neutral'
                            }`}
                            title={recording.lastError}
                          >
                            {recording.status}
                          </span>
                        </td>
                        <td className="num mono dim">{formatBytes(recording.bytes)}</td>
                        <td className="num mono dim">{isoAge(recording.startedAt)}</td>
                        <td className="actions-cell">
                          {recording.status === 'recording' && (
                            <button
                              className="link-btn link-btn-danger"
                              type="button"
                              onClick={() => void stopRecording(recording)}
                            >
                              Stop
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {detailPod && (
        <div className="drawer-backdrop" onClick={() => setDetailPod(null)}>
          <aside
            className="drawer kube-pod-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={`${detailPod.name} details`}
          >
            <header className="drawer-head">
              <div>
                <h2 className="mono">{detailPod.name}</h2>
                <p className="muted">
                  {detailPod.namespace} · {detailPod.node ?? 'no node'}
                </p>
              </div>
              <div className="jira-detail-head-actions">
                <Badge status={detailPod.status} />
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setDetailPod(null)}
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>
            </header>

            <div className="kube-manifest-actions">
              <button
                className="btn btn-sm"
                type="button"
                disabled={!manifest}
                onClick={() => void copyManifest()}
              >
                Copy YAML
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  openLogs(detailPod);
                  setDetailPod(null);
                }}
              >
                View logs
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  openTunnelForPod(detailPod);
                  setDetailPod(null);
                }}
              >
                Port forward
              </button>
            </div>

            <div className="jira-detail-body kube-manifest-body">
              {manifestError && <div className="alert">{manifestError}</div>}
              {!manifest && !manifestError && (
                <p className="connection-empty">Loading manifest…</p>
              )}
              {manifest && <pre className="k8s-manifest">{manifest}</pre>}
            </div>
          </aside>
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
              <button className="icon-btn" onClick={() => setLogPod(null)} aria-label="Close">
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
                  {logsLoading ? 'Loading…' : 'Refresh'}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => void copyLogs()} disabled={!logs}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
                {activeRecording ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => void stopRecording(activeRecording)}
                  >
                    Stop recording
                  </button>
                ) : (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => void startRecording()}
                  >
                    Record to file
                  </button>
                )}
              </div>
            </div>

            {activeRecording && (
              <p className="sql-hint kube-recording-hint" title={activeRecording.filePath}>
                Recording to {activeRecording.filePath}
              </p>
            )}

            {logsError ? (
              <div className="alert alert-tight">{logsError}</div>
            ) : (
              <pre className="log-view">{logsLoading && !logs ? 'Loading logs…' : logs || 'No logs.'}</pre>
            )}

            <footer className="drawer-foot">
              <span className="image-line" title={logPod.containers[0]?.image}>
                {logPod.containers[0]?.image ?? ''}
              </span>
              <span className="muted mono">last 200 lines</span>
            </footer>
          </aside>
        </div>
      )}

    </>
  );
}
