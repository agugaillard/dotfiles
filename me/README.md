# me

Agent skills for an Obsidian vault, plus a starter vault in `vault/` and a daily-summary view in `front/`. `llmwiki` manages project and ticket knowledge, and `personal` maintains the daily summary. The live vault stays at `~/.me/Wiki`. Skill instructions are English; vault content is Spanish with English technical terms.

## Structure

```
.
├── skills/llmwiki/       # Project and ticket knowledge
├── skills/personal/      # Daily work and personal summary
├── vault/                # Starter vault (copied to ~/.me/Wiki)
├── front/                # Daily summary view (Vite + Bootstrap)
└── deploy/               # ngrok OAuth policy for the Pi
```

## Install

```bash
./install.sh
```

It installs transcription dependencies in `transcribe/.venv`, installs both skills in every existing agent directory (`.agents`, `.codex`, `.claude`, `.config/opencode`), and updates the global instructions block. If a skill is already installed, it asks before overwriting it. It creates `~/.me/Wiki` from the sample vault only when that path does not exist; an existing vault is left untouched. It also links the front dependencies into `~/.me/Personal` so the generated page can run with hot reload.

## Front

```bash
cd front
npm install
npm run dev
```

The dev server is available at
[http://localhost:5173/example.html](http://localhost:5173/example.html).

## Start

```bash
./start.sh
```

Starts `opencode2 serve` with `opencode-go/deepseek-v4.1-flash`, the vault front
(`~/.me/Personal`) and the capture/merge receiver. When `NGROK_DOMAIN` is set, it
also starts a shared ngrok tunnel and the transcription API. Without it
everything runs on loopback only, so ngrok, the policy placeholders and the
transcription environment are not required. Run `./install.sh` to prepare the
transcription environment when you plan to expose `/transcribe`.
With a tunnel, it uses `deploy/ngrok-policy.yaml`; configure the policy
credentials and allowlisted account before starting. Shortcuts call
`/transcribe` using the policy's Basic Auth credentials. `TRANSCRIBE_PORT` and
`TRANSCRIBE_THREADS` override the default port 8000 and four CPU threads. The
front starts even when `~/.me/Personal/index.html` does not exist yet, and picks
it up when the personal skill generates it. Use `OPENCODE_PORT`, `FRONT_PORT`,
`OPENCODE_MODEL` or `OPENCODE_SERVER_PASSWORD` to override the defaults.

To expose it through ngrok:

```bash
NGROK_DOMAIN=your-name.ngrok-free.dev ./start.sh
```


| Command           | Description                        |
| ----------------- | ---------------------------------- |
| `npm run dev`     | Dev server with hot reload         |
| `npm run dev:vault` | Serve `~/.me/Personal` with hot reload |
| `npm run capture` | Receive HTTP captures and OpenCode prompts |

## Deploy

The Pi deployment (static server on loopback plus ngrok with Google OAuth) is
documented in [`deploy/README.md`](deploy/README.md).
