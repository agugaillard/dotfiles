---
name: xj dashboard
description: Quiet, high-contrast personal developer cockpit at the craft bar of Linear, Vercel, and Raycast.
colors:
  canvas-light: "#f6f7f9"
  sidebar-light: "#f0f2f5"
  panel-light: "#ffffff"
  raised-light: "#fafbfc"
  subtle-light: "#ebedf1"
  border-light: "#e1e4ea"
  border-soft-light: "#eceef2"
  border-strong-light: "#c5cbd5"
  ink-light: "#0f172a"
  muted-light: "#475569"
  dim-light: "#64748b"
  canvas-dark: "#0b0b0b"
  sidebar-dark: "#101010"
  panel-dark: "#151515"
  raised-dark: "#1b1b1b"
  subtle-dark: "#222222"
  border-dark: "#252525"
  border-soft-dark: "#1e1e1e"
  border-strong-dark: "#373737"
  ink-dark: "#ededed"
  muted-dark: "#a3a3a3"
  dim-dark: "#828282"
  accent-default: "#4f46e5"
  accent-ink-light: "#4338ca"
  status-ok-light: "#15803d"
  status-ok-dark: "#4ade80"
  status-warn-light: "#b45309"
  status-warn-dark: "#fbbf24"
  status-danger-light: "#c81e1e"
  status-danger-dark: "#f87171"
typography:
  page-title:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.022em"
  section-title:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "'cv02', 'cv03', 'cv04', 'cv11'"
  nav-group:
    fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "10.5px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.04em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  xs: "4px"
  sm: "6px"
  md: "9px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "24px"
components:
  button-default:
    backgroundColor: "{colors.panel-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.sm}"
    height: "32px"
    padding: "0 12px"
  button-primary:
    backgroundColor: "{colors.accent-default}"
    textColor: "{colors.panel-light}"
    rounded: "{rounded.sm}"
    height: "32px"
    padding: "0 12px"
  button-sm:
    height: "28px"
    padding: "0 9px"
    rounded: "{rounded.sm}"
  badge:
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design System: xj dashboard

## Overview

**Creative North Star: "The Quiet Cockpit"**

`xj dashboard` executes the modern developer-tool category standard straight—zero gimmick, zero ornament—at the craft bar of **Linear**, **Vercel**, and **Raycast**. Designed for hours of daily operational use across isolated work and personal profiles, the interface disappears into the task: neutral surfaces hold dense delivery queues, Orca agent streams, and live infrastructure/data workbenches with calm clarity and predictable controls.

Both themes are first-class citizens. Daylight mode pairs a cool alabaster canvas with crisp white panels and soft slate hairlines. Dark mode uses pure neutral charcoal grays with zero blue cast so late-evening sessions remain comfortable and glare-free. Profile-scoped accent colors—including theme-adaptive monochrome—mark only primary actions, active selections, and focus rings.

**Key Characteristics:**
- Pure neutral dark grays with zero blue tint and crisp cool-alabaster daylight surfaces.
- One workhorse UI typeface (`Inter`) with tabular numerals and `JetBrains Mono` reserved strictly for code, IDs, shortcuts, and diffs.
- Hairline-first separation (`1px` borders) paired with restrained ambient shadows.
- Full-width responsive shell: collapsible left rail, fluid workspace, collapsible right Orca agents rail, slim live status footer, and slide-over mobile navigation drawer.
- Consistent WCAG AA dim/muted text contrast across both themes.

## Colors

Restrained neutral surfaces let semantic state signals and per-profile accents carry clear meaning without visual noise.

### Primary
- **Indigo Default** (`#4f46e5`): Default profile accent for primary actions, active indicators, and focus rings. Overridden per profile by preset hex, custom hex, or monochrome (`mono`).
- **Indigo Ink** (`#4338ca`): High-contrast light-mode accent ink for active icons, tab underlines, and links.

