#!/usr/bin/env bash
# Install the skills, global instructions, sample vault, and transcription dependencies.
set -euo pipefail

repo=$(cd "$(dirname "$0")" && pwd)
vault=$HOME/.me/Wiki

# Prepare the transcription environment without replacing an existing one.
transcribe=$repo/transcribe
command -v python3 >/dev/null 2>&1 || { echo "python3 not found in PATH" >&2; exit 1; }
python3 - <<'PY'
import struct
import sys

if not (3, 11) <= sys.version_info[:2] <= (3, 14):
    sys.exit("Transcription requires Python 3.11–3.14.")
if struct.calcsize("P") != 8:
    sys.exit("Transcription requires 64-bit Python.")
PY
if [ ! -e "$transcribe/.venv" ]; then
  python3 -m venv "$transcribe/.venv"
fi
[ -x "$transcribe/.venv/bin/python" ] || {
  echo "invalid transcription environment: $transcribe/.venv" >&2
  exit 1
}
"$transcribe/.venv/bin/python" -m pip install -r "$transcribe/requirements.txt"

# Link both skills into every agent directory that already exists.
for dir in "$HOME/.agents/skills" "$HOME/.codex/skills" \
  "$HOME/.claude/skills" "$HOME/.config/opencode/skills"; do
  [ -d "$dir" ] || continue
  for name in llmwiki personal; do
    skill=$repo/skills/$name
    dest=$dir/$name
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      read -r -p "overwrite $dest? [y/N] " answer || answer=""
      case "$answer" in
        [yY]*) ;;
        *) echo "skipped $dest"; continue ;;
      esac
    fi
    rm -rf "$dest"
    ln -s "$skill" "$dest"
    echo "linked $dest"
  done

done

# Add or update the llmwiki instructions block.
block=$(mktemp)
trap 'rm -f "$block"' EXIT
sed -n '/<!-- llmwiki:start -->/,/<!-- llmwiki:end -->/p' \
  "$repo/skills/llmwiki/references/global-instructions.md" >"$block"
[ -s "$block" ] || { echo "missing instruction block" >&2; exit 1; }

for file in "$HOME/.codex/AGENTS.md" "$HOME/.claude/CLAUDE.md" \
  "$HOME/.config/opencode/AGENTS.md"; do
  mkdir -p "$(dirname "$file")"
  touch "$file"
  if grep -qF '<!-- llmwiki:start -->' "$file" &&
    grep -qF '<!-- llmwiki:end -->' "$file"; then
    awk 'NR == FNR { block = block $0 ORS; next }
         /<!-- llmwiki:start -->/ { printf "%s", block; skip = 1; next }
         /<!-- llmwiki:end -->/ { skip = 0; next }
         !skip' "$block" "$file" >"$file.tmp"
    mv "$file.tmp" "$file"
  else
    cat "$block" >>"$file"
  fi
  echo "instructions $file"
done

# Copy the sample vault only when the destination does not exist.
if [ ! -e "$vault" ]; then
  mkdir -p "$vault"
  cp -R "$repo/vault/." "$vault/"
  echo "created $vault"
fi

# Prepare the generated page in the vault for the dev server.
front=$repo/front
if command -v npm >/dev/null 2>&1; then
  if [ ! -d "$front/node_modules" ]; then
    (cd "$front" && npm ci)
  fi
  personal=$HOME/.me/Personal
  mkdir -p "$personal"
  if [ ! -e "$personal/node_modules" ]; then
    ln -s "$front/node_modules" "$personal/node_modules"
    echo "linked $personal/node_modules"
  fi
else
  echo "npm not found; skipping front setup" >&2
fi
