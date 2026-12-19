---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Surface Brief: xj dashboard shell & web application

- **Scope:** Full-app visual redesign across shared design tokens (`web/src/styles.css`), application shell (`App.tsx`, `StatusBar.tsx`, `CommandPalette.tsx`, `OrcaAgentsSidebar.tsx`, `FloatingChats.tsx`, `Notifications.tsx`, `ui.tsx`, `components.tsx`), and primary workspace pages (`Overview.tsx`, `Tasks.tsx`, `Agents.tsx`, `Github.tsx`, `Jira.tsx`, `Services.tsx`, `Docker.tsx`, `Kubernetes.tsx`, `Aws.tsx`, `Sql.tsx`, `Redis.tsx`, `Http.tsx`, `DevUtils.tsx`, `Automations.tsx`, `Settings.tsx`, `Table.tsx`, `Terminal.tsx`).
- **Mode:** operate
- **Audience:** Daily developer/operator switching between isolated Work and Personal profiles across daylight and evening environments.
- **Job:** Triage active delivery queues, supervise Orca agents and side chats, and operate infrastructure/data workbenches from one calm, keyboard-first cockpit.
- **Constraints:** Preserve light and dark themes (neutral dark grays with no blue tint), per-profile accent colors (including `mono` black-and-white), full EN/ES copy, existing routes/APIs/shortcuts, and responsive usability on medium/small viewports.

## Direction contract

- **THESIS:** Execute the modern developer-tool category standard straight—zero gimmick, zero ornament—at the craft bar of Linear, Vercel, and Raycast, turning a sprawling 32k-line multi-era CSS codebase into one crisp, quiet, ultra-consistent cockpit.
- **OWN-WORLD:** Light mode pairs a clean cool-alabaster canvas (`#f7f8fa`) with crisp white elevated surfaces (`#ffffff`), delicate `#e5e7eb` hairline borders, subtle layered elevation shadows, and deep slate ink (`#0f172a`). Dark mode uses pure neutral charcoal grays (`#0c0c0c` canvas, `#111111` sidebar, `#161616` panels, `#262626` borders, `#ededed` ink) with zero blue cast. One single UI family (`Inter` with tight tracking and tabular numerals) plus `JetBrains Mono` strictly for IDs, code, diffs, ports, queries, and shortcuts. Per-profile `--accent` (`#4f46e5` default, custom hex, or theme-adaptive `mono`) drives only primary actions, active selections, and focus rings.
- **STORY:** On landing, the engineer sees a crisp grouped sidebar with profile switcher and subtle active states, an uncluttered Home triage workspace with clean status pills and scannable rows, a calm right-hand agents/chats rail, and a slim live status footer—and recognizes the exact same buttons, inputs, tables, headers, drawers, and modals on every single route.
- **FIRST VIEWPORT:** Three-column shell (`224px` collapsible left rail + flexible fluid main workspace + `300px` collapsible right Orca agents/chats rail) above a compact `28px` status bar. Main area opens with a clean single-row page header, quick search trigger (`⌘K`), compact summary strip where appropriate, and crisp `10px–12px` rounded bordered cards with consistent `16px–20px` padding, sharp `1px` row dividers, and balanced pill badges.
- **FORM:** Chosen canon direction ("The usual", craft bar pinned by user to Linear, Vercel, and Raycast) from decision round; seed:525929a7abfe70e0.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