### Neutral (Light)
- **Alabaster Canvas** (`#f6f7f9`): Page background beneath panels and workspaces.
- **Mist Rail** (`#f0f2f5`): Sidebars and bottom status bar separation layer.
- **Paper Panel** (`#ffffff`): Elevated cards, modals, drawers, inputs, and command palette.
- **Hairline Border** (`#e1e4ea`) / **Soft Rule** (`#eceef2`) / **Strong Border** (`#c5cbd5`).
- **Slate Ink** (`#0f172a`), **Muted Slate** (`#475569`), **Dim Slate** (`#64748b`, ≥4.6:1 contrast on canvas and panels).

### Neutral (Dark — Zero Blue Cast)
- **Obsidian Canvas** (`#0b0b0b`): Deep neutral base canvas.
- **Carbon Rail** (`#101010`): Left navigation rail, right Orca rail, and status bar.
- **Graphite Panel** (`#151515`): Primary cards, dialogs, and drawers.
- **Raised Charcoal** (`#1b1b1b`): Toolbars, active nav pill, and raised controls.
- **Neutral Hairline** (`#252525`) / **Soft Rule** (`#1e1e1e`) / **Strong Border** (`#373737`).
- **Crisp Chalk** (`#ededed`), **Muted Ash** (`#a3a3a3`), **Dim Ash** (`#828282`, ≥4.7:1 contrast on panels).

### Semantic
- **Success:** `#15803d` (light) / `#4ade80` (dark)
- **Warning:** `#b45309` (light) / `#fbbf24` (dark)
- **Danger:** `#c81e1e` (light) / `#f87171` (dark)

### Named Rules
**The Zero Blue Dark Rule.** Dark surfaces, borders, and muted grays remain strictly achromatic (`R = G = B`) so evening sessions stay calm and never drift toward navy or slate.

**The Profile Accent Restraint Rule.** `--accent` applies only to primary buttons, active selections, active nav icons, and focus rings—never decorating inactive chrome or large background regions.

## Typography

**UI & Headings:** `Inter` (`ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif`) carries every heading, label, control, and body line with OpenType `'cv02', 'cv03', 'cv04', 'cv11'`.
**Code & Data:** `JetBrains Mono` (`ui-monospace, 'SF Mono', Menlo, monospace`) is reserved for IDs, SQL, HTTP payloads, diffs, ports, logs, and keyboard shortcut caps.

### Hierarchy
- **Page Title** (600, `20px`, line-height `1.25`, tracking `-0.022em`): Top-level view heading.
- **Section Title** (600, `18px`, line-height `1.3`, tracking `-0.02em`): Editorial settings and major workspace section headers.
- **Body** (400–500, `13px`, line-height `1.5`): Default control, row, and reading density.
- **Nav Group Label** (600, `10.5px`, uppercase, tracking `0.04em`): Quiet grouping headers inside the left navigation rail.
- **Mono Data** (500, `12px`, line-height `1.5`, tabular numerals): Ticket keys, PR numbers, TOTP codes, timestamps, and command caps.

## Layout

- **Desktop (`> 1160px`):** Three-column grid — `216px` left rail (collapses to `52px` via `⌘/Ctrl+B`) + fluid main workspace (`padding: 18px 24px 48px`) + `304px` right Orca agents/notifications rail (toggles via `⌘/Ctrl+I`) above a fixed `28px` status bar.
- **Split / Tablet (`861px–1160px`):** Right agents rail collapses automatically so main workbenches and Settings retain comfortable width.
- **Settings Editorial Grid (`> 1220px`):** `max-width: 1000px`, two columns (`minmax(0, 1fr) 188px`, gap `28px`) with sticky right TOC; stacks cleanly with top search input below `1220px`.
- **Mobile (`≤ 860px`):** Fixed `48px` mobile top bar (menu trigger, route title, quick search button), `272px` slide-over navigation drawer with backdrop and Escape/route-change close, single-column forms/cards, and a `30px` bottom status bar pinning `?` and refresh while scrolling integration items cleanly with a right-edge fade mask.

## Elevation & Depth

Structure relies primarily on tonal steps between canvas, rail, and panel plus crisp `1px` borders, supported by subtle ambient shadows on elevated layers.

