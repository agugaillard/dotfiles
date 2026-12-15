import { DatabaseSync } from 'node:sqlite';
import { ConfigError, currentDatabase, currentDatabasePath } from './db.js';
import { buildRowDelete, buildRowUpdate, execSqliteUpdate, readSqliteSchema } from './sql.js';

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;
const SENSITIVE_COLUMN = /(password|passwd|secret|token|api[_-]?key)/i;

export type SqliteColumn = { name: string; type: string };

export type SqliteTable = {
  name: string;
  type: string;
  rows: number;
  columns: SqliteColumn[];
  primaryKey: string[];
};

export type SqliteConfigInfo = {
  path: string;
  readOnly: boolean;
  tables: SqliteTable[];
};

export type SqliteQueryResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  elapsedMs: number;
};

export function updateConfigRow(raw: {
  table?: unknown;
  key?: unknown;
  changes?: unknown;
}): { updated: number } {
  const tableName = String(raw.table ?? '').trim();
  if (!tableName) throw new ConfigError('Table is required.');

  const info = getConfigDatabaseInfo();
  const table = info.tables.find((item) => item.name === tableName);
  if (!table) throw new ConfigError(`Unknown table "${tableName}".`);
  if (table.type !== 'table') throw new ConfigError('Views cannot be edited.');

  const { statement, values } = buildRowUpdate(
    'sqlite',
    table,
    (raw.key ?? {}) as Record<string, unknown>,
    (raw.changes ?? {}) as Record<string, unknown>,
  );

  return { updated: execSqliteUpdate(currentDatabasePath(), statement, values) };
}

export function deleteConfigRow(raw: { table?: unknown; key?: unknown }): {
  deleted: number;
} {
  const tableName = String(raw.table ?? '').trim();
  if (!tableName) throw new ConfigError('Table is required.');

  const info = getConfigDatabaseInfo();
  const table = info.tables.find((item) => item.name === tableName);
  if (!table) throw new ConfigError(`Unknown table "${tableName}".`);

  const { statement, values } = buildRowDelete(
    'sqlite',
    table,
    (raw.key ?? {}) as Record<string, unknown>,
  );
  return { deleted: execSqliteUpdate(currentDatabasePath(), statement, values) };
}

export function getConfigDatabaseInfo(): SqliteConfigInfo {
  currentDatabase(); // Initialize the profile before opening its file.
  return {
    path: currentDatabasePath(),
    readOnly: false,
    tables: readSqliteSchema(currentDatabasePath()).map((table) => ({
      ...table,
      rows: table.rows ?? 0,
    })),
  };
}

function normalizeSql(raw: unknown, allowWrite: boolean): string {
  if (typeof raw !== 'string') throw new ConfigError('Query is required.');

  const sql = raw.trim().replace(/;\s*$/, '');
  if (!sql) throw new ConfigError('Query is empty.');
  if (sql.includes(';')) throw new ConfigError('Only one statement is allowed at a time.');

  if (!allowWrite) {
    const withoutComments = sql.replace(/^(?:\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*/, '');
    const firstWord = withoutComments.split(/\s+/, 1)[0]?.toLowerCase();
    if (!firstWord || !['select', 'with', 'explain'].includes(firstWord)) {
      throw new ConfigError(
        'The configuration database is read-only: use SELECT, WITH, or EXPLAIN.',
      );
    }
  }

  return sql;
}

function serializeValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return `<blob ${value.byteLength} bytes>`;
  return value ?? null;
}

export function runConfigQuery(
  rawSql: unknown,
  requestedLimit: unknown,
  allowWrite = true,
): SqliteQueryResult {
  const sql = normalizeSql(rawSql, allowWrite);
  const parsedLimit = Number(requestedLimit);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(Math.trunc(parsedLimit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  const started = performance.now();

  try {
    currentDatabase(); // Initialize the profile before opening its database.
    const database = new DatabaseSync(currentDatabasePath(), { readOnly: !allowWrite });
    try {
      if (!allowWrite) database.exec('PRAGMA query_only = ON;');
      const statement = database.prepare(sql);
      const columns = statement.columns().map((column) => column.name);
      if (allowWrite && columns.length === 0) {
        const result = statement.run();
        return {
          columns: ['changes'],
          rows: [{ changes: Number(result.changes ?? 0) }],
          truncated: false,
          elapsedMs: Math.round(performance.now() - started),
        };
      }
      const sensitive = new Set(columns.filter((name) => SENSITIVE_COLUMN.test(name)));
      const rows: Record<string, unknown>[] = [];
      let truncated = false;

      for (const row of statement.iterate()) {
        if (rows.length >= limit) {
          truncated = true;
          break;
        }
        const mapped: Record<string, unknown> = {};
        for (const column of columns) {
          mapped[column] = sensitive.has(column) ? '[hidden]' : serializeValue(row[column]);
        }
        rows.push(mapped);
      }

      return {
        columns,
        rows,
        truncated,
        elapsedMs: Math.round(performance.now() - started),
      };
    } finally {
      database.close();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError(message, 400);
  }
}
