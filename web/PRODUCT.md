# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary user: a single software/platform engineer running `xj` as a daily personal cockpit across multiple contexts (work and personal profiles, such as Invenco). They keep it open for hours alongside their editor and browser—triaging Jira tickets and GitHub PRs, monitoring Orca agents and floating side chats, and jumping into live Docker, Kubernetes, AWS, SQL, Redis, HTTP, DevUtils, and terminal sessions.

## Product Purpose

Provide one unified, calm, keyboard-first web dashboard for daily engineering operations and personal workflows—replacing scattered browser tabs and CLI lookups with consistent, profile-scoped views over local SQLite configuration and live integrations.

## Positioning

Combines daily delivery queues (Home, Tasks, Jira, GitHub PR reviews, Service Catalog), autonomous agent supervision (Orca agents rail, unified workspace, floating side chats, Automations & Skills), and hands-on infrastructure/data workbenches (Docker, Kubernetes, AWS, SQL, Redis, HTTP, DevUtils, Table, embedded PTY terminal) in one self-hosted local-first app with isolated per-profile data, colors, and integration accounts.

## Operating Context

- Local-first Express + React/Vite SPA backed by SQLite (`data/xj.sqlite`, scoped by `profile_id`).
- Used continuously during long work sessions on desktop displays, split windows, and smaller laptop screens.
- Frequent keyboard navigation: `Cmd/Ctrl+K` command palette, `Cmd/Ctrl+B` collapsible main sidebar, `Cmd/Ctrl+I` collapsible right-hand agents rail, `?` shortcuts modal, `J/K/Enter` Home queue navigation, `Ctrl+\`` embedded tmux drawer, `Cmd/Ctrl+Enter` SQL run.
- Dual theme environments: daylight (light theme) and dim evening lighting (dark theme), plus per-profile accent color (preset hex, custom hex, or `mono` black-and-white).
- Bilingual interface: English (`en`) and Spanish (`es`), selectable per profile with browser language fallback.

## Capabilities and Constraints

- Confirmed routes/modules: Home (`/`), Tasks (`/tasks`, feature-flagged), Agents (`/orca`), Git (`/github` + PR Review), Jira (`/jira`), Services (`/services`), Docker (`/docker`), Kubernetes (`/kubernetes`), AWS (`/aws`), SQL (`/sql`), Redis (`/redis`), HTTP (`/http`), DevUtils (`/devutils`), Table (`/table`, experimental feature-flagged), Automations & Skills (`/automations`), Settings (`/settings`), plus Command Palette, Status Bar, Notifications, Orca Agents Sidebar, Floating Agent/Side Chats, and embedded Terminal.
- **Must preserve (confirmed by user):**
  - Both light and dark themes (no blue-tinted dark mode assumption unless chosen carefully—profiles expect calm, neutral daily usability).
  - Per-profile accent color system (including `mono` black-and-white mode that adapts to light/dark theme) and Admin multi-profile mode.
  - Full bilingual EN/ES support and existing factual UI copy.
  - Sober, quiet aesthetic suitable for intense daily operational use.
  - All existing workflows, integrations, API contracts, and keyboard shortcuts.
- **Redesign scope (confirmed by user):**
  - Full visual redesign (new palette, typography, and component system).
  - Top priorities: hierarchy/spacing/density, main navigation & chrome (sidebar, status bar, modals, side panels), and responsive behavior on medium/small viewports.

## Brand Commitments

- **Standing aesthetic preference (confirmed by user):** Category-standard modern developer SaaS (`canon`), executed straight at the craft level of **Linear**, **Vercel**, and **Raycast** — crisp neutral surfaces, subtle 1px hairline borders, tight keyboard-first density, high contrast in both light and dark modes (neutral dark grays with no blue cast), clean `Inter` + `JetBrains Mono` typography, and restrained profile-driven accents.
- Existing brand assets in `web/public/` (`logo.svg`, `logo-icon.svg`, `favicon.svg`, PWA icons) stay intact.

## Evidence on Hand

- Incumbent React/TypeScript frontend in `web/src/` (`styles.css` ~32k lines, 19+ pages, shared `components.tsx`, `ui.tsx`, `App.tsx`, `StatusBar.tsx`, `CommandPalette.tsx`, `OrcaAgentsSidebar.tsx`).
- Existing brand assets in `web/public/` (`logo.svg`, `logo-icon.svg`, `favicon.svg`, PWA icons).
- Demo preview scripts for credential-free inspection: `scripts/demo.mjs` (`demo:aws`, `demo:github`, `demo:jira`).
- No fabricated metrics, testimonials, or marketing claims belong in this product.

## Product Principles

1. **Calm clarity over chrome:** the tool disappears into the task during hours of continuous use.
2. **Earned consistency:** every module—from Home and Jira to Docker, SQL, and Settings—shares one predictable visual grammar, density scale, and control vocabulary.
3. **Keyboard-first scannability:** hierarchy, alignment, and tabular rhythm let engineers scan dense lists, logs, and status signals immediately.
4. **Strict profile isolation:** active profile identity and accent remain unmistakable without shouting or decorating inactive chrome.
5. **Respect working layouts:** structural responsiveness (collapsible rails, clean wrapping, usable drawers) keeps split-screen and smaller laptop windows productive.

## Accessibility & Inclusion

- Target WCAG AA contrast (`≥4.5:1` for body/placeholder text, `≥3:1` for large text and UI boundaries) across both light and dark themes and across custom/mono profile accents.
- Maintain visible keyboard focus indicators, proper ARIA roles/labels, and `prefers-reduced-motion` safety.
