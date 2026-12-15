import { ConfigError, getAppSettings } from './db.js';
import { deleteOpenCodeSession, runOpenCode } from './opencode.js';
import { getConnectionSchema, type SqlSchema } from './sql.js';
import { getConfigDatabaseInfo } from './sqlite.js';

const MAX_PROMPT_CHARS = 4_000;
const MAX_SCHEMA_CHARS = 40_000;
const GENERATE_TIMEOUT_MS = 180_000;

export type SqlGenerationResult = {
  sql: string;
  explanation: string;
};

function dialectName(kind: SqlSchema['kind']): string {
  if (kind === 'postgres') return 'PostgreSQL';
  if (kind === 'mysql') return 'MySQL';
  return 'SQLite';
}

function configSchema(): SqlSchema {
  const info = getConfigDatabaseInfo();
  return {
    kind: 'sqlite',
    label: 'Local configuration',
    path: info.path,
    readOnly: true,
    tables: info.tables,
  };
}

function schemaText(schema: SqlSchema): string {
  const lines: string[] = [];
  let used = 0;
  for (const table of schema.tables) {
    const kind = table.type.toUpperCase() === 'VIEW' ? 'VIEW' : 'TABLE';
    const rows = table.rows !== null ? ` (~${table.rows} rows)` : '';
    const columns = table.columns.map((column) => {
      const primaryKey = table.primaryKey.includes(column.name) ? ' PRIMARY KEY' : '';
      return `  ${column.name} ${column.type || 'ANY'}${primaryKey}`;
    });
    const block = [`${kind} ${table.name}${rows}`, ...columns].join('\n');
    if (used + block.length > MAX_SCHEMA_CHARS) {
      lines.push('-- remaining tables omitted because the schema is too large');
      break;
    }
    lines.push(block);
    used += block.length + 1;
  }
  return lines.join('\n\n') || '-- no tables available';
}

function buildPrompt(schema: SqlSchema, request: string): string {
  return [
    'You write one read-only SQL query for the database schema below.',
    'Return only JSON, with no Markdown and no extra text:',
    '{"sql":"<one SQL query>","explanation":"<one short sentence>"}',
    '',
    'Rules:',
    `- Target SQL dialect: ${dialectName(schema.kind)}.`,
    '- Use only tables and columns that appear in the schema. Never invent identifiers.',
    '- Return a single read-only statement starting with SELECT or WITH (or EXPLAIN).',
    '- Do not include INSERT, UPDATE, DELETE, DDL, or multiple statements.',
    '- Prefer explicit column lists over SELECT *. Add a LIMIT only for row-detail queries, not aggregates.',
    '- Write SQL keywords in uppercase.',
    '- Write the explanation in the same language as the request.',
    '',
    '<schema>',
    schemaText(schema),
    '</schema>',
    '',
    '<request>',
    request,
    '</request>',
  ].join('\n');
}

function validateGeneratedSql(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ConfigError('OpenCode did not return a SQL query.', 502);
  }
  const sql = value.trim();
  if (!sql) throw new ConfigError('OpenCode returned an empty SQL query.', 502);

  const withoutTrailing = sql.replace(/;\s*$/, '');
  if (withoutTrailing.includes(';')) {
    throw new ConfigError('OpenCode returned more than one SQL statement.', 502);
  }
  const withoutComments = withoutTrailing.replace(
    /^(?:\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*/,
    '',
  );
  const firstWord = withoutComments.split(/\s+/, 1)[0]?.toLowerCase();
  if (!firstWord || !['select', 'with', 'explain'].includes(firstWord)) {
    throw new ConfigError('OpenCode returned a non read-only SQL statement.', 502);
  }
  return sql;
}

function parseResponse(text: string): SqlGenerationResult {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown = null;
  let isJson = false;
  try {
    parsed = JSON.parse(cleaned) as unknown;
    isJson = true;
  } catch {
    // Fall back to raw SQL below.
  }

  if (isJson) {
    const raw =
      parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    return {
      sql: validateGeneratedSql(raw.sql),
      explanation:
        typeof raw.explanation === 'string' ? raw.explanation.trim() : '',
    };
  }

  if (cleaned.startsWith('{')) {
    throw new ConfigError('OpenCode returned an invalid SQL query response.', 502);
  }
  return { sql: validateGeneratedSql(cleaned), explanation: '' };
}

export async function generateSqlQuery(
  raw: Record<string, unknown>,
): Promise<SqlGenerationResult> {
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  if (!prompt) throw new ConfigError('Describe the query first.');
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new ConfigError('The query description is too long.');
  }

  const connectionKey =
    raw.connection === undefined || raw.connection === null
      ? 'config'
      : String(raw.connection).trim();
  let schema: SqlSchema;
  if (!connectionKey || connectionKey === 'config') {
    schema = configSchema();
  } else {
    const connectionId = Number(connectionKey);
    if (!Number.isInteger(connectionId) || connectionId < 1) {
      throw new ConfigError('Invalid connection.');
    }
    schema = await getConnectionSchema(connectionId);
  }
  const settings = getAppSettings();

  let sessionId: string | null = null;
  try {
    const result = await runOpenCode({
      prompt: buildPrompt(schema, prompt),
      title: 'SQL query generator',
      timeoutMs: GENERATE_TIMEOUT_MS,
      ...(settings.opencodeModel ? { model: settings.opencodeModel } : {}),
    });
    sessionId = result.sessionId;
    if (result.error) {
      throw new ConfigError(result.error, 502);
    }
    return parseResponse(result.text);
  } finally {
    // Keep the internal generator out of the OpenCode session history.
    if (sessionId) await deleteOpenCodeSession(sessionId);
  }
}
