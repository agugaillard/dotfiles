#!/usr/bin/env bash
# Start the vault front and capture API, and OpenCode when available. NGROK_DOMAIN also starts
# the tunnel and the transcription API.
#
# Usage:
#   ./start.sh
#
# Environment:
#   OPENCODE_PORT             OpenCode API port (default 4096)
#   OPENCODE_UPSTREAM_PORT    Internal OpenCode port (default 4097)
#   OPENCODE_LOG_FILE         Conversation log (default ~/.me/opencode.jsonl)
#   FRONT_PORT                Vite port (default 5173)
#   OPENCODE_MODEL            Default model (default opencode-go/deepseek-v4.1-flash)
#   OPENCODE_SERVER_PASSWORD  Reuse a password instead of generating one
#   NGROK_DOMAIN              Public ngrok domain (default: local only)
#   TRANSCRIBE_PORT           Transcription API port (default 8000, tunnel only)
#   TRANSCRIBE_THREADS        Transcription CPU threads (default 4, tunnel only)
#   CAPTURE_PORT              Capture and merge API port (default 5174)
set -euo pipefail

repo=$(cd "$(dirname "$0")" && pwd)
front=$repo/front
transcribe=$repo/transcribe
vault_root=$HOME/.me/Personal
vault_page=$vault_root/index.html

opencode_port=${OPENCODE_PORT:-4096}
upstream_port=${OPENCODE_UPSTREAM_PORT:-4097}
log_file=${OPENCODE_LOG_FILE:-$HOME/.me/opencode.jsonl}
front_port=${FRONT_PORT:-5173}
model=${OPENCODE_MODEL:-opencode-go/deepseek-v4.1-flash}
password=${OPENCODE_SERVER_PASSWORD:-${OPENCODE_PASSWORD:-}}
ngrok_domain=${NGROK_DOMAIN:-${TRANSCRIBE_NGROK_DOMAIN:-}}
ngrok_policy=$repo/deploy/ngrok-policy.yaml
transcribe_port=${TRANSCRIBE_PORT:-8000}
transcribe_threads=${TRANSCRIBE_THREADS:-4}
capture_port=${CAPTURE_PORT:-5174}

case ${1:-} in
  -h | --help)
    sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  "")
    ;;
  *)
    echo "unknown option: $1 (use --help)" >&2
    exit 2
    ;;
esac

if [ ! -d "$vault_root" ]; then
  mkdir -p "$vault_root"
fi
if [ ! -f "$vault_page" ]; then
  echo "vault page not found yet: $vault_page" >&2
  echo "the front will start empty until it is generated" >&2
fi

if [ -n "${NGROK_DOMAIN:-}" ] && [ -n "${TRANSCRIBE_NGROK_DOMAIN:-}" ] &&
  [ "$NGROK_DOMAIN" != "$TRANSCRIBE_NGROK_DOMAIN" ]; then
  echo "use one shared domain for the front and transcription tunnel" >&2
  exit 1
fi

server_bin=${OPENCODE_BIN:-opencode2}

# Run each service in its own session so cleanup can kill the whole group.
if command -v setsid >/dev/null 2>&1; then
  session=(setsid)
