# Run on the Raspberry Pi

No services: run the Vite dev server, the OpenCode server, the optional capture
receiver, and ngrok in terminals. Visitors authenticate with Google in ngrok's
edge, so the page keeps no login code.

```
Page     → https://<your-name>.ngrok-free.dev/example.html  → ngrok (OAuth)      → 127.0.0.1:5173 (Vite)
Prompt   → /opencode/* (same origin)                        → Vite proxy (basic auth) → 127.0.0.1:4096 (OpenCode)
Shortcut → /api/capture | /api/prompt                       → ngrok (basic auth) → 5173 → proxy → 127.0.0.1:5174
Merge    → /merge                                           → ngrok (basic auth) → 5173 → proxy → 127.0.0.1:5174
```

## 1. Start the OpenCode server

```bash
cd /home/pi/me
OPENCODE_SERVER_PASSWORD="$(openssl rand -base64 24)" opencode serve --port 4096
```

Copy the password for the next steps. The server listens on loopback and uses
HTTP basic auth (user `opencode`). Sessions default to the server's working
directory.

## 2. Start the front

```bash
cd front
npm ci
OPENCODE_PASSWORD="<the server password>" \
npm run dev -- --host 127.0.0.1 --port 5173
```

The **Prompt** card sends text to `/opencode/api/session/*`. Vite proxies it to
the OpenCode server and adds the `Authorization` header itself, so the password
never reaches the browser. Every prompt attaches the `personal` skill, so the
agent always loads that contract. The reply is polled from the session messages
and shown in the card. Each browser tab keeps its own session
(`sessionStorage`).

`./start.sh` starts `opencode2` and the front together, sets the password, and
passes the model. Use it instead of starting both by hand.

The generated page lives in `~/.me/Personal` and is served with hot reload; the
agent that writes it only needs to replace `index.html` and `index.js`:

```bash
npm run dev:vault
```

Environment variables for the dev server:

- `OPENCODE_PASSWORD` — required for the proxy to authenticate.
- `OPENCODE_URL` — default `http://127.0.0.1:4096`.

## 3. Capture and merge receiver

`./start.sh` starts it with the rest. To run it alone:

```bash
cd front
OPENCODE_PASSWORD="<the server password>" \
OPENCODE_DIRECTORY="$HOME/.me/Wiki" \
npm run capture
```

It listens on `127.0.0.1:5174`:

| Endpoint       | Effect                                                      |
| -------------- | ----------------------------------------------------------- |
| `/api/capture` | Appends one line to `~/.me/Wiki/Inbox/capturas.md` |
| `/api/prompt`  | Sends the text to OpenCode as a new session                 |
| `/merge`       | Merges a `Personal.md` body into the current one through OpenCode |

`POST /merge` takes `{"body": "<Personal.md content>"}`, reads
`~/.me/Wiki/Personal/Personal.md`, and asks OpenCode (with the `personal` skill)
to merge both, rewrite the file and regenerate the page. Work content is merged
with the new body taking precedence; personal content keeps the current version
on conflicts. It answers `202` immediately with
`{"ok": true, "sessionID": "...", "status": "accepted"}` and finishes in the
background. A second request while a merge is running gets `409`; background
failures and timeouts are logged on the server.

Other variables: `CAPTURE_FILE`, `OPENCODE_SESSION_ID` (reuse one session),
`OPENCODE_RESUME=false` (queue without running the agent).

## 4. Start ngrok

```bash
ngrok http 5173 --url=your-name.ngrok-free.dev \
  --traffic-policy-file=/home/pi/me/deploy/ngrok-policy.yaml
```

Replace `you@example.com` in the policy with your Google account and
`change-me-to-a-long-random-password` with a secret. Replace `your-name` with the
development domain assigned to your account.

## 5. Build the shortcut (optional)

In the Shortcuts app, add **Get Contents of URL**:

- URL: `https://<your-name>.ngrok-free.dev/api/capture` (or `/api/prompt`).
- Method: `POST`
- Headers:
  - `Authorization: Basic <base64 de shortcut:la-clave>`
    (`echo -n 'shortcut:la-clave' | base64`)
  - `Content-Type: application/json`
- Request Body: `JSON`, field `text` with the shortcut input.

Optional header if the free-plan interstitial returns HTML instead of reaching
the app: `ngrok-skip-browser-warning: true`.

## 6. Verify

- `curl -I https://<your-name>.ngrok-free.dev/example.html` redirects to Google.
- The page shows the board and the Prompt card responds in place.
- A different Google account returns `403`.
- `ss -ltnp | grep -E '5173|5174|4096'` shows everything on `127.0.0.1`.

## Notes

- **Auth map:** `/api/*`, `/merge` and `/transcribe` use basic auth because
  machine callers cannot run the Google flow. Everything else, including
  `/opencode/*`, uses OAuth plus the email allowlist. That is three Traffic
  Policy rules (free plan allows five) and all three actions are free.
- **Blast radius:** the OpenCode API is never exposed directly; the browser talks
  to it through the authenticated Vite proxy, and shortcuts only reach the
  receiver's two endpoints.
- **Sessions:** the page reuses its tab session and recreates it if the server
  no longer knows it. Replies are polled every second; a turn that takes longer
  than five minutes reports a timeout.
- **Permissions:** prompts run headless. If the agent asks for permission, the
  turn waits until someone answers in a client; configure permissions for
  autonomous runs.
- **Logout:** ngrok implements it at `/ngrok/logout`; the app needs no route.
- **Secrets:** the ngrok authtoken lives in `~/.config/ngrok/ngrok.yml`, the
  OpenCode password only in process environments, and the shortcut password in
  the policy. Do not commit a real one.
- **Pending:** `example.html` still shows hardcoded sample data; the page does
  not read the vault yet.
