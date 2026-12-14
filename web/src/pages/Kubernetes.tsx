import { useCallback, useEffect, useMemo, useState } from 'react';
import { useIntegrationAccounts } from '../accounts';
import { Card } from '../components';
import { useI18n } from '../lib/i18n';
import { useUI } from '../ui';
import {
  api,
  formatAge,
  formatBytes,
  type Deployment,
  type KubeLogRecording,
  type KubeSecret,
  type KubeSecretDetail,
  type KubeStatus,
  type KubeTunnel,
  type Pod,
} from '../lib/api';

type Tab = 'pods' | 'deployments' | 'secrets' | 'tunnels';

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
  const { t } = useI18n();
  return (
    <Card title={t('kubeconfig is missing', 'Falta el kubeconfig')}>
      <p className="muted-block">
        {t('The dashboard reads the cluster with ', 'El panel lee el clúster con ')}
        <code>@kubernetes/client-node</code>
        {t(', so it does not need ', ', así que no necesita ')}
        <code>kubectl</code>
        {t(
          ' installed. Add a Kubernetes kubeconfig in ',
          ' instalado. Agregá un kubeconfig de Kubernetes en ',
        )}
        <strong>{t('Settings → Integrations', 'Configuración → Integraciones')}</strong>
        {t(
          ' with its kubeconfig path and optional context, or set a default kubeconfig in ',
          ' con su ruta de kubeconfig y un contexto opcional, o configurá un kubeconfig por defecto en ',
        )}
        <strong>{t('Settings → Application', 'Configuración → Aplicación')}</strong>.
      </p>
      <p className="muted-block">
        {t(
          'Then reload this page. Cluster browsing is read-only; tunnels and log recordings are handled locally.',
          'Después recargá esta página. La navegación del clúster es de solo lectura; los túneles y las grabaciones de logs se manejan localmente.',
        )}
      </p>
    </Card>
  );
}

