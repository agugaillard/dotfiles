# xj dashboard

Dashboard personal: un solo lugar para las cosas que miro todos los días
(Kubernetes, queries SQL, estado del host, etc.).

## Stack

- **Server**: Express + TypeScript (`tsx` en desarrollo)
- **Web**: Vite + React + TypeScript + React Router
- **Terminal**: `@xterm/xterm` + `node-pty` sobre WebSocket.
- Interfaz minimalista estilo Notion con Inter, tema claro/oscuro/sistema y dark
  mode en grises neutros. El menú lateral es colapsable (solo íconos) y la
  preferencia se guarda en el navegador.
- **Configuración**: SQLite local (`data/xj.sqlite`) con `node:sqlite`. Ahí viven
  las conexiones SQL; las credenciales de las integraciones siguen en variables
  de entorno o archivos locales.

## Estructura

```
xj/
├── server/          # API Express
│   ├── src/index.ts # API y estáticos del build
│   ├── src/db.ts    # SQLite: settings y conexiones
│   ├── src/sqlite.ts # consultas de solo lectura al SQLite local
│   ├── src/terminal.ts # PTY + WebSocket
│   └── ...
├── data/            # archivo SQLite local (ignorado por git)
├── web/             # SPA Vite
│   └── src/
│       ├── pages/   # Resumen, Terminal, Orca, GitHub, Jira, Kubernetes, AWS, SQL, HTTP, Scratchpad, Ajustes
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

### Previsualizar AWS o GitHub sin credenciales

```bash
npm run demo:aws      # http://localhost:5175/aws
npm run demo:github   # http://localhost:5185/github
npm run demo:jira     # http://localhost:5195/jira
```

Levantan un fake local de cada servicio en puertos propios (por defecto AWS
`3998`/`3010`/`5175`, GitHub `3997`/`3020`/`5185`). Si están ocupados, eligen
los siguientes libres y la URL exacta se imprime en la consola. Los datos son de
mentira; sirven para ver la UI sin configurar credenciales.

## Producción

```bash
npm run build   # compila server y genera web/dist
npm start       # Express sirve la API y el build del frontend
```

## Variables de entorno

El backend carga el `.env` de la raíz **antes de inicializar los módulos**. Las
variables ya exportadas en el shell tienen prioridad; si cambiás el archivo,
reiniciá el backend.

Podés partir de `.env.example` (ya hay un `.env` local creado con los
placeholders):

| Variable          | Default                  | Uso                                                  |
| ----------------- | ------------------------ | ---------------------------------------------------- |
| `PORT`            | `3001`                   | puerto del backend                                   |
| `DASHBOARD_NAME`  | `xj`                     | nombre visible en la API                             |
| `K8S_CONFIG_PATH` | `KUBECONFIG` o `~/.kube/config` | kubeconfig alternativo; varios archivos separados por `:` |
| `K8S_CONTEXT`     | contexto actual          | contexto por defecto                                 |
| `AWS_PROFILE`     | perfil `default`         | perfil de AWS a usar                                 |
| `AWS_REGION`      | región del perfil        | región por defecto de AWS                            |
| `GITHUB_TOKEN`    | —                        | PAT de GitHub (solo lectura)                          |
| `GITHUB_REPOS`    | autodetecta por actividad | lista `owner/repo,owner/repo`                        |
| `GITHUB_REPO_LIMIT` | `5`                    | repos recientes a consultar si no hay `GITHUB_REPOS` |
| `JIRA_BASE_URL`   | —                        | URL de tu Jira Cloud o Server                        |
| `JIRA_EMAIL`      | —                        | email para Basic auth (Jira Cloud)                   |
| `JIRA_API_TOKEN`  | —                        | API token o PAT; se usa como Bearer si no hay email  |
| `JIRA_API_VERSION` | `3`                     | `2` para Jira Server/Data Center                     |
| `JIRA_PROJECTS`   | —                        | filtro `ABC,DEF`                                     |
| `JIRA_JQL_FILTER` | —                        | cláusula JQL extra                                   |
| `XJ_DB_PATH`      | `data/xj.sqlite`         | archivo SQLite de configuración                      |
| `ORCA_CLI_PATH`   | `ORCA_CLI_COMMAND` u `orca-ide` | ruta al CLI de Orca                           |
| `HOST`            | `127.0.0.1`              | interfaz del backend                                 |
| `TERMINAL_ENABLED` | según `HOST`            | shell web (se activa sola en loopback)               |
| `TERMINAL_MAX_SESSIONS` | `2`               | sesiones de terminal simultáneas                     |
| `TERMINAL_IDLE_MINUTES` | `0` (sin límite)   | cierre por inactividad                               |
| `TERMINAL_ALLOWED_ORIGINS` | —               | orígenes extra permitidos para el WebSocket          |

## Configuración local (SQLite)

La configuración de la app se guarda en `data/xj.sqlite` (ignorado por git) con
`node:sqlite`, sin dependencias nativas. Se puede cambiar con `XJ_DB_PATH`.

Tablas:

- `app_settings`: pares clave/valor para configuración general.
- `db_connections`: conexiones SQL con `name`, `driver`
  (`postgres`/`mysql`/`sqlite`), host, puerto, base, usuario, contraseña, SSL y
  ruta de archivo para SQLite.
- `scratchpad_folders`: carpetas anidadas para las notas.
- `scratchpad_notes`: notas con título, contenido Markdown, carpeta y autosave.
- `http_folders`: carpetas anidadas para organizar requests.
- `http_requests`: requests HTTP guardadas (método, URL, headers JSON, body y
  carpeta).

Endpoints:

```
GET    /api/settings
GET    /api/settings/connections
POST   /api/settings/connections
PATCH  /api/settings/connections/:id
DELETE /api/settings/connections/:id
GET/POST            /api/scratchpad/folders
PUT/DELETE          /api/scratchpad/folders/:id
GET/POST            /api/scratchpad/notes
GET/PUT/DELETE      /api/scratchpad/notes/:id
GET/POST            /api/http/folders
PUT/DELETE          /api/http/folders/:id
POST                /api/http/folders/:id/duplicate
GET/POST            /api/http/requests
GET/PUT/DELETE      /api/http/requests/:id
POST                /api/http/requests/:id/duplicate
POST                /api/http/send
```

Las contraseñas se guardan en texto plano dentro del archivo, que se crea con
permisos `600`; no se devuelven por la API (solo `hasPassword`). No subas el
archivo al repositorio.

`node:sqlite` todavía emite un `ExperimentalWarning` al arrancar en Node 24. Es
solo un aviso; el driver es el oficial y no requiere compilar dependencias
nativas.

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

## GitHub

No usa el CLI `gh`: habla con la API REST y GraphQL usando un token de solo
lectura en `GITHUB_TOKEN` (o `GH_TOKEN`). El token queda en el backend y nunca
llega al navegador.

- `GET /api/github/status` — usuario, scopes, repos configurados y rate limit.
- `GET /api/github/overview` — PRs abiertos y runs de Actions.

PRs que muestra:

- Donde te pidieron review (`review-requested:@me`).
- Abiertos por vos (`author:@me`).
- Con estado de checks, review, draft y motivo (`review` / `mine`).

Actions:

- Si definís `GITHUB_REPOS=owner/repo,...`, consulta esos repos.
- Si no, toma los `GITHUB_REPO_LIMIT` (5 por defecto) repos más recientes donde
  tengas actividad y trae los últimos runs de cada uno.
- Filtros de todos / fallando / en curso, por repo y búsqueda.

Permisos del token fine-grained: Metadata, Contents, Issues, Pull requests,
Actions y Checks (read). Para GitHub Enterprise, `GITHUB_API_URL` y
`GITHUB_GRAPHQL_URL` permiten apuntar a otra API.

Los datos se refrescan cada 60 s. Para no gastar cuota, el overview usa una sola
query GraphQL para PRs y consulta Actions solo de los repos elegidos.

## Terminal

`/terminal` es una shell real embebida: `xterm.js` en el navegador, `node-pty` en
el backend y un WebSocket en `/api/terminal`.

- Corre con **tu usuario** y arranca en la raíz del proyecto.
- Ocupa el alto disponible de la ventana.
- La sesión es **persistente**: se mantiene al cambiar de sección o recargar la
  página, y al volver se reattachea con su historial. El identificador vive en
  `sessionStorage`.
- No se cierra por inactividad por defecto (`TERMINAL_IDLE_MINUTES=0`). Si le
  ponés un valor, se cierra después de esos minutos sin input.
- Máximo `TERMINAL_MAX_SESSIONS` sesiones persistentes; si se supera, se libera
  la sesión desconectada usada hace más tiempo.
- `Ctrl+L` limpia la terminal (local y buffer del servidor).
- El tema de la terminal sigue al claro/oscuro de la app.
- `GET /api/terminal/status` informa si está habilitada, el shell y cuántas
  sesiones activas hay.

Seguridad:

- El backend ahora escucha en `127.0.0.1` por defecto (`HOST`).
- La terminal se habilita automáticamente solo si `HOST` es loopback. Si usás
  `HOST=0.0.0.0`, queda deshabilitada salvo `TERMINAL_ENABLED=true` explícito.
- El WebSocket valida `Origin` contra localhost (o `TERMINAL_ALLOWED_ORIGINS`).
- No la expongas por un reverse proxy ni en la LAN: es equivalente a dar una
  shell con tu usuario.

`node-pty` es una dependencia nativa; el resto del proyecto no lo era.

## Command palette

`Ctrl+Shift+P` (o `Cmd+Shift+P`) abre una paleta para navegar y ejecutar
acciones: ir a cualquier sección, cambiar el tema o recargar el dashboard.

- `↑`/`↓` para moverse, `Enter` para ejecutar, `Esc` para cerrar.
- Filtra por nombre de comando.
- Cada comando muestra su categoría (`Ir a`, `Tema`, `Acción`).
- `Ctrl+`` (o `Cmd+``) lleva directo a la Terminal.

## SQL

`/sql` tiene un **selector de conexión** arriba del editor:

- **Configuración local**: el `data/xj.sqlite` de la app.
- Las conexiones guardadas en Ajustes: PostgreSQL, MySQL o SQLite.

Al elegir una conexión se lee su esquema y se listan las tablas. Todas las
consultas son **de solo lectura**:

- Solo `SELECT`, `WITH`, `EXPLAIN`, `SHOW` y `DESCRIBE`; una sentencia por vez.
- PostgreSQL y MySQL se ejecutan dentro de una transacción `READ ONLY`.
- SQLite se abre con `readOnly: true` y `PRAGMA query_only = ON`.
- Límite de filas configurable (hasta 1000) y timeout de 15 s.
- En el SQLite de configuración, las columnas sensibles salen como `[oculto]`.

Endpoints:

```
GET  /api/sql/config
POST /api/sql/config/query
GET  /api/sql/connections/:id/schema
POST /api/sql/connections/:id/query   { "sql": "...", "limit": 200 }
GET/POST            /api/sql/folders
PUT/DELETE          /api/sql/folders/:id
POST                /api/sql/folders/:id/duplicate
GET/POST            /api/sql/queries
GET/PUT/DELETE      /api/sql/queries/:id
POST                /api/sql/queries/:id/duplicate
```

Las conexiones se administran en Ajustes. Postgres está verificado contra un
servidor real; MySQL está implementado pero falta la prueba contra un servidor
real.

## HTTP

`/http` es un cliente HTTP simple, tipo Postman:

- Método, URL, headers y body.
- Editor del body con resaltado JSON y botón **Formatear JSON**.
- Envío desde el backend (evita CORS) con timeout de 30 s y respuestas de hasta
  2 MB.
- Respuesta con estado, tiempo, tamaño, headers y body; intenta formatear JSON.
- Guardar, editar y eliminar requests en SQLite para reutilizarlas.
- El borrador actual y la última respuesta se mantienen al cambiar de sección o
  recargar (`sessionStorage`).
- Carpetas anidadas: crear, renombrar, eliminar (con su contenido), duplicar y
  asignar cada request a una carpeta.
- Duplicar un request o una carpeta completa con todo su contenido.
- Árbol lateral con carpetas y requests; el botón “+ Request” usa la carpeta
  seleccionada.
- Solo se permiten URLs `http`/`https`; el host de metadata cloud está bloqueado.

Endpoints de guardado y envío:

```
GET/POST            /api/http/requests
GET/PUT/DELETE      /api/http/requests/:id
POST                /api/http/send
```

## Scratchpad

`/scratchpad` es una lista de notas guardadas en SQLite:

- Crear, abrir y eliminar notas desde la lista lateral.
- Carpetas anidadas: crear, renombrar, eliminar (con sus notas) y asignar cada
  nota a una carpeta.
- Panel de notas colapsable.
- Título editable y contenido libre.
- Selector de lenguaje por nota: Markdown, texto, JavaScript, TypeScript,
  Python, SQL, JSON, HTML, CSS, YAML o Bash, con resaltado en CodeMirror.
- Autosave con debounce de 700 ms; también guarda al perder foco o cambiar de nota.
- Indicador de “Guardando… / Guardado HH:MM”.
- Contador de palabras y caracteres.
- Límite de 1 MB por nota.
- Endpoints `GET/POST /api/scratchpad/notes` y
  `GET/PUT/DELETE /api/scratchpad/notes/:id`.

La tabla `scratchpad` anterior se migra automáticamente a `scratchpad_notes`.

## Orca

`/orca` muestra el estado del IDE Orca usando su CLI (`orca-ide`), en modo solo
lectura:

- App/runtime: versión, estado, PID y runtime ID.
- Workspaces: nombre, repo, branch, estado, agentes, terminales y actividad.
- Agentes activos con tipo, estado, conversación, prompt y herramienta en uso.
- Terminales abiertas (si las hay).
- Refresco cada 15 s.

Si el CLI no está en el PATH, configurá `ORCA_CLI_PATH`. Se ejecutan únicamente
comandos fijos (`status`, `worktree list/ps`, `terminal list`) con timeout.

## Jira

`/jira` muestra tus issues **asignados** y **reportados** abiertos, en modo solo
lectura:

- Cuenta de Jira, sitio y estado de conexión.
- Contadores de asignados, reportados, prioridad alta y vencidos.
- Tablas con clave, resumen, tipo, estado, prioridad, proyecto, asignado y link
  directo a Jira.
- Filtro por proyecto y búsqueda.
- Refresco cada 60 s.

Configuración:

```env
JIRA_BASE_URL=https://tuempresa.atlassian.net
JIRA_EMAIL=vos@tuempresa.com
JIRA_API_TOKEN=...
```

Con `JIRA_EMAIL` usa Basic auth (Jira Cloud). Sin email usa
`Authorization: Bearer` (Jira Server/Data Center, con `JIRA_API_VERSION=2`).
`JIRA_PROJECTS` y `JIRA_JQL_FILTER` permiten acotar las búsquedas.

El overview consulta issues abiertos con
`assignee = currentUser()` y `reporter = currentUser()`, excluyendo los Done.

## Ajustes

`/settings` concentra las preferencias:

- **Apariencia**: tema del sistema, claro u oscuro. Se guarda en `localStorage`
  (`xj-theme`) y se aplica antes del primer render con un script inline.
- **Conexiones SQL**: alta, edición y borrado de conexiones guardadas en SQLite.
  La contraseña no se devuelve; al editar, dejarla vacía mantiene la actual.
- **Almacenamiento**: muestra la ruta del archivo SQLite y cuántas conexiones
  contiene.

El dark mode usa grises neutros; no tiene tonos azules.

## Próximos pasos

- **Kubernetes**: acciones de escritura (restart, scale), métricas de CPU/memoria
  y más filtros.
- **AWS**: ECS, RDS, ECR, costos y alarmas compuestas.
- **GitHub**: notificaciones, issues asignadas, detalle de jobs por run y
  acciones de escritura (comentar/aprobar).
- **Jira**: issues de mis proyectos, sprints, comentarios y transiciones de estado.
- **SQL**: historial y queries guardadas, modo escritura opcional y
  autocompletado de tablas/columnas.
- **HTTP**: colecciones/carpetas, variables de entorno y cookies.
- **Orca**: acciones sobre workspaces/terminales y creación de worktrees.
