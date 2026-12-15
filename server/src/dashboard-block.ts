import type { TaskBlock } from './db.js';
import { sendHttpRequest } from './http.js';
import { runConnectionQuery } from './sql.js';
import { runConfigQuery } from './sqlite.js';
import { runTaskSnippet } from './task-runner.js';
import { ConfigError } from './db.js';

export async function runDashboardBlock(block: TaskBlock) {
  if (block.kind === 'snippet') {
    const command = block.content?.trim();
    if (!command) throw new ConfigError('Snippet is empty.', 400);
    return { kind: 'snippet' as const, ...(await runTaskSnippet(command)) };
  }

  if (block.kind === 'sql') {
    const query = block.query?.trim();
    if (!query) throw new ConfigError('SQL query is empty.', 400);
    const result = block.connectionId
      ? await runConnectionQuery(block.connectionId, query, 200, false)
      : runConfigQuery(query, 200, false);
    return { kind: 'sql' as const, ok: true as const, ...result };
  }

  if (block.kind === 'http') {
    const url = block.url?.trim();
    if (!url) throw new ConfigError('HTTP URL is empty.', 400);
    return {
      kind: 'http' as const,
      ...(await sendHttpRequest({
        method: block.method ?? 'GET',
        url,
        body: block.requestBody ?? '',
      })),
    };
  }

  throw new ConfigError('Task block cannot be executed.', 400);
}
