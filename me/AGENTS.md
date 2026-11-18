# AGENTS.md

## Project

This repo contains an Obsidian knowledge-management setup for coding agents:

- `skills/llmwiki/` — the installable project and ticket knowledge skill.
  `references/global-instructions.md` is the global instructions source.
- `skills/personal/` — the installable daily-summary skill. Skill instructions
  and agent-facing metadata are written in English.
- `vault/` — the starter vault copied to `~/.me/Wiki`. Its content is
  written in Spanish with English technical terms.
- `front/` — the daily-summary view only, built with Vite + Bootstrap. See
  `README.md` for how to run it.

The live vault lives outside the repo at `~/.me/Wiki`; `vault/` is only
the template.

## Setup

```bash
./install.sh
```

The script links both skills into every existing agent directory (`.agents`,
`.codex`, `.claude`, `.config/opencode`), asks before overwriting an installed
skill, updates the global instructions block,
and copies the sample vault only when `~/.me/Wiki` does not exist.

## Conventions

- Keep skill instructions and agent-facing metadata in English.
- Keep comments in shell scripts in English.
- Write vault content in Spanish with English technical terms.
- Treat `skills/llmwiki/references/global-instructions.md` as the source of
  truth for the global block; `install.sh` syncs it into the agent configs.
- After editing the skill or the global block, run `./install.sh` so installed
  agents pick up the change.
- Keep the README focused on how to run the project. Do not document frontend
  behavior or design there, and do not mention employers, clients, or project
  names.
- Do not overwrite an existing `~/.me/Wiki` or replace user vault
  content unless the task explicitly asks for it.
- Serve the generated page with `cd front && npm install && npm run dev:vault`.
  Update the same HTML/JS files and use hot reload. Validate JavaScript, source
  data, and browser behavior as appropriate to the change. The front is only for
  the daily summary; do not add other views or sections.
- Read `front/AGENTS.md` before creating or changing a page. `front/example.html`
  is the design reference; generated pages must follow that contract.
