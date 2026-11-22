import express from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Carga opcional del .env en la raíz del repo.
try {
  process.loadEnvFile(path.resolve(__dirname, '../../.env'));
} catch {
  // sin .env: se usan los valores por defecto
}

const app = express();
const PORT = Number(process.env.PORT ?? 3001);
const DASHBOARD_NAME = process.env.DASHBOARD_NAME ?? 'xj';
const startedAt = Date.now();

app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: DASHBOARD_NAME,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    node: process.version,
  });
});

app.get('/api/stats', async (_req, res) => {
  const load = os.loadavg();
  const cpus = os.cpus().length;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  let disk: { total: number; free: number } | null = null;
  try {
    const stats = await fs.promises.statfs('/');
    disk = { total: stats.blocks * stats.bsize, free: stats.bavail * stats.bsize };
  } catch {
    // statfs puede no estar disponible en algunas plataformas
  }

  res.json({
    host: os.hostname(),
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpus,
    load1: Number(load[0].toFixed(2)),
    loadPercent: Math.min(100, Math.round((load[0] / cpus) * 100)),
    memory: {
      total: totalMem,
      free: freeMem,
      usedPercent: Math.round(((totalMem - freeMem) / totalMem) * 100),
    },
    disk: disk
      ? {
          total: disk.total,
          free: disk.free,
          usedPercent: Math.round(((disk.total - disk.free) / disk.total) * 100),
        }
      : null,
    uptimeSeconds: Math.round(os.uptime()),
  });
});

// En producción el backend sirve el build del frontend.
const webDist = path.resolve(__dirname, '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(webDist, 'index.html'));
  });
}

app.listen(PORT, () => {
  console.log(`[${DASHBOARD_NAME}] API escuchando en http://localhost:${PORT}`);
});
