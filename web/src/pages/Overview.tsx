import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Meter, PageHeader } from '../components';
import { api, formatBytes, formatDuration, type Health, type Stats } from '../lib/api';

const shortcuts = [
  { label: 'Kubernetes', detail: 'Pods, deployments y logs', to: '/kubernetes' },
  { label: 'AWS', detail: 'EC2, S3, Lambda y alarmas', to: '/aws' },
  { label: 'GitHub', detail: 'PRs abiertos y Actions', to: '/github' },
  { label: 'SQL', detail: 'Correr queries contra tus conexiones', to: '/sql' },
  { label: 'Sistema', detail: 'Host, CPU, memoria y disco', to: '/sistema' },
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
        if (alive) setError(err instanceof Error ? err.message : 'Error desconocido');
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
        title="Resumen"
        subtitle="Tu centro de control personal. Datos en vivo cada 5 segundos."
        actions={<span className={`pill ${error ? 'pill-bad' : 'pill-ok'}`}>{error ? 'Sin conexión' : 'Todo en orden'}</span>}
      />

      {error && (
        <div className="alert">
          No pude hablar con la API: {error}. ¿Está corriendo <code>npm run dev:server</code>?
        </div>
      )}

      <div className="grid grid-4">
        <Card title="Backend" hint={health?.node ?? '—'}>
          <span className="big-number">{health ? formatDuration(health.uptimeSeconds) : '—'}</span>
          <span className="muted">de uptime</span>
        </Card>

        <Card title="Host" hint={stats?.host ?? '—'}>
          <span className="big-number">{stats ? `${stats.cpus} vCPU` : '—'}</span>
          <span className="muted">{stats ? `load ${stats.load1}` : 'cargando…'}</span>
        </Card>

        <Card title="Memoria">
          <Meter value={stats?.memory.usedPercent ?? 0} />
          <span className="muted">
            {stats ? `${formatBytes(stats.memory.total - stats.memory.free)} de ${formatBytes(stats.memory.total)}` : 'cargando…'}
          </span>
        </Card>

        <Card title="Disco /">
          {stats?.disk ? (
            <>
              <Meter value={stats.disk.usedPercent} />
              <span className="muted">
                {formatBytes(stats.disk.total - stats.disk.free)} de {formatBytes(stats.disk.total)}
              </span>
            </>
          ) : (
            <span className="muted">no disponible</span>
          )}
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="Atajos">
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

        <Card title="Notas del proyecto">
          <ul className="notes">
            <li>Backend Express en <code>:3001</code>, frontend Vite en <code>:5173</code>.</li>
            <li>Todo lo nuevo se agrega como endpoint en <code>server/</code> y página en <code>web/src/pages/</code>.</li>
            <li>Las integraciones (Kubernetes, AWS, GitHub, SQL) van a necesitar configuración local, nunca credenciales en el repo.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
