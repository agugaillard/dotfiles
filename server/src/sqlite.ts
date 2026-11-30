import { DatabaseSync } from 'node:sqlite';
import { ConfigError, currentDatabase, currentDatabasePath } from './db.js';
import { buildRowUpdate } from './sql.js';

function withReadDatabase<T>(read: (database: DatabaseSync, filePath: string) => T): T {
  currentDatabase(); // Initialize the profile before opening its read-only connection.
  const filePath = currentDatabasePath();
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    database.exec('PRAGMA query_only = ON;');
    return read(database, filePath);
  } finally {
    database.close();
  }
}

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

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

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

  const database = new DatabaseSync(currentDatabasePath());
  try {
    const result = database.prepare(statement).run(...(values as never[]));
    return { updated: Number(result.changes ?? 0) };
  } finally {
    database.close();
  }
}

export function getConfigDatabaseInfo(): SqliteConfigInfo {
  return withReadDatabase((readDb, databasePath) => {
    const tables = readDb
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as unknown as { name: string; type: string }[];

    return {
      path: databasePath,
      readOnly: true,
      tables: tables.map((table) => {
        const quoted = quoteIdentifier(table.name);
        const columns = readDb.prepare(`PRAGMA table_info(${quoted})`).all() as unknown as {
          name: string;
          type: string;
          pk: number;
        }[];
        let rows = 0;
        try {
          const count = readDb.prepare(`SELECT COUNT(*) AS total FROM ${quoted}`).get() as
            | { total: number | bigint }
            | undefined;
          rows = Number(count?.total ?? 0);
        } catch {
          // some views may fail to be counted
        }
        return {
          name: table.name,
          type: table.type,
          rows,
          columns: columns.map((column) => ({ name: column.name, type: column.type })),
          primaryKey: columns
            .filter((column) => column.pk > 0)
            .sort((a, b) => a.pk - b.pk)
            .map((column) => column.name),
        };
      }),
    };
  });
}

function normalizeSql(raw: unknown): string {
  if (typeof raw !== 'string') throw new ConfigError('Query is required.');

  const sql = raw.trim().replace(/;\s*$/, '');
  if (!sql) throw new ConfigError('Query is empty.');
  if (sql.includes(';')) throw new ConfigError('Only one statement is allowed at a time.');

  const withoutComments = sql.replace(/^(?:\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*/, '');
  const firstWord = withoutComments.split(/\s+/, 1)[0]?.toLowerCase();
  if (!firstWord || !['select', 'with', 'explain'].includes(firstWord)) {
    throw new ConfigError('The configuration database is read-only: use SELECT, WITH, or EXPLAIN.');
  }

  return sql;
}

function serializeValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return `<blob ${value.byteLength} bytes>`;
  return value ?? null;
}

export function runConfigQuery(rawSql: unknown, requestedLimit: unknown): SqliteQueryResult {
  const sql = normalizeSql(rawSql);
  const parsedLimit = Number(requestedLimit);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(Math.trunc(parsedLimit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  const started = performance.now();

  try {
    return withReadDatabase((readDb) => {
      const statement = readDb.prepare(sql);
      const columns = statement.columns().map((column) => column.name);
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
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ConfigError(message, 400);
  }
}
