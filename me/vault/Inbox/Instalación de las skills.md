---
tipo: "captura"
estado: "borrador"
creado: "2026-11-10"
actualizado: "2026-11-17"
origen: "chat: instalación de las skills de me y persistencia de instrucciones"
ejemplo: false
tags:
  - herramientas
  - opencode
  - codex
---

# Instalación de las skills

Skills `llmwiki` y `personal` en `skills/` dentro del repo y bóveda `~/.me/Wiki` (datos, fuera del repo).

## Estado

```bash
cd "$(git rev-parse --show-toplevel)"
git ls-files | wc -l   # 0: todo el working tree sin commitear
git remote -v          # vacío: sin backup remoto
```

Los globales se instalaron copiando el bloque de `skills/llmwiki/references/global-instructions.md`:

- `~/.codex/AGENTS.md`
- `~/.claude/CLAUDE.md`
- OpenCode: sin `AGENTS.md` global; descubre `llmwiki` y `personal` por `~/.agents/skills/`.

## Instalar en otra máquina

```bash
DEST=usuario@maquina   # ajustar
repo_dir=$(git rev-parse --show-toplevel)
ssh "$DEST" 'mkdir -p ~/me'
scp -r "$repo_dir/." "$DEST:~/me/"
scp -r "$HOME/.me" "$DEST:~/"

ssh "$DEST" '
  mkdir -p ~/.agents/skills ~/.codex/skills ~/.claude/skills ~/.config/opencode/skills
  for d in ~/.agents/skills ~/.codex/skills ~/.claude/skills ~/.config/opencode/skills; do
    for name in llmwiki personal; do
      ln -sfn ~/me/skills/$name "$d/$name"
    done
  done'
```

Instrucciones globales por agente: Codex `~/.codex/AGENTS.md`, Claude Code `~/.claude/CLAUDE.md`, OpenCode `~/.config/opencode/AGENTS.md` (V2 no lee `CLAUDE.md`).

## Propuesta

1. Commitear `README.md` y `skills/`: sin eso no sobreviven un clone ni la pérdida del disco.
2. Pasar la instalación a `scripts/install.sh` idempotente (symlinks + bloque con marcador `llmwiki:start`) e invocarlo desde el README.
3. En OpenCode evitar copiar el bloque: `"instructions": ["~/me/skills/llmwiki/references/global-instructions.md"]` en `~/.config/opencode/opencode.jsonc`. Codex y Claude Code no tienen include: siguen necesitando append o symlink.
4. Agregar remote para persistir el repo fuera de la máquina.
5. Deduplicar instrucciones: resuelto eliminando `AGENTS.md` y `CLAUDE.md` (ver Decisión).

## `AGENTS.md` del repo

Carga en cada turno para sesiones abiertas dentro del checkout del repo. Su función real es el caso en que la skill **no** se carga: editar la skill no cumple su `description`, así que un agente puede entrar al repo sin leer `SKILL.md`.

Duplicación medida: 10 de sus 11 reglas ya están en `SKILL.md`. Único aporte propio: identidad del repo (la skill no la bóveda), el bootstrap "leé `SKILL.md`" y el no commitear.

Versión mínima propuesta:

```markdown
# me

Este repo contiene la skill del me (`skills/llmwiki/`), no la bóveda:
la memoria vive en `~/.me/Wiki`.

- Antes de tocar la skill o la bóveda, leé `skills/llmwiki/SKILL.md`.
- Instrucciones y metadatos de la skill en inglés; contenido de la bóveda en español.
- No commitees ni publiques sin pedido explícito.
```

`CLAUDE.md` depende de este archivo: si se borra, hay que actualizarlo.

## Decisión (2026-11-10)

Se eliminaron `AGENTS.md` y `CLAUDE.md`: 10 de 11 reglas duplicaban `SKILL.md` y ninguno estaba commiteado, así que no había historial que preservar. El repo queda sin instrucciones de proyecto; se acepta el costo de que un agente que edite la skill no tenga bootstrap propio (el bloque global sigue aplicando). README reducido a instalación y estructura de la bóveda.

## Pendiente

- ¿Remote y visibilidad del repo?
- ¿`Plantillas/` sigue en la bóveda o se versiona en el repo?
