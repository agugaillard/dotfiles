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

### Previsualizar la sección AWS sin credenciales

```bash
npm run demo:aws
```

Levanta el dashboard con un fake local de STS, EC2, S3, Lambda y CloudWatch.
Usa puertos propios (por defecto backend `3010`, web `5175`, fake `3998`) y, si
están ocupados, elige los siguientes libres. La URL exacta se imprime en la
consola; abrí, por ejemplo, http://localhost:5175/aws. Los datos son de mentira:
sirve para ver la UI sin credenciales.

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
| `K8S_CONFIG_PATH` | `KUBECONFIG` o `~/.kube/config` | kubeconfig alternativo; varios archivos separados por `:` |
| `K8S_CONTEXT`     | contexto actual          | contexto por defecto                                 |
| `AWS_PROFILE`     | perfil `default`         | perfil de AWS a usar                                 |
| `AWS_REGION`      | región del perfil        | región por defecto de AWS                            |

## Varios clusters

El dashboard trabaja con **contextos**: cada contexto apunta a un cluster y un
usuario. Todos los contextos del kubeconfig aparecen en el selector de la página
de Kubernetes, y se puede cambiar entre ellos sin reiniciar.

```bash
# Un solo archivo con varios contextos
K8S_CONFIG_PATH=~/.kube/config npm run dev

# Varios archivos, como kubectl
K8S_CONFIG_PATH=~/.kube/config:~/.kube/work.yaml npm run dev

# Alternativa estándar, también multi-archivo
KUBECONFIG=~/.kube/config:~/.kube/work.yaml npm run dev
```

Los archivos se fusionan igual que con `kubectl`: el primero define el contexto
actual y los siguientes agregan clusters, usuarios y contextos. Si hay nombres
repetidos, gana el primero. `K8S_CONTEXT` elige el contexto inicial.

Cada request lleva el contexto elegido, así que no hay estado global: dos
pestañas pueden mirar clusters distintos al mismo tiempo.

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

## AWS

También de **solo lectura**, usando el SDK oficial. Toma las mismas credenciales
que el AWS CLI (`~/.aws/config`, `~/.aws/credentials`, SSO ya logueado o
variables `AWS_*`). No hace falta exportar claves en el repo.

- `GET /api/aws/status?profile=&region=` — identidad (cuenta/ARN), perfiles y regiones.
- `GET /api/aws/resources?profile=&region=` — EC2, S3, Lambda y alarmas.

En la UI: selector de perfil y región, cards de resumen, tabs de EC2, S3, Lambda
y alarmas de CloudWatch en estado `ALARM`, buscador y refresco cada 30 segundos.

Permisos IAM mínimos que usa hoy:

```json
{
  "Effect": "Allow",
  "Action": [
    "sts:GetCallerIdentity",
    "ec2:DescribeInstances",
    "s3:ListAllMyBuckets",
    "lambda:ListFunctions",
    "cloudwatch:DescribeAlarms"
  ],
  "Resource": "*"
}
```

Si usás SSO, renová la sesión con `aws sso login --profile <perfil>`. La página
detecta el token vencido y muestra ese comando.

Para apuntar el SDK a un endpoint alternativo (LocalStack, pruebas):

```bash
AWS_ENDPOINT_URL=http://localhost:4566 npm run dev
```

## Próximos pasos

- **Kubernetes**: acciones de escritura (restart, scale), métricas de CPU/memoria
  y más filtros.
- **AWS**: ECS, RDS, ECR, costos y alarmas compuestas.
- **SQL**: conexiones locales (Postgres/MySQL/SQLite), editor con Ctrl+Enter,
  historial y queries guardadas.
- **Sistema**: procesos, docker y métricas históricas.
