# xj dashboard

Dashboard personal: un solo lugar para las cosas que miro todos los días
(Kubernetes, queries SQL, estado del host, etc.).

## Stack

- **Server**: Express + TypeScript (`tsx` en desarrollo)
- **Web**: Vite + React + TypeScript + React Router
- Sin base de datos por ahora: la configuración vive en variables de entorno
  y (más adelante) en archivos locales ignorados por git.

## Estructura

```
xj/
├── server/          # API Express
│   └── src/index.ts # /api/health, /api/stats y estáticos del build
├── web/             # SPA Vite
│   └── src/
│       ├── pages/   # Resumen, Kubernetes, SQL, Sistema
│       ├── lib/     # cliente de API y helpers
│       └── components.tsx
└── package.json     # workspaces + scripts raíz
```

## Correr

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001/api/health

Vite proxya `/api` al backend, así que no hay que configurar CORS.

## Producción

```bash
npm run build   # compila server y genera web/dist
npm start       # Express sirve la API y el build del frontend
```

## Variables de entorno

Copiar `.env.example` a `.env`:

| Variable         | Default | Uso                          |
| ---------------- | ------- | ---------------------------- |
| `PORT`           | `3001`  | puerto del backend           |
| `DASHBOARD_NAME` | `xj`    | nombre visible en la API     |

## Próximos pasos

- **Kubernetes**: leer kubeconfig local, selector de contexto/namespace, pods,
  deployments, logs y eventos.
- **SQL**: conexiones locales (Postgres/MySQL/SQLite), editor con Ctrl+Enter,
  historial y queries guardadas.
- **Sistema**: procesos, docker y métricas históricas.