**Shadow Vocabulary:**
- **Card (`--shadow-card`):** `0 1px 2px rgba(15, 23, 42, 0.045), 0 0 0 0.5px rgba(15, 23, 42, 0.02)` (light) / `0 1px 2px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.03)` (dark).
- **Elevated (`--shadow-elevated`):** `0 4px 12px rgba(15, 23, 42, 0.08), 0 18px 44px rgba(15, 23, 42, 0.14)` (light) / `0 14px 36px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.05)` (dark) — modals, popovers, command palette, toasts, floating chat windows.
- **Drawer (`--shadow-drawer`):** `-12px 0 40px rgba(15, 23, 42, 0.14)` (light) / `-14px 0 42px rgba(0, 0, 0, 0.62)` (dark).

## Shapes

- Small caps & inline code: `4px` radius (`--radius-xs`).
- Buttons, inputs, nav items, workbench list rows: `6px` radius (`--radius-sm`).
- Cards, tables, drawers: `9px` radius (`--radius`).
- Editorial surfaces, Home focus panels, modals, command palette, floating windows: `12px` radius (`--radius-lg`).
- Status badges, tags, filter chips: `999px` pill radius.

## Components

- **Sidebar Navigation:** Top brand header (`xj` mark + collapse button), Raycast-style `Search… ⌘K` trigger, subtle uppercase group headings (`Workspace`, `Delivery`, `Infrastructure & Data`), compact `30px`-ish rows, quiet neutral `EXPERIMENTAL` pill, bottom utility links (`Automations & Skills`, `Settings` + agents rail toggle), and profile switcher popover. Active item sits on an elevated panel pill with hairline border and accent-tinted icon.
- **Buttons:** `32px` standard height (`28px` `.btn-sm`), `6px` radius, `500` weight, `1px` border, subtle card shadow, hover border strengthening, subtle `0.99` active press, `0.48` disabled opacity. `.btn-primary` uses profile `--accent` and calculated contrast ink.
- **Badges & Pills:** Full pill (`999px`), `11px`, `500` weight, semantic soft background + matching hairline border.
- **Workbench Active Items:** SQL, HTTP, Redis, and DevUtils active tree/tool items use `--accent-soft` fill with a full `inset 0 0 0 1px var(--accent-border)` ring—never a one-sided left stripe inside a rounded box.
- **Loading & Overlays:** Route transitions render a subtle pulsing dot and label; Home displays a structural 3-column skeleton matching its live queue/detail/calendar layout. Modals and Command Palette use `12px` radius, subtle blurred backdrop, and `--shadow-elevated`.
- **Status Bar:** Solid matte `28px` desktop (`30px` mobile) bottom strip with live connection dots, tabular numerals, and elevated upward popovers.

## Do's and Don'ts

### Do:
- **Do** use neutral gray tokens (`--bg`, `--bg-sidebar`, `--bg-panel`, `--border`) so dark mode stays strictly blue-free and light mode stays crisp alabaster.
- **Do** reserve `JetBrains Mono` for code, IDs, diffs, ports, logs, TOTP digits, and keyboard caps, applying `font-variant-numeric: tabular-nums` on counts and metrics.
- **Do** maintain ≥4.5:1 contrast for body, muted, and dim text tokens across both themes.
- **Do** use crisp full hairline rings (`inset 0 0 0 1px var(--accent-border)`) and soft fills for selected rounded items.
- **Do** honor `prefers-reduced-motion` across all animations and transitions.

### Don't:
- **Don't** introduce decorative gradients, glowing halos, or colored wash backgrounds across inactive navigation or cards.
- **Don't** add one-sided left/right accent stripe bars onto rounded cards or workbench list buttons.
- **Don't** leave intermediate non-loaded font weights (`550`, `650`) when `500`/`600` are loaded.
- **Don't** wrap mobile navigation links into tall multi-row headers—always keep the `48px` mobile top bar + slide-over drawer.
- **Don't** let bottom status bar items compress and overlap on narrow screens.
