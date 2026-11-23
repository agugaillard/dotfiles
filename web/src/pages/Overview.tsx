import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Meter, PageHeader } from '../components';
import { api, formatBytes, formatDuration, type Health, type Stats } from '../lib/api';

const shortcuts = [
  { label: 'Kubernetes', detail: 'Pods, deployments, and logs', to: '/kubernetes' },
  { label: 'Docker', detail: 'Containers, Compose, logs, and stats', to: '/docker' },
  { label: 'AWS', detail: 'EC2, S3, Lambda, and alarms', to: '/aws' },
  { label: 'GitHub', detail: 'Open PRs and Actions', to: '/github' },
  { label: 'SQL', detail: 'Run queries against your connections', to: '/sql' },
  { label: 'Redis', detail: 'Browse keys and inspect values', to: '/redis' },
  { label: 'Service Catalog', detail: 'Repos, URLs, local paths, and runbooks', to: '/services' },
];

export default function Overview() {
  const [health, setHealth] = useState<Health | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const [h, s] = await Promise.all([api.health(), api.stats()]);
        if (!alive) return;
        setHealth(h);
        setStats(s);
        setError(null);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : 'Unknown error');
      }
    };

    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <>
      <PageHeader
        icon="home"
        title="Overview"
        subtitle="Your personal control center. Live data every 5 seconds."
        actions={<span className={`pill ${error ? 'pill-bad' : 'pill-ok'}`}>{error ? 'Disconnected' : 'All good'}</span>}
      />

      {error && (
        <div className="alert">
          Could not reach the API: {error}. Is <code>npm run dev:server</code> running?
        </div>
      )}

      <div className="grid grid-4">
        <Card title="Backend" hint={health?.node ?? '—'}>
          <span className="big-number">{health ? formatDuration(health.uptimeSeconds) : '—'}</span>
          <span className="muted">of uptime</span>
        </Card>

        <Card title="Host" hint={stats?.host ?? '—'}>
          <span className="big-number">{stats ? `${stats.cpus} vCPU` : '—'}</span>
          <span className="muted">{stats ? `load ${stats.load1}` : 'loading…'}</span>
        </Card>

        <Card title="Memory">
          <Meter value={stats?.memory.usedPercent ?? 0} />
          <span className="muted">
            {stats ? `${formatBytes(stats.memory.total - stats.memory.free)} of ${formatBytes(stats.memory.total)}` : 'loading…'}
          </span>
        </Card>

        <Card title="Disk /">
          {stats?.disk ? (
            <>
              <Meter value={stats.disk.usedPercent} />
              <span className="muted">
                {formatBytes(stats.disk.total - stats.disk.free)} of {formatBytes(stats.disk.total)}
              </span>
            </>
          ) : (
            <span className="muted">not available</span>
          )}
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Shortcuts">
          <div className="shortcuts">
            {shortcuts.map((item) => (
              <Link key={item.to} className="shortcut" to={item.to}>
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
                <span className="shortcut-arrow">↗</span>
              </Link>
            ))}
          </div>
        </Card>

        <Card title="Project notes">
          <ul className="notes">
            <li>Express backend on <code>:3001</code>, Vite frontend on <code>:5173</code>.</li>
            <li>Anything new is added as an endpoint in <code>server/</code> and a page in <code>web/src/pages/</code>.</li>
            <li>Integrations (Kubernetes, AWS, GitHub, SQL) need local configuration, never credentials in the repo.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