export default function Kubernetes() {
  const { t } = useI18n();
  const ui = useUI();
  const { accounts, accountId, setAccountId } = useIntegrationAccounts(
    'k8s',
    'xj-k8s-account',
  );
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
  const [secrets, setSecrets] = useState<KubeSecret[]>([]);
  const [detailSecret, setDetailSecret] = useState<KubeSecret | null>(null);
  const [secretDetail, setSecretDetail] = useState<KubeSecretDetail | null>(null);
  const [secretDetailLoading, setSecretDetailLoading] = useState(false);
  const [secretDetailError, setSecretDetailError] = useState<string | null>(null);
  const [secretRevealed, setSecretRevealed] = useState(false);
  const [copiedSecretKey, setCopiedSecretKey] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataWarning, setDataWarning] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [, setLastUpdated] = useState<Date | null>(null);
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
      setTunnelsError(
        err instanceof Error ? err.message : t('Could not load tunnels', 'No se pudieron cargar los túneles'),
      );
    }
  }, [accountId, t]);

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
        error: err instanceof Error ? err.message : t('Could not query the API', 'No se pudo consultar la API'),
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, [accountId, t]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    setContext('');
    setNamespace('');
    setPods([]);
    setDeployments([]);
    setSecrets([]);
    setDetailSecret(null);
  }, [accountId]);

  const clusterSelector =
    accounts.length > 1 ? (
      <label className="field">
        <span>{t('Cluster', 'Clúster')}</span>
        <select
          value={accountId ?? ''}
          onChange={(event) => {
            const next = event.target.value ? Number(event.target.value) : null;
            setAccountId(next);
          }}
        >
          {accounts.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </select>
      </label>
    ) : null;

  const reachable = status?.reachable ?? false;

  const loadData = useCallback(async () => {
    if (!reachable) return;
    setDataLoading(true);
    // A forbidden resource must not hide the ones that did load.
    const [p, d, s, ns] = await Promise.allSettled([
      api.k8s.pods(context, namespace, accountId ?? undefined),
      api.k8s.deployments(context, namespace, accountId ?? undefined),
      api.k8s.secrets(context, namespace, accountId ?? undefined),
      api.k8s.namespaces(context, accountId ?? undefined),
    ]);

    if (p.status === 'fulfilled') setPods(p.value);
    if (d.status === 'fulfilled') setDeployments(d.value);
    if (s.status === 'fulfilled') setSecrets(s.value);
    if (ns.status === 'fulfilled') setNamespaces(ns.value);
    if (ns.status === 'rejected') setNamespaces([]);

    const failures = [
      ['pods', p],
      ['deployments', d],
      ['secrets', s],
    ].filter(([, result]) => (result as PromiseSettledResult<unknown>).status === 'rejected');

    if (p.status === 'rejected') setPods([]);
    if (d.status === 'rejected') setDeployments([]);
    if (s.status === 'rejected') setSecrets([]);

    if (failures.length === 0) {
      setDataError(null);
      setDataWarning(null);
    } else if (failures.length === 3) {
      const first = failures[0]?.[1] as PromiseRejectedResult;
      setDataError(
        first.reason instanceof Error
          ? first.reason.message
          : t('Could not read the cluster', 'No se pudo leer el clúster'),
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
  }, [accountId, context, namespace, reachable, loadStatus, t]);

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
        output: err instanceof Error ? err.message : t('Could not update the kubeconfig', 'No se pudo actualizar el kubeconfig'),
      });
    } finally {
      setKubeconfigBusy(false);
    }
  }, [accountId, context, loadStatus, t]);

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
          setManifestError(
            err instanceof Error ? err.message : t('Could not read the manifest', 'No se pudo leer el manifiesto'),
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [detailPod, context, accountId, t]);

  useEffect(() => {
    if (!detailSecret) return;
    let alive = true;
    setSecretDetail(null);
    setSecretDetailError(null);
    setSecretRevealed(false);
    setSecretDetailLoading(true);
    api.k8s
      .secret(
        detailSecret.namespace,
        detailSecret.name,
        context || undefined,
        accountId ?? undefined,
      )
      .then((data) => {
        if (alive) setSecretDetail(data);
      })
      .catch((err: unknown) => {
        if (alive) {
          setSecretDetailError(
            err instanceof Error
              ? err.message
              : t('Could not read the secret', 'No se pudo leer el secret'),
          );
        }
      })
      .finally(() => {
        if (alive) setSecretDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [detailSecret, context, accountId, t]);

  const copySecretValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedSecretKey(key);
      ui.toast(t('Secret value copied', 'Valor del secret copiado'), 'ok');
      window.setTimeout(
        () => setCopiedSecretKey((current) => (current === key ? null : current)),
        1500,
      );
    } catch {
      ui.toast(
        t('Could not copy the secret value', 'No se pudo copiar el valor del secret'),
        'danger',
      );
    }
  };

  const copyManifest = async () => {
    if (!manifest) return;
    try {
      await navigator.clipboard.writeText(manifest);
      ui.toast(t('Manifest copied', 'Manifest copiado'));
    } catch {
      ui.toast(t('Could not copy the manifest', 'No se pudo copiar el manifest'), 'danger');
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
      setLogsError(
        err instanceof Error ? err.message : t('Could not read the logs', 'No se pudieron leer los logs'),
      );
    } finally {
      setLogsLoading(false);
    }
  }, [accountId, context, logPod, logContainer, t]);

  useEffect(() => {
    if (logPod) void loadLogs();
  }, [logPod, logContainer, loadLogs]);

  // Escape closes the open panel first, before anything else reacts.
  useEffect(() => {
    if (!detailPod && !logPod && !detailSecret) return;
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
      if (detailSecret) setDetailSecret(null);
      else if (detailPod) setDetailPod(null);
      else setLogPod(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [detailPod, detailSecret, logPod]);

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
      title: t('Record logs to file', 'Grabar logs a archivo'),
      label: t('File path', 'Ruta del archivo'),
      initialValue: defaultPath,
      confirmLabel: t('Start recording', 'Iniciar grabación'),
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
      ui.toast(t('Recording logs to {path}', 'Grabando logs en {path}', { path: recording.filePath }), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error ? err.message : t('Could not start recording', 'No se pudo iniciar la grabación'),
        'danger',
      );
    }
  };

  const stopRecording = async (recording: KubeLogRecording) => {
    try {
      const result = await api.k8s.recordings.stop(recording.id);
      setRecordings((current) =>
        current.map((item) => (item.id === recording.id ? result.recording : item)),
      );
      ui.toast(t('Log recording stopped', 'Grabación de logs detenida'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error ? err.message : t('Could not stop recording', 'No se pudo detener la grabación'),
        'danger',
      );
    }
  };

  const startForward = async () => {
    const namespaceValue = tunnelForm.namespace.trim();
    const target = tunnelForm.target.trim();
    const remotePort = Number(tunnelForm.remotePort);
    const localPort = Number(tunnelForm.localPort || 0);
    if (!namespaceValue || !target || !Number.isInteger(remotePort) || remotePort < 1) {
      setTunnelsError(
        t('Enter a namespace, target, and target port.', 'Ingresá un namespace, un destino y un puerto de destino.'),
      );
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
        t('Forwarding 127.0.0.1:{localPort} to {target}:{remotePort}', 'Redirigiendo 127.0.0.1:{localPort} a {target}:{remotePort}', {
          localPort: tunnel.localPort,
          target: tunnel.target,
          remotePort: tunnel.remotePort,
        }),
        'ok',
      );
      setTunnelForm((current) => ({ ...current, target: '' }));
    } catch (err) {
      setTunnelsError(
        err instanceof Error ? err.message : t('Could not start tunnel', 'No se pudo iniciar el túnel'),
      );
    } finally {
      setTunnelBusy(null);
    }
  };

  const stopForward = async (tunnel: KubeTunnel) => {
    const ok = await ui.confirm({
      title: t('Stop tunnel to {target}:{port}?', '¿Detener el túnel a {target}:{port}?', {
        target: tunnel.target,
        port: tunnel.remotePort,
      }),
      message: t('Local port 127.0.0.1:{port} will be closed.', 'Se cerrará el puerto local 127.0.0.1:{port}.', {
        port: tunnel.localPort,
      }),
      confirmLabel: t('Stop tunnel', 'Detener túnel'),
      danger: true,
    });
    if (!ok) return;
    setTunnelBusy(tunnel.id);
    try {
      await api.k8s.tunnels.stop(tunnel.id);
      setTunnels((current) => current.filter((item) => item.id !== tunnel.id));
      ui.toast(t('Tunnel stopped', 'Túnel detenido'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error ? err.message : t('Could not stop tunnel', 'No se pudo detener el túnel'),
        'danger',
      );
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
  const filteredSecrets = useMemo(
    () =>
      secrets.filter(
        (secret) =>
          !term ||
          secret.name.toLowerCase().includes(term) ||
          secret.namespace.toLowerCase().includes(term) ||
          secret.type.toLowerCase().includes(term) ||
          secret.keys.some((key) => key.toLowerCase().includes(term)),
      ),
    [secrets, term],
  );
  if (!statusLoading && status && !status.configured) {
    return (
      <>
        {clusterSelector && (
          <div className="toolbar">
            <div className="toolbar-group">{clusterSelector}</div>
          </div>
        )}
        <SetupHelp />
        {status.error && <div className="alert mt">{status.error}</div>}
      </>
    );
  }

  return (
    <>

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? t('Could not talk to the cluster.', 'No se pudo comunicar con el clúster.')}
          <span className="alert-hint">
            {t(
              'Check that the context ',
              'Verificá que el contexto ',
            )}
            <code>{status.context}</code>
            {t(
              ' is reachable from this machine. Retrying automatically every 15 seconds.',
              ' sea accesible desde esta máquina. Se reintenta automáticamente cada 15 segundos.',
            )}
          </span>
          {status.refreshMode !== 'none' && (
            <button
              className="btn btn-sm mt"
              type="button"
              disabled={kubeconfigBusy}
              onClick={() => void refreshKubeconfig()}
            >
              {kubeconfigBusy ? t('Updating…', 'Actualizando…') : t('Update kubeconfig', 'Actualizar kubeconfig')}
            </button>
          )}
        </div>
      )}

      {kubeconfigNotice && !kubeconfigNotice.ok && (
        <div className="alert">
          {t('Could not update the kubeconfig.', 'No se pudo actualizar el kubeconfig.')}
          <span className="alert-hint">
            {t(
              'If the error is about credentials, renew the AWS session on the AWS page.',
              'Si el error es de credenciales, renová la sesión de AWS en la página AWS.',
            )}
          </span>
          <pre className="saml-log-output">
            {kubeconfigNotice.command}
            {'\n'}
            {kubeconfigNotice.output}
          </pre>
        </div>
      )}

      {kubeconfigNotice?.ok && (
        <div className="alert alert-tight">
          {t('Kubeconfig updated.', 'Kubeconfig actualizado.')}
        </div>
      )}

      {dataError && (
        <div className="alert">
          {dataError}
          <span className="alert-hint">
            {t('It may be a permissions issue with the context ', 'Puede ser un problema de permisos con el contexto ')}
            <code>{context}</code>.
          </span>
        </div>
      )}

      {dataWarning && (
        <div className="alert alert-tight">
          {t('Partial data.', 'Datos parciales.')} {dataWarning}
          <span className="alert-hint">
            {t('The rest of the page loaded normally.', 'El resto de la página se cargó normalmente.')}
          </span>
        </div>
      )}

      <div className="toolbar">
        <div className="toolbar-group">
          {clusterSelector}

          {status && status.contexts.length > 1 && (
            <label className="field">
              <span>{t('Context', 'Contexto')}</span>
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
            <span>{t('Namespace', 'Namespace')}</span>
            <select value={namespace} onChange={(event) => setNamespace(event.target.value)}>
              <option value="">{t('all', 'todos')}</option>
              {namespaces.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          </label>

          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              type="search"
              placeholder={t(
                'pod, deployment, secret, image…',
                'pod, deployment, secret, imagen…',
              )}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>

        <button className="btn btn-ghost" onClick={() => void loadData()} disabled={dataLoading || !reachable}>
          {dataLoading ? t('Loading…', 'Cargando…') : t('Refresh', 'Actualizar')}
        </button>
      </div>

      <div className="tabs">
        {(['pods', 'deployments', 'secrets', 'tunnels'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'pods'
              ? t('Pods', 'Pods')
              : item === 'deployments'
                ? t('Deployments', 'Deployments')
                : item === 'secrets'
                  ? t('Secrets', 'Secrets')
                  : t('Tunnels', 'Túneles')}
            <span className="tab-count">
              {item === 'pods'
                ? pods.length
                : item === 'deployments'
                  ? deployments.length
                  : item === 'secrets'
                    ? secrets.length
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
              <col />
              <col style={{ width: '55px' }} />
              <col style={{ width: '110px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Name', 'Nombre')}</th>
                <th className="kube-ns-cell">{t('Namespace', 'Namespace')}</th>
                <th>{t('Status', 'Estado')}</th>
                <th>{t('Ready', 'Listos')}</th>
                <th className="num">{t('Restarts', 'Reinicios')}</th>
                <th>{t('Image', 'Imagen')}</th>
                <th className="num">{t('Age', 'Antigüedad')}</th>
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
                        {t('logs', 'logs')}
                      </button>
                      <button className="link-btn" onClick={() => openTunnelForPod(pod)}>
                        {t('forward', 'redirigir')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredPods.length === 0 && (
            <p className="table-empty">
              {dataLoading ? t('Loading pods…', 'Cargando pods…') : t('No matching pods.', 'No hay pods que coincidan.')}
            </p>
          )}
        </div>
      )}

      {tab === 'deployments' && (
        <div className="table-wrap">
          <table className="table table-fixed">
            <colgroup>
              <col />
              <col style={{ width: '90px' }} />
              <col style={{ width: '80px' }} />
              <col style={{ width: '85px' }} />
              <col style={{ width: '85px' }} />
              <col />
              <col style={{ width: '72px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Name', 'Nombre')}</th>
                <th>{t('Namespace', 'Namespace')}</th>
                <th>{t('Ready', 'Listos')}</th>
                <th className="num">{t('Updated', 'Actualizados')}</th>
                <th className="num">{t('Available', 'Disponibles')}</th>
                <th>{t('Images', 'Imágenes')}</th>
                <th className="num">{t('Age', 'Antigüedad')}</th>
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
            <p className="table-empty">
              {dataLoading
                ? t('Loading deployments…', 'Cargando deployments…')
                : t('No matching deployments.', 'No hay deployments que coincidan.')}
            </p>
          )}
        </div>
      )}

      {tab === 'secrets' && (
        <div className="table-wrap">
          <table className="table table-fixed">
            <colgroup>
              <col />
              <col style={{ width: '130px' }} />
              <col style={{ width: '210px' }} />
              <col />
              <col style={{ width: '80px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Name', 'Nombre')}</th>
                <th className="kube-ns-cell">{t('Namespace', 'Namespace')}</th>
                <th>{t('Type', 'Tipo')}</th>
                <th>{t('Keys', 'Claves')}</th>
                <th className="num">{t('Age', 'Antigüedad')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredSecrets.map((secret) => (
                <tr key={`${secret.namespace}/${secret.name}`}>
                  <td className="mono strong">
                    <button
                      className="kube-pod-name"
                      type="button"
                      title={secret.name}
                      onClick={() => setDetailSecret(secret)}
                    >
                      {secret.name}
                    </button>
                  </td>
                  <td className="mono dim kube-ns-cell">{secret.namespace}</td>
                  <td className="mono dim" title={secret.type}>
                    {secret.type}
                  </td>
                  <td className="mono dim" title={secret.keys.join('\n')}>
                    {secret.keys.length === 0
                      ? '—'
                      : `${secret.keys.slice(0, 3).join(', ')}${
                          secret.keys.length > 3
                            ? ` +${secret.keys.length - 3}`
                            : ''
                        }`}
                  </td>
                  <td className="num mono dim">{formatAge(secret.ageSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredSecrets.length === 0 && (
            <p className="table-empty">
              {dataLoading
                ? t('Loading secrets…', 'Cargando secrets…')
                : t('No matching secrets.', 'No hay secrets que coincidan.')}
            </p>
          )}
        </div>
      )}

      {tab === 'tunnels' && (
        <div className="kube-tunnels">
          {tunnelsError && <div className="alert">{tunnelsError}</div>}

          <Card title={t('New port forward', 'Nuevo port forward')}>
            <div className="kube-tunnel-form">
              <label className="field">
                <span>{t('Target', 'Destino')}</span>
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
                  <option value="pod">{t('Pod', 'Pod')}</option>
                  <option value="service">{t('Service', 'Service')}</option>
                  <option value="deployment">{t('Deployment', 'Deployment')}</option>
                </select>
              </label>

              <label className="field">
                <span>{t('Namespace', 'Namespace')}</span>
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
                <span>{t('Name', 'Nombre')}</span>
                <input
                  list="kube-tunnel-targets"
                  value={tunnelForm.target}
                  placeholder={
                    tunnelForm.kind === 'service'
                      ? t('my-service', 'mi-servicio')
                      : t('my-pod', 'mi-pod')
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
                <span>{t('Target port', 'Puerto de destino')}</span>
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
                <span>{t('Local port', 'Puerto local')}</span>
                <input
                  type="number"
                  min={0}
                  max={65535}
                  value={tunnelForm.localPort}
                  title={t('0 picks a free port', '0 elige un puerto libre')}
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
                {tunnelBusy === 'start' ? t('Starting…', 'Iniciando…') : t('Start tunnel', 'Iniciar túnel')}
              </button>
            </div>
            <p className="sql-hint">
              {t('Binds only to ', 'Se vincula solo a ')}
              <code>127.0.0.1</code>
              {t('. Use local port ', '. Usá el puerto local ')}
              <code>0</code>
              {t(' to pick a free port automatically.', ' para elegir un puerto libre automáticamente.')}
            </p>
          </Card>

          <Card title={t('Active tunnels', 'Túneles activos')}>
            {tunnels.length === 0 ? (
              <p className="connection-empty">{t('No active tunnels.', 'No hay túneles activos.')}</p>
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
                      <th>{t('Local', 'Local')}</th>
                      <th>{t('Target', 'Destino')}</th>
                      <th>{t('Namespace', 'Namespace')}</th>
                      <th>{t('Status', 'Estado')}</th>
                      <th className="num">{t('Clients', 'Clientes')}</th>
                      <th className="num">{t('Age', 'Antigüedad')}</th>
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
                            {t('Stop', 'Detener')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title={t('Log recordings', 'Grabaciones de logs')}>
            {recordings.length === 0 ? (
              <p className="connection-empty">
                {t("Open a pod's logs and use ", 'Abrí los logs de un pod y usá ')}
                <strong>{t('Record to file', 'Grabar a archivo')}</strong>.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('Pod', 'Pod')}</th>
                      <th>{t('File', 'Archivo')}</th>
                      <th>{t('Status', 'Estado')}</th>
                      <th className="num">{t('Bytes', 'Bytes')}</th>
                      <th className="num">{t('Started', 'Iniciada')}</th>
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
                              {t('Stop', 'Detener')}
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
            aria-label={t('{name} details', 'Detalles de {name}', { name: detailPod.name })}
          >
            <header className="drawer-head">
              <div>
                <h2 className="mono">{detailPod.name}</h2>
                <p className="muted">
                  {detailPod.namespace} · {detailPod.node ?? t('no node', 'sin nodo')}
                </p>
              </div>
              <div className="jira-detail-head-actions">
                <Badge status={detailPod.status} />
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setDetailPod(null)}
                  aria-label={t('Close', 'Cerrar')}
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
                {t('Copy YAML', 'Copiar YAML')}
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  openLogs(detailPod);
                  setDetailPod(null);
                }}
              >
                {t('View logs', 'Ver logs')}
              </button>
              <button
                className="btn btn-sm"
                type="button"
                onClick={() => {
                  openTunnelForPod(detailPod);
                  setDetailPod(null);
                }}
              >
                {t('Port forward', 'Port forward')}
              </button>
            </div>

            <div className="jira-detail-body kube-manifest-body">
              {manifestError && <div className="alert">{manifestError}</div>}
              {!manifest && !manifestError && (
                <p className="connection-empty">{t('Loading manifest…', 'Cargando manifiesto…')}</p>
              )}
              {manifest && <pre className="k8s-manifest">{manifest}</pre>}
            </div>
          </aside>
        </div>
      )}

      {detailSecret && (
        <div className="drawer-backdrop" onClick={() => setDetailSecret(null)}>
          <aside
            className="drawer kube-secret-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={t('{name} details', 'Detalles de {name}', {
              name: detailSecret.name,
            })}
          >
            <header className="drawer-head">
              <div>
                <h2 className="mono">{detailSecret.name}</h2>
                <p className="muted">
                  {detailSecret.namespace} · {detailSecret.type} ·{' '}
                  {t('{count} keys', '{count} claves', {
                    count: detailSecret.keys.length,
                  })}
                </p>
              </div>
              <div className="jira-detail-head-actions">
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={!secretDetail}
                  onClick={() => setSecretRevealed((value) => !value)}
                >
                  {secretRevealed
                    ? t('Hide values', 'Ocultar valores')
                    : t('Show values', 'Mostrar valores')}
                </button>
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setDetailSecret(null)}
                  aria-label={t('Close', 'Cerrar')}
                >
                  ✕
                </button>
              </div>
            </header>

            <div className="jira-detail-body kube-secret-body">
              {secretDetailError && <div className="alert">{secretDetailError}</div>}
              {secretDetailLoading && !secretDetail && (
                <p className="connection-empty">
                  {t('Reading secret…', 'Leyendo secret…')}
                </p>
              )}
              {secretDetail && (
                <>
                  <div className="kube-secret-meta">
                    <span>
                      <strong>{t('Type', 'Tipo')}</strong>{' '}
                      <span className="mono">{secretDetail.type}</span>
                    </span>
                    <span>
                      <strong>{t('Keys', 'Claves')}</strong>{' '}
                      {secretDetail.keys.length}
                    </span>
                    <span>
                      <strong>{t('Age', 'Antigüedad')}</strong>{' '}
                      {formatAge(secretDetail.ageSeconds)}
                    </span>
                  </div>
                  <div className="kube-secret-values">
                    {secretDetail.data.map((entry) => (
                      <section className="kube-secret-value-card" key={entry.key}>
                        <header>
                          <span className="mono strong">{entry.key}</span>
                          {secretRevealed && (
                            <button
                              className="link-btn"
                              type="button"
                              onClick={() =>
                                void copySecretValue(entry.key, entry.value)
                              }
                            >
                              {copiedSecretKey === entry.key
                                ? t('Copied', 'Copiado')
                                : t('Copy', 'Copiar')}
                            </button>
                          )}
                        </header>
                        {secretRevealed ? (
                          <pre className="kube-secret-value">
                            {entry.value || '—'}
                          </pre>
                        ) : (
                          <div className="kube-secret-hidden" aria-hidden="true">
                            ••••••••••••
                          </div>
                        )}
                      </section>
                    ))}
                    {secretDetail.data.length === 0 && (
                      <p className="connection-empty">
                        {t(
                          'This secret has no data.',
                          'Este secret no tiene datos.',
                        )}
                      </p>
                    )}
                  </div>
                </>
              )}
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
                  {logPod.namespace} · {logPod.status} ·{' '}
                  {t('{ready} ready', '{ready} listos', { ready: logPod.ready })}
                </p>
              </div>
              <button
                className="icon-btn"
                onClick={() => setLogPod(null)}
                aria-label={t('Close', 'Cerrar')}
              >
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
                <span className="mono dim">
                  {logPod.containers[0]?.name ?? t('container', 'contenedor')}
                </span>
              )}
              <div className="drawer-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => void loadLogs()} disabled={logsLoading}>
                  {logsLoading ? t('Loading…', 'Cargando…') : t('Refresh', 'Actualizar')}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => void copyLogs()} disabled={!logs}>
                  {copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}
                </button>
                {activeRecording ? (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => void stopRecording(activeRecording)}
                  >
                    {t('Stop recording', 'Detener grabación')}
                  </button>
                ) : (
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => void startRecording()}
                  >
                    {t('Record to file', 'Grabar a archivo')}
                  </button>
                )}
              </div>
            </div>

            {activeRecording && (
              <p className="sql-hint kube-recording-hint" title={activeRecording.filePath}>
                {t('Recording to {path}', 'Grabando en {path}', { path: activeRecording.filePath })}
              </p>
            )}

            {logsError ? (
              <div className="alert alert-tight">{logsError}</div>
            ) : (
              <pre className="log-view">
                {logsLoading && !logs
                  ? t('Loading logs…', 'Cargando logs…')
                  : logs || t('No logs.', 'Sin logs.')}
              </pre>
            )}

            <footer className="drawer-foot">
              <span className="image-line" title={logPod.containers[0]?.image}>
                {logPod.containers[0]?.image ?? ''}
              </span>
              <span className="muted mono">{t('last 200 lines', 'últimas 200 líneas')}</span>
            </footer>
          </aside>
        </div>
      )}

    </>
  );
}
