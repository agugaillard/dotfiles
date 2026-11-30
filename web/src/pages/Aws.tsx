import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, PageHeader } from '../components';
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
  return (
    <>
      <Card title="AWS is not configured">
        <p className="muted-block">
          The dashboard uses the same credentials as the AWS CLI: profiles from <code>~/.aws/config</code> and{' '}
          <code>~/.aws/credentials</code>, an active SSO session, or environment variables. It is read-only.
        </p>
        <pre className="snippet">{`# classic profile
aws configure --profile my-profile

# SSO profile
aws sso login --profile my-profile

# or environment variables
AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=... AWS_REGION=us-east-1 npm run dev`}</pre>
        <p className="muted-block">
          Then reload this page. You can also set the default AWS profile, region, and endpoint
          in <strong>Settings → Application</strong>.
        </p>
      </Card>
      {error && <div className="alert mt">{error}</div>}
    </>
  );
}

export default function Aws() {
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
        error: err instanceof Error ? err.message : 'Could not query AWS',
      });
    } finally {
      if (!silent) setStatusLoading(false);
    }
  }, []);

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
      setError(err instanceof Error ? err.message : 'Could not read AWS resources');
      void loadStatus(profile || undefined, region || undefined, true);
    } finally {
      setLoading(false);
    }
  }, [profile, region, reachable, loadStatus]);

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

  const running = (ec2?.items ?? []).filter((instance) => instance.state === 'running').length;

  if (!statusLoading && status && !status.configured) {
    return (
      <>
        <PageHeader
          icon="aws"
          title="AWS"
          subtitle="EC2, S3, Lambda, and CloudWatch alarms without leaving the dashboard."
          actions={<span className="pill pill-bad">no credentials</span>}
        />
        <SetupHelp error={status.error} />
      </>
    );
  }

  const profileLabel = status?.profile ?? 'environment variables';
  const activeTab: Tab = tab;

  return (
    <>
      <PageHeader
        icon="aws"
        title="AWS"
        subtitle={
          status?.reachable
            ? `${status.account ?? '—'} · ${profileLabel} · ${status.region}`
            : 'Connecting to AWS…'
        }
        actions={
          <>
            {lastUpdated && (
              <span className="meta-info muted mono">
                {loading ? 'updating…' : `updated ${lastUpdated.toLocaleTimeString('en-US')}`}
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
              Refresh
            </button>
            <span
              className={`pill ${
                status?.reachable ? 'pill-ok' : status?.configured === false ? 'pill-muted' : 'pill-bad'
              }`}
            >
              {statusLoading
                ? 'connecting'
                : status?.reachable
                  ? 'connected'
                  : status?.configured === false
                    ? 'no credentials'
                    : 'disconnected'}
            </span>
          </>
        }
      />

      {status?.configured && !status.reachable && (
        <div className="alert">
          {status.error ?? 'Could not authenticate with AWS.'}
          <span className="alert-hint">
            If you use SSO, renew the session with <code>aws sso login --profile {status.profile ?? 'my-profile'}</code>.
            Retrying automatically every 20 seconds.
          </span>
        </div>
      )}

      {error && <div className="alert">{error}</div>}

      <div className="grid grid-4">
        <Card title="EC2" hint={status?.region}>
          <span className="big-number">{ec2?.error ? '—' : (ec2?.items.length ?? 0)}</span>
          <span className="muted">{ec2?.error ? 'no data' : `${running} running`}</span>
        </Card>
        <Card title="S3">
          <span className="big-number">{s3?.error ? '—' : (s3?.items.length ?? 0)}</span>
          <span className="muted">buckets</span>
        </Card>
        <Card title="Lambda">
          <span className="big-number">{lambda?.error ? '—' : (lambda?.items.length ?? 0)}</span>
          <span className="muted">functions</span>
        </Card>
        <Card title="Alarms">
          <span className="big-number">{alarms?.error ? '—' : (alarms?.items.length ?? 0)}</span>
          <span className="muted">in ALARM state</span>
        </Card>
      </div>

      <div className="toolbar">
        <div className="toolbar-group">
          {status && status.profiles.length > 0 && (
            <label className="field">
              <span>Profile</span>
              <select value={profile} onChange={(event) => changeProfile(event.target.value)}>
                <option value="">automatic</option>
                {status.profiles.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            <span>Region</span>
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
                title={account ? `saml2aws login -a ${account}` : 'No SAML accounts configured'}
                onClick={() => {
                  if (account) openSamlLogin(account);
                }}
              >
                SAML login
              </button>
            );
          })()}

          <label className="field grow">
            <span>Search</span>
            <input
              type="search"
              placeholder={
                activeTab === 'ec2'
                  ? 'name, id, type, state, AZ…'
                  : activeTab === 's3'
                    ? 'bucket…'
                    : activeTab === 'lambda'
                      ? 'function, runtime…'
                      : 'alarm, metric, namespace…'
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
            {item === 'ec2' ? 'EC2' : item === 's3' ? 'S3' : item === 'lambda' ? 'Lambda' : 'Alarms'}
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
                <th>Name</th>
                <th>ID</th>
                <th>State</th>
                <th>Type</th>
                <th>AZ</th>
                <th>Private IP</th>
                <th>Public IP</th>
                <th className="num">Age</th>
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
              {loading ? 'Loading instances…' : 'No instances in this region.'}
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
                <th>Bucket</th>
                <th>Created</th>
                <th className="num">Age</th>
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
            <p className="table-empty">{loading ? 'Loading buckets…' : 'No buckets.'}</p>
          )}
        </div>
      )}

      {tab === 'lambda' && (
        <div className="table-wrap">
          {lambda?.error && <div className="alert alert-tight">{lambda.error}</div>}
          <table className="table">
            <thead>
              <tr>
                <th>Function</th>
                <th>Runtime</th>
                <th className="num">Memory</th>
                <th className="num">Timeout</th>
                <th className="num">Code</th>
                <th className="num">Modified</th>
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
            <p className="table-empty">{loading ? 'Loading functions…' : 'No Lambda functions.'}</p>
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
                <th>Alarm</th>
                <th>State</th>
                <th>Metric</th>
                <th>Namespace</th>
                <th>Condition</th>
                <th className="num">Updated</th>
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
              {loading ? 'Loading alarms…' : 'No alarms in ALARM state. 🎉'}
            </p>
          )}
        </div>
      )}

      {samlDrawer}
    </>
  );
}
