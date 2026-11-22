import { useEffect, useState } from 'react';
import { Card, Meter, PageHeader } from '../components';
import { api, formatBytes, formatDuration, type Stats } from '../lib/api';

export default function System() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await api.stats();
        if (alive) setStats(data);
      } catch {
        // el resumen ya muestra el estado de la API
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
      <PageHeader title="Sistema" subtitle="Estado del host donde corre el dashboard." />

      <div className="grid grid-3">
        <Card title="Carga" hint={stats ? `${stats.cpus} vCPU` : '—'}>
          <Meter value={stats?.loadPercent ?? 0} label={stats ? `${stats.load1}` : '—'} />
          <span className="muted">load average de 1 minuto</span>
        </Card>

        <Card title="Memoria">
          <Meter value={stats?.memory.usedPercent ?? 0} />
          <span className="muted">
            {stats ? `${formatBytes(stats.memory.free)} libres` : 'cargando…'}
          </span>
        </Card>

        <Card title="Disco /">
          <Meter value={stats?.disk?.usedPercent ?? 0} />
          <span className="muted">
            {stats?.disk ? `${formatBytes(stats.disk.free)} libres` : 'no disponible'}
          </span>
        </Card>
      </div>

      <Card title="Detalle" className="mt">
        <dl className="kv">
          <div>
            <dt>Host</dt>
            <dd>{stats?.host ?? '—'}</dd>
          </div>
          <div>
            <dt>Plataforma</dt>
            <dd>{stats?.platform ?? '—'}</dd>
          </div>
          <div>
            <dt>Uptime del host</dt>
            <dd>{stats ? formatDuration(stats.uptimeSeconds) : '—'}</dd>
          </div>
          <div>
            <dt>Memoria total</dt>
            <dd>{stats ? formatBytes(stats.memory.total) : '—'}</dd>
          </div>
          <div>
            <dt>Disco total</dt>
            <dd>{stats?.disk ? formatBytes(stats.disk.total) : '—'}</dd>
          </div>
        </dl>
      </Card>
    </>
  );
}
