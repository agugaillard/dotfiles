# AGENTS.md — front

`front/example.html` (with `src/main.js` and `src/scss/main.scss`) is the fixed
template. A real page is produced by filling that template with real data.
The visual design, markup, classes, styles and behavior are already decided: do
not redesign, restyle or restructure them. This file only explains **how to fill
the content**.

## Output

Generate the real page inside the vault, not in this repo:

- `~/.me/Personal/index.html` — copy of `example.html` with the script tag
  pointing to `/index.js`.
- `~/.me/Personal/index.js` — copy of `src/main.js` with real data, importing
  `@front/scss/main.scss` instead of `./scss/main.scss`.

Keep `example.html` untouched as the reference. `npm run dev:vault`
serves that folder and reloads the page whenever an `index` file changes, so a
new generation only needs to replace them. `./install.sh` links the front
dependencies into the folder; there is no build step for the vault page.

The `@front` alias points at `front/src`, so the generated page reuses the
styles and logic without copying the SCSS or installing dependencies again. Do
not add dependencies, APIs or build steps.

## Data shape

Each section is a card; each group is a titled block inside it; each task is one
row. Only these fields exist:

```js
{
  title: "Update the deployment guide",  // required, real text
  ticket: "ABC-151",            // optional, work task only
  note: "Missing the curl example.",  // optional, one short sentence
  due: 2,                       // optional, days from today (0 = today)
  time: "10:00",                // optional, with or without due
  weekday: 2,                   // optional, weekly recurrence (0 = Sunday)
  done: false,                  // optional, only if the source says so
}
```

`ticket` belongs to work tasks only. A shopping item is never a ticket: "Buy
soda" is a purchase to make, so it has no ticket, no status and no ticket
metadata.

Ticket metadata goes in `ticketStatuses` only when the source provides it.
Statuses are limited to `TODO`, `En proceso`, `Review`, `Deployar`.

## Filling rules

### Projects and tasks

- One card per project in the data. Never merge two projects, never invent one,
  never leave an empty card.
- One row per real task. Copy titles literally; do not summarize, merge or split
  them.
- Never combine several list items into one row. "Milk, coffee and bread" is
  three rows, not one.
- Keep the order in which the source lists the tasks. Do not reorder by
  priority, date or alphabetically.
- A note is optional and belongs to its task. Never invent notes or reuse
  another task's note.

### Personal lists

- `Compras`: one product per row. Never group by category, never merge
  duplicates, never join items with commas or conjunctions ("and", "y"). A
  purchase is not a ticket: no `ticket`, no status badge, no ticket metadata.
- `TODO`: one pending personal action per row (call someone, book an
  appointment, buy tickets). Never a ticket and no status badge.
- `Agenda`: one event per row. Do not move an event into `Compras` or `TODO`, or
  the other way around.

### Tickets

- Use a ticket only when the source gives one. Do not invent keys or statuses.
- Several tasks sharing a ticket are grouped under its header; a ticket with a
  single task stays inline. Never group tasks with different tickets.
- Show a status badge only when the status exists in `ticketStatuses`.

### Dates and recurrence

- `due` is a number of days from today, never an absolute date.
- `weekday` marks a weekly event; compute its next occurrence, not a fixed date.
- Never shift overdue tasks to today. If a task is past its date, keep its real
  date.
- Only items with a date appear in the calendar and in "Próximos eventos".
  Tasks without a date never appear there.

### Próximos eventos

- Include pending tasks and events that have a date. Exclude completed items.
- Sort ascending by date, then by time; untimed items come after timed items of
  the same day. Break ties by title.
- Show **all** of them; the list scrolls. Do not cut it to five.
- Recurring events appear **once**, with their next occurrence. Do not repeat
  them week by week.
- Each event shows its title, date and time, and the section it belongs to.

### Calendar

- Mark a day when at least one dated item falls on it in the displayed month.
- Recurring events mark only their next occurrence.
- Do not mark days for tasks without dates or for completed-only days unless the
  template does.

### Counters and progress

- Pending and completed counters, per-section counters and progress bars are
  computed from the rendered tasks. Never hardcode numbers.
- Completed tasks count in totals and progress but never in "Próximos eventos".

### Text

- UI copy stays in Spanish. Never write implementation plans, technical steps or
  "Plan de implementación" blocks.
- The prompt card is the only AI entry point; do not add other AI controls or
  per-task buttons.
- Use real project, ticket and task names from the data. Do not invent
  employers, clients or projects.
- If a value is missing, omit it. Do not write dashes, empty labels or
  placeholders inside task rows.

## Do not change

- Markup, CSS classes, SCSS, icons, typography or layout.
- Filters, hiding completed tasks, `localStorage` state and the calendar logic.
- The prompt card contract: `/opencode/api/session/*` through the Vite proxy,
  with the `personal` skill attached to every prompt. If the skill is missing,
  report the error instead of sending.
- Weather loading and its fallback.

## Verify

1. Counters and progress match the number of rows.
2. "Próximos eventos" is sorted and shows a recurring event only once.
3. Shopping items are individual rows, with no commas or conjunctions joining
   them.
4. Completed tasks are out of "Próximos eventos" but still counted in totals.
5. Every ticket and status comes from the data, and purchases have none.
6. No invented names, notes or placeholder text.
