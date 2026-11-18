
<!-- llmwiki:start -->
## LLM Wiki and Personal

Use the installed `personal` skill for personal tasks and daily summaries. Treat
its requests as personal by default. Check Jira and work notes only for a daily
summary or an explicit work request, limited to the requested scope. For personal
edits, preserve stored work content while updating the overview and its page.
Before starting project or ticket work, use the installed `llmwiki` skill and
consult the local Obsidian vault at `~/.me/Wiki`.

Identify the project and ticket from the request, code path, module, branch,
worktree, and workspace references. Read only the matching project/ticket notes
and relevant linked material before planning, editing code, or choosing commands.
Use recorded commands, queries, decisions, and TODOs as context, checking them
against the current request and code. If the project or ticket is ambiguous, ask only
for the missing information; do not guess.

Allow reading and writing throughout the vault for project and ticket work,
maintaining concise current snapshots in the relevant notes. Save only material
knowledge needed to resume work. Consolidate changes into existing sections instead
of appending chat replies, routine execution reports, or dated progress sections.
Skip writes when the useful content has not changed.
Omit routine test results, including successful E2E reports. Retain useful test
procedures and actionable unresolved failures. Save execution evidence only when
the user explicitly requests it.
Keep implementation plans in chat. Create separate design or planning documents
only when the user explicitly requests that saved deliverable.
During the `personal` summary workflow, write Markdown only inside
`~/.me/Wiki/Personal/` and generated frontend files only inside `~/.me/Personal/`,
keeping history and temporary files within the corresponding output directory.
During daily-summary requests, treat every other vault path as read-only and skip
captures or updates to project, ticket, Inbox, and template notes. Resolve daily
write destinations to keep them within those output directories. Write vault content and responses
in Spanish with English technical terms. Maintain one active summary at
`Personal/Personal.md`, updating that same file unless the user requests chat only.
After saving it, publish its complete content to `~/.me/Personal/index.html` and
`index.js` following the repository's `front/AGENTS.md`. Complete and verify both
outputs before reporting success. Chat-only requests skip both file outputs.
Respect requests not to save, task scope, and repository
instructions. If the skill or vault is unavailable, say so and continue using the
context that is available.
<!-- llmwiki:end -->