elif command -v python3 >/dev/null 2>&1; then
  session=(python3 -c 'import os, sys
args = sys.argv[1:]
if args and args[0] == "--":
    args = args[1:]
os.setsid()
os.execvp(args[0], args)')
else
  echo "setsid or python3 is required" >&2
  exit 1
fi
if [ -n "$ngrok_domain" ]; then
  command -v ngrok >/dev/null 2>&1 ||
    { echo "ngrok not found in PATH" >&2; exit 1; }
  [ -f "$ngrok_policy" ] || {
    echo "ngrok policy not found: $ngrok_policy" >&2
    exit 1
  }
  if grep -v '^[[:space:]]*#' "$ngrok_policy" |
    grep -qE 'you@example\.com|change-me-to-a-long-random-password'; then
    echo "replace the placeholders in $ngrok_policy before exposing the tunnel" >&2
    exit 1
  fi
fi
if [ -n "$ngrok_domain" ] && [ ! -x "$transcribe/.venv/bin/python" ]; then
  echo "transcription environment not found; run ./install.sh first" >&2
  exit 1
fi
opencode_available=false
if command -v "$server_bin" >/dev/null 2>&1; then
  opencode_available=true
else
  echo "$server_bin not found in PATH; starting without OpenCode" >&2
  password=
fi
command -v npm >/dev/null 2>&1 ||
  { echo "npm not found in PATH" >&2; exit 1; }
command -v curl >/dev/null 2>&1 ||
  { echo "curl not found in PATH" >&2; exit 1; }

port_in_use() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

ports=(
  "$front_port:front"
  "$capture_port:capture"
)
if [ "$opencode_available" = true ]; then
  ports+=("$opencode_port:OpenCode proxy" "$upstream_port:OpenCode")
fi
if [ -n "$ngrok_domain" ]; then
  ports+=("$transcribe_port:transcription")
fi
for entry in "${ports[@]}"; do
  port=${entry%%:*}
  name=${entry#*:}
  if port_in_use "$port"; then
    echo "$name port $port is already in use" >&2
    exit 1
  fi
done

if [ "$opencode_available" = true ] && [ -z "$password" ]; then
  if command -v openssl >/dev/null 2>&1; then
    password=$(openssl rand -base64 24)
  else
    password=$(head -c 24 /dev/urandom | base64)
  fi
fi

if [ ! -d "$front/node_modules" ]; then
  (cd "$front" && npm ci)
fi
vite=$front/node_modules/.bin/vite
[ -x "$vite" ] ||
  { echo "vite not installed; run (cd front && npm ci)" >&2; exit 1; }

server_pid=
proxy_pid=
front_pid=
ngrok_pid=
transcribe_pid=
capture_pid=
cleanup() {
  trap - EXIT INT TERM
  for pid in "$ngrok_pid" "$transcribe_pid" "$capture_pid" "$front_pid" "$proxy_pid" "$server_pid"; do
    if [ -n "$pid" ]; then
      kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd "$repo"
if [ "$opencode_available" = true ]; then
OPENCODE_SERVER_PASSWORD=$password \
  OPENCODE_CONFIG_CONTENT="{\"model\":\"$model\"}" \
  "${session[@]}" "$server_bin" serve --hostname 127.0.0.1 --port "$upstream_port" &
server_pid=$!

OPENCODE_SERVER_PASSWORD=$password OPENCODE_PROXY_PORT=$opencode_port \
  OPENCODE_UPSTREAM_PORT=$upstream_port OPENCODE_LOG_FILE=$log_file \
  "${session[@]}" node "$repo/deploy/opencode-log-proxy.mjs" &
proxy_pid=$!

for _ in $(seq 1 50); do
  if curl -fsS -u "opencode:$password" \
    "http://127.0.0.1:$opencode_port/api/info" >/dev/null 2>&1; then
    break
  fi
  kill -0 "$proxy_pid" 2>/dev/null && kill -0 "$server_pid" 2>/dev/null || {
    echo "OpenCode server failed to start" >&2
    exit 1
  }
  sleep 0.2
done

if ! curl -fsS -u "opencode:$password" "http://127.0.0.1:$opencode_port/api/info" >/dev/null 2>&1; then
  echo "OpenCode server did not become ready" >&2
  exit 1
fi

fi

(
  cd "$front"
  exec "${session[@]}" env \
    FRONT_ROOT="$HOME/.me/Personal" \
    OPENCODE_URL="http://127.0.0.1:$opencode_port" \
    TRANSCRIBE_URL="http://127.0.0.1:$transcribe_port" \
    OPENCODE_PASSWORD="$password" \
    "$vite" --host 127.0.0.1 --port "$front_port"
) &
front_pid=$!

(
  cd "$front"
  exec "${session[@]}" env \
    CAPTURE_PORT="$capture_port" \
    OPENCODE_URL="http://127.0.0.1:$opencode_port" \
    OPENCODE_PASSWORD="$password" \
    OPENCODE_DIRECTORY="$HOME/.me/Wiki" \
    PERSONAL_FILE="$HOME/.me/Wiki/Personal/Personal.md" \
    node capture.mjs
) &
capture_pid=$!

if [ -n "$ngrok_domain" ]; then
  OPENCODE_URL="http://127.0.0.1:$opencode_port" \
    OPENCODE_PASSWORD="$password" \
    "${session[@]}" "$transcribe/.venv/bin/python" "$transcribe/api.py" \
    --port "$transcribe_port" --threads "$transcribe_threads" &
  transcribe_pid=$!
fi

for _ in $(seq 1 50); do
  if curl -s -o /dev/null "http://127.0.0.1:$front_port/" 2>/dev/null; then
    break
  fi
  kill -0 "$front_pid" 2>/dev/null || {
    echo "front failed to start" >&2
    exit 1
  }
  sleep 0.2
done

if [ -n "$ngrok_domain" ]; then
  ngrok_args=(http "$front_port" --log stdout --log-level warn "--traffic-policy-file=$ngrok_policy")
  ngrok_args+=("--url=$ngrok_domain")
  # Some ngrok versions still emit connection-level info messages despite the
  # configured log level. Filter that one noisy message from both output streams.
  "${session[@]}" ngrok "${ngrok_args[@]}" > >(awk '
    !/lvl=info .*msg="join connections"/ { print; fflush() }
  ') 2>&1 &
  ngrok_pid=$!
fi

if [ "$opencode_available" = true ]; then
  echo "Conversation log: $log_file"
  echo "OpenCode: http://127.0.0.1:$opencode_port ($model)"
else
  echo "OpenCode: unavailable"
fi
echo "Front:    http://127.0.0.1:$front_port/"
echo "Merge:    http://127.0.0.1:$capture_port/merge"
if [ -n "$ngrok_domain" ]; then
  echo "Transcription: http://127.0.0.1:$transcribe_port/"
  echo "Tunnel:   https://$ngrok_domain/"
  echo "Public transcription: append /transcribe to the tunnel URL"
else
  echo "Tunnel:   off (local only)"
fi

# Exit when any service dies. `wait -n` requires bash 4.3, and macOS ships
# bash 3.2, so poll the processes instead.
while :; do
  for pid in "$server_pid" "$proxy_pid" "$front_pid" "$capture_pid" "$transcribe_pid" "$ngrok_pid"; do
    [ -z "$pid" ] && continue
    state=$(ps -o stat= -p "$pid" 2>/dev/null || true)
    case "$state" in
      "" | Z*)
        echo "service $pid exited" >&2
        exit 1
        ;;
    esac
  done
  sleep 1
done
