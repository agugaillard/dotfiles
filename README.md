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

| Variable          | Default                  | Uso                                                  |
| ----------------- | ------------------------ | ---------------------------------------------------- |
| `PORT`            | `3001`                   | puerto del backend                                   |
| `DASHBOARD_NAME`  | `xj`                     | nombre visible en la API                             |
| `K8S_CONFIG_PATH` | `KUBECONFIG` o `~/.kube/config` | kubeconfig alternativo                       |
| `K8S_CONTEXT`     | contexto actual          | contexto por defecto                                 |

## Kubernetes

La integración usa `@kubernetes/client-node`: no hace falta tener `kubectl`
instalado. Es de **solo lectura** y expone:

- `GET /api/k8s/status` — contextos, cluster, versión y estado de conexión.
- `GET /api/k8s/namespaces?context=`
- `GET /api/k8s/pods?context=&namespace=`
- `GET /api/k8s/deployments?context=&namespace=`
- `GET /api/k8s/events?context=&namespace=`
- `GET /api/k8s/pods/:namespace/:name/logs?context=&container=&tailLines=`

En la UI: selector de contexto y namespace, buscador, tabs de pods/deployments/
eventos y drawer de logs con selector de contenedor, refresco y copiado. Los
datos se actualizan cada 15 segundos.

Si el cluster no está accesible, la página muestra el error del kubeconfig o de
conexión en lugar de fallar en silencio.

## Próximos pasos

- **Kubernetes**: acciones de escritura (restart, scale), métricas de CPU/memoria
  y más filtros.
- **SQL**: conexiones locales (Postgres/MySQL/SQLite), editor con Ctrl+Enter,
  historial y queries guardadas.
- **Sistema**: procesos, docker y métricas históricas.
