import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, PageHeader } from '../components';
import { useI18n } from '../lib/i18n';
import { pickSamlAccount, useSamlAccounts, useSamlLogin } from '../SamlLogin';
import {
  api,
  formatAge,
  formatBytes,
  type AwsResources,
  type AwsStatus,
} from '../lib/api';

type Tab = 'ec2' | 's3' | 'lambda' | 'alarms';

function ageFrom(iso: string | null): string {
  if (!iso) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return formatAge(seconds);
}

function dateFrom(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
}

function instanceTone(state: string): string {
  if (state === 'running') return 'ok';
  if (state === 'stopped' || state === 'stopping') return 'neutral';
  if (state === 'pending') return 'warn';
  return 'bad';
}

function SetupHelp({ error }: { error?: string }) {
  const { t } = useI18n();
  return (
    <>
      <Card title={t('AWS is not configured', 'AWS no está configurado')}>
        <p className="muted-block">
          {t(
            'The dashboard uses the same credentials as the AWS CLI: profiles from ',
            'El panel usa las mismas credenciales que la AWS CLI: perfiles de ',
          )}
          <code>~/.aws/config</code>
          {t(' and ', ' y ')}
          <code>~/.aws/credentials</code>
          {t(
            ', an active SSO session, or environment variables. It is read-only.',
            ', una sesión SSO activa o variables de entorno. Es de solo lectura.',
          )}
        </p>
        <pre className="snippet">{`# classic profile
aws configure --profile my-profile

# SSO profile
aws sso login --profile my-profile

# or environment variables
AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_REGION=us-east-1 npm run dev`}</pre>
        <p className="muted-block">
          {t(
            'Then reload this page. You can also set the default AWS profile, region, and endpoint in ',
            'Después recargá esta página. También podés configurar el perfil, la región y el endpoint de AWS por defecto en ',
          )}
          <strong>{t('Settings → Application', 'Configuración → Aplicación')}</strong>.
        </p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Aws() {
  const { t } = useI18n();
  const [status, setStatus] = useState<AwsStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [profile, setProfile] = useState('');
  const saml = useSamlAccounts();
  const { openSamlLogin, samlDrawer } = useSamlLogin(() => {
    void loadStatus(profile || undefined, region || undefined, true);
  });
  const [region, setRegion] = useState('');
  const [resources, setResources] = useState<AwsResources | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('ec2');
  const [search, setSearch] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadStatus = useCallback(async (nextProfile?: string, nextRegion?: string, silent = false) => {
    if (!silent) setStatusLoading(true);
    try {
      const data = await api.aws.status(nextProfile, nextRegion);
      setStatus(data);
      if (data.profile) setProfile(data.profile);
      else setProfile('');
      if (data.region) setRegion(data.region);
    } catch (err) {
      setStatus({
        configured: true,
        reachable: false,
        profile: nextProfile ?? null,
        account: null,
        arn: null,
        userId: null,
        region: nextRegion ?? '',
        regions: nextRegion ? [nextRegion] : [],
        profiles: [],
        error: err instanceof Error ? err.message : t('Could not query AWS', 'No se pudo consultar AWS'),
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const reachable = status?.reachable ?? false;

  const loadResources = useCallback(async () => {
    if (!reachable) return;
    setLoading(true);
    try {
      const data = await api.aws.resources(profile || undefined, region || undefined);
      setResources(data);
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not read AWS resources', 'No se pudieron leer los recursos de AWS'),
      );
      void loadStatus(profile || undefined, region || undefined, true);
    } finally {
      setLoading(false);
    }
  }, [profile, region, reachable, loadStatus, t]);

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void loadResources();
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadResources]);

  useEffect(() => {
    if (!status?.configured || status.reachable) return;
    const timer = setInterval(() => {
      if (!document.hidden) void loadStatus(profile || undefined, region || undefined, true);
    }, 20_000);
    return () => clearInterval(timer);
  }, [status?.configured, status?.reachable, profile, region, loadStatus]);

  const changeProfile = (next: string) => {
    setProfile(next);
    setRegion('');
    setResources(null);
    void loadStatus(next || undefined);
  };

  const term = search.trim().toLowerCase();

  const ec2 = resources?.ec2;
  const s3 = resources?.s3;
  const lambda = resources?.lambda;
  const alarms = resources?.alarms;

  const ec2Items = useMemo(
    () =>
      (ec2?.items ?? []).filter(
        (instance) =>
          !term ||
          instance.id.toLowerCase().includes(term) ||
          (instance.name ?? '').toLowerCase().includes(term) ||
          instance.state.toLowerCase().includes(term) ||
          instance.type.toLowerCase().includes(term) ||
          instance.az.toLowerCase().includes(term),
      ),
    [ec2, term],
  );
  const bucketItems = useMemo(
    () => (s3?.items ?? []).filter((bucket) => !term || bucket.name.toLowerCase().includes(term)),
    [s3, term],
  );
  const lambdaItems = useMemo(
    () =>
      (lambda?.items ?? []).filter(
        (fn) =>
          !term ||
          fn.name.toLowerCase().includes(term) ||
          fn.runtime.toLowerCase().includes(term),
      ),
    [lambda, term],
  );
  const alarmItems = useMemo(
    () =>
      (alarms?.items ?? []).filter(
        (alarm) =>
          !term ||
          alarm.name.toLowerCase().includes(term) ||
          alarm.metric.toLowerCase().includes(term) ||
          alarm.namespace.toLowerCase().includes(term),
      ),
    [alarms, term],
  );

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="aws"
          title="AWS"
          subtitle={t(
            'EC2, S3, Lambda, and CloudWatch alarms without leaving the dashboard.',
            'EC2, S3, Lambda y alarmas de CloudWatch sin salir del panel.',
          )}
          actions={<span className="pill pill-bad">{t('no credentials', 'sin credenciales')}</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  const profileLabel = status?.profile ?? t('environment variables', 'variables de entorno');
  const activeTab: Tab = tab;

  return (
    <>
      <PageHeader
        icon="aws"
        title="AWS"
        subtitle={
          status?.reachable
            ? `${status.account ?? '—'} · ${profileLabel} · ${status.region}`
            : t('Connecting to AWS…', 'Conectando a AWS…')
        }
        actions={
          <>
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading
                  ? t('updating…', 'actualizando…')
                  : t('updated {time}', 'actualizado {time}', {
                      time: lastUpdated.toLocaleTimeString('en-US'),
                    })}
              </span>
            )}
            <button
              className="btn"
              onClick={() => {
                void loadStatus(profile || undefined, region || undefined, true);
                void loadResources();
              }}
              disabled={loading}
            >
              {t('Refresh', 'Actualizar')}
            </button>
            <span
              className={`pill ${
                status?.reachable ? 'pill-ok' : status?.configured === false ? 'pill-muted' : 'pill-bad'
              }`}
            >
              {statusLoading
                ? t('connecting', 'conectando')
                : status?.reachable
                  ? t('connected', 'conectado')
                  : status?.configured === false
                    ? t('no credentials', 'sin credenciales')
                    : t('disconnected', 'desconectado')}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? t('Could not authenticate with AWS.', 'No se pudo autenticar con AWS.')}
          <span className="alert-hint">
            {t('If you use SSO, renew the session with ', 'Si usás SSO, renová la sesión con ')}
            <code>aws sso login --profile {status.profile ?? 'my-profile'}</code>.
            {t(
              ' Retrying automatically every 20 seconds.',
              ' Se reintenta automáticamente cada 20 segundos.',
            )}
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="toolbar">
        <div className="toolbar-group">
          {status && status.profiles.length > 0 && (
            <label className="field">
              <span>{t('Profile', 'Perfil')}</span>
              <select value={profile} onChange={(event) => changeProfile(event.target.value)}>
                <option value="">{t('automatic', 'automático')}</option>
                {status.profiles.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span>{t('Region', 'Región')}</span>
            <select value={region} onChange={(event) => setRegion(event.target.value)}>
              {status?.regions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>

          {(() => {
            const account = pickSamlAccount(saml, profile || null);
            return (
              <button
                className="btn"
                type="button"
                disabled={!account}
                title={account ? `saml2aws login -a ${account}` : t('No SAML accounts configured', 'No hay cuentas SAML configuradas')}
                onClick={() => {
                  if (account) openSamlLogin(account);
                }}
              >
                {t('SAML login', 'Login SAML')}
              </button>
            );
          })()}

          <label className="field grow">
            <span>{t('Search', 'Buscar')}</span>
            <input
              type="search"
              placeholder={
                activeTab === 'ec2'
                  ? t('name, id, type, state, AZ…', 'nombre, id, tipo, estado, AZ…')
                  : activeTab === 's3'
                    ? t('bucket…', 'bucket…')
                    : activeTab === 'lambda'
                      ? t('function, runtime…', 'función, runtime…')
                      : t('alarm, metric, namespace…', 'alarma, métrica, namespace…')
              }
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="tabs">
        {(['ec2', 's3', 'lambda', 'alarms'] as Tab[]).map((item) => (
          <button
            key={item}
            className={`tab${tab === item ? ' is-active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'ec2'
              ? 'EC2'
              : item === 's3'
                ? 'S3'
                : item === 'lambda'
                  ? 'Lambda'
                  : t('Alarms', 'Alarmas')}
            <span className="tab-count">
              {item === 'ec2'
                ? (ec2?.items.length ?? 0)
                : item === 's3'
                  ? (s3?.items.length ?? 0)
                  : item === 'lambda'
                    ? (lambda?.items.length ?? 0)
                    : (alarms?.items.length ?? 0)}
            </span>
          </button>
        ))}
      </div>

      {tab === 'ec2' && (
        <div className="table-wrap">
          {ec2?.error && <div className="alert alert-tight">{ec2.error}</div>}
          <table className="table">
            <thead>
              <tr>
                <th>{t('Name', 'Nombre')}</th>
                <th>{t('ID', 'ID')}</th>
                <th>{t('State', 'Estado')}</th>
                <th>{t('Type', 'Tipo')}</th>
                <th>{t('AZ', 'AZ')}</th>
                <th>{t('Private IP', 'IP privada')}</th>
                <th>{t('Public IP', 'IP pública')}</th>
                <th className="num">{t('Age', 'Antigüedad')}</th>
              </tr>
            </thead>
            <tbody>
              {ec2Items.map((instance) => (
                <tr key={instance.id}>
                  <td className="mono strong">{instance.name ?? '—'}</td>
                  <td className="mono dim">{instance.id}</td>
                  <td>
                    <span className={`badge badge-${instanceTone(instance.state)}`}>{instance.state}</span>
                  </td>
                  <td className="mono">{instance.type}</td>
                  <td className="mono dim">{instance.az}</td>
                  <td className="mono dim">{instance.privateIp ?? '—'}</td>
                  <td className="mono dim">{instance.publicIp ?? '—'}</td>
                  <td className="num mono dim">{ageFrom(instance.launchTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {ec2Items.length === 0 && !ec2?.error && (
            <p className="table-empty">
              {loading
                ? t('Loading instances…', 'Cargando instancias…')
                : t('No instances in this region.', 'No hay instancias en esta región.')}
            </p>
          )}
        </div>
      )}

      {tab === 's3' && (
        <div className="table-wrap">
          {s3?.error && <div className="alert alert-tight">{s3.error}</div>}
          <table className="table">
            <thead>
              <tr>
                <th>{t('Bucket', 'Bucket')}</th>
                <th>{t('Created', 'Creado')}</th>
                <th className="num">{t('Age', 'Antigüedad')}</th>
              </tr>
            </thead>
            <tbody>
              {bucketItems.map((bucket) => (
                <tr key={bucket.name}>
                  <td className="mono strong">{bucket.name}</td>
                  <td className="mono dim">{dateFrom(bucket.createdAt)}</td>
                  <td className="num mono dim">{ageFrom(bucket.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {bucketItems.length === 0 && !s3?.error && (
            <p className="table-empty">
              {loading ? t('Loading buckets…', 'Cargando buckets…') : t('No buckets.', 'No hay buckets.')}
            </p>
          )}
        </div>
      )}

      {tab === 'lambda' && (
        <div className="table-wrap">
          {lambda?.error && <div className="alert alert-tight">{lambda.error}</div>}
          <table className="table">
            <thead>
              <tr>
                <th>{t('Function', 'Función')}</th>
                <th>{t('Runtime', 'Runtime')}</th>
                <th className="num">{t('Memory', 'Memoria')}</th>
                <th className="num">{t('Timeout', 'Timeout')}</th>
                <th className="num">{t('Code', 'Código')}</th>
                <th className="num">{t('Modified', 'Modificado')}</th>
              </tr>
            </thead>
            <tbody>
              {lambdaItems.map((fn) => (
                <tr key={fn.name}>
                  <td className="mono strong">{fn.name}</td>
                  <td className="mono dim">{fn.runtime}</td>
                  <td className="num mono">{fn.memorySize} MB</td>
                  <td className="num mono">{fn.timeout}s</td>
                  <td className="num mono dim">{formatBytes(fn.codeSize)}</td>
                  <td className="num mono dim">{ageFrom(fn.lastModified)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {lambdaItems.length === 0 && !lambda?.error && (
            <p className="table-empty">
              {loading
                ? t('Loading functions…', 'Cargando funciones…')
                : t('No Lambda functions.', 'No hay funciones Lambda.')}
            </p>
          )}
        </div>
      )}

      {tab === 'alarms' && (
        <div className="table-wrap">
          {alarms?.error && <div className="alert alert-tight">{alarms.error}</div>}
          <table className="table table-fixed">
            <colgroup>
              <col />
              <col style={{ width: '100px' }} />
              <col style={{ width: '170px' }} />
              <col style={{ width: '140px' }} />
              <col style={{ width: '120px' }} />
              <col style={{ width: '80px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>{t('Alarm', 'Alarma')}</th>
                <th>{t('State', 'Estado')}</th>
                <th>{t('Metric', 'Métrica')}</th>
                <th>{t('Namespace', 'Namespace')}</th>
                <th>{t('Condition', 'Condición')}</th>
                <th className="num">{t('Updated', 'Actualizada')}</th>
              </tr>
            </thead>
            <tbody>
              {alarmItems.map((alarm) => (
                <tr key={alarm.name}>
                  <td className="mono strong">{alarm.name}</td>
                  <td>
                    <span className="badge badge-bad">{alarm.state}</span>
                  </td>
                  <td className="mono">{alarm.metric}</td>
                  <td className="mono dim" title={alarm.namespace}>{alarm.namespace}</td>
                  <td className="mono dim">
                    {alarm.comparison}
                    {alarm.threshold !== null ? ` ${alarm.threshold}` : ''}
                  </td>
                  <td className="num mono dim">{ageFrom(alarm.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {alarmItems.length === 0 && !alarms?.error && (
            <p className="table-empty">
              {loading
                ? t('Loading alarms…', 'Cargando alarmas…')
                : t('No alarms in ALARM state. 🎉', 'No hay alarmas en estado ALARM. 🎉')}
            </p>
          )}
        </div>
      )}

      {samlDrawer}
    </>
  );
}
