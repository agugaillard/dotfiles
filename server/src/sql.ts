import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Client as PgClient } from 'pg';
import { createConnection as createMysqlConnection } from 'mysql2/promise';
import { ConfigError, getConnectionForQuery, type DbConnection } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

export type SqlTableInfo = {
  name: string;
  type: string;
  rows: number | null;
  columns: { name: string; type: string }[];
};

export type SqlSchema = {
  kind: 'sqlite' | 'postgres' | 'mysql';
  label: string;
  path: string | null;
  readOnly: true;
  tables: SqlTableInfo[];
};

export type SqlQueryResult = {
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  elapsedMs: number;
};

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

function resolveSqlitePath(filePath: string): string {
  const expanded = expandHome(filePath);
  return path.isAbsolute(expanded) ? expanded : path.resolve(projectRoot, expanded);
}

function limitOf(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), MAX_LIMIT) : DEFAULT_LIMIT;
}

function normalizeReadOnlySql(raw: unknown): string {
  if (typeof raw !== 'string') throw new ConfigError('La query es obligatoria.');

  const sql = raw.trim().replace(/;\s*$/, '');
  if (!sql) throw new ConfigError('La query está vacía.');
  if (sql.includes(';')) throw new ConfigError('Solo se permite una sentencia por vez.');

  const withoutComments = sql.replace(/^(?:\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*/, '');
  const firstWord = withoutComments.split(/\s+/, 1)[0]?.toLowerCase();
  if (!firstWord || !['select', 'with', 'explain', 'show', 'describe', 'desc'].includes(firstWord)) {
    throw new ConfigError(
      'Las conexiones se consultan en modo lectura: usá SELECT, WITH, EXPLAIN, SHOW o DESCRIBE.',
    );
  }

  return sql;
}

function serialize(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `<blob ${value.length} bytes>`;
  if (value instanceof Uint8Array) return `<blob ${value.byteLength} bytes>`;
  return value ?? null;
}

function errorMessage(err: unknown): ConfigError {
  const message = err instanceof Error ? err.message : String(err);
  return new ConfigError(message.replace(/\s+/g, ' ').trim(), 400);
}

function describe(connection: DbConnection): string {
  if (connection.driver === 'sqlite') return connection.filePath ?? 'sin archivo';
  return `${connection.host ?? '—'}:${connection.port ?? '—'}/${connection.database ?? '—'}`;
}

function sqliteSchema(filePath: string, connection: DbConnection): SqlSchema {
  const db = new DatabaseSync(resolveSqlitePath(filePath), { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as unknown as { name: string; type: string }[];

    return {
      kind: 'sqlite',
      label: connection.name,
      path: describe(connection),
      readOnly: true,
      tables: tables.map((table) => {
        const quoted = `"${table.name.replaceAll('"', '""')}"`;
        const columns = db.prepare(`PRAGMA table_info(${quoted})`).all() as unknown as {
          name: string;
          type: string;
        }[];
        let rows: number | null = null;
        try {
          const count = db.prepare(`SELECT COUNT(*) AS total FROM ${quoted}`).get() as
            | { total: number | bigint }
            | undefined;
          rows = Number(count?.total ?? 0);
        } catch {
          // una vista puede no poder contarse
        }
        return {
          name: table.name,
          type: table.type,
          rows,
          columns: columns.map((column) => ({ name: column.name, type: column.type })),
        };
      }),
    };
  } finally {
    db.close();
  }
}

async function pgSchema(connection: DbConnection & { password: string | null }): Promise<SqlSchema> {
  const client = new PgClient({
    host: connection.host ?? undefined,
    port: connection.port ?? undefined,
    database: connection.database ?? undefined,
    user: connection.username ?? undefined,
    password: connection.password ?? undefined,
    ssl: connection.ssl ? true : undefined,
    connectionTimeoutMillis: 10_000,
  });

  try {
    await client.connect();
    const result = await client.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      `SELECT table_schema, table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
       ORDER BY table_schema, table_name, ordinal_position
       LIMIT 5000`,
    );

    const tables = new Map<string, SqlTableInfo>();
    for (const row of result.rows) {
      const name =
        row.table_schema === 'public' ? row.table_name : `${row.table_schema}.${row.table_name}`;
      const table = tables.get(name) ?? { name, type: 'table', rows: null, columns: [] };
      table.columns.push({ name: row.column_name, type: row.data_type });
      tables.set(name, table);
    }

    return {
      kind: 'postgres',
      label: connection.name,
      path: describe(connection),
      readOnly: true,
      tables: [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

async function mysqlSchema(connection: DbConnection & { password: string | null }): Promise<SqlSchema> {
  const client = await createMysqlConnection({
    host: connection.host ?? undefined,
    port: connection.port ?? undefined,
    database: connection.database ?? undefined,
    user: connection.username ?? undefined,
    password: connection.password ?? undefined,
    ssl: connection.ssl ? {} : undefined,
    connectTimeout: 10_000,
    multipleStatements: false,
  });

  try {
    const [rows] = (await client.query(
      `SELECT table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = DATABASE()
       ORDER BY table_name, ordinal_position`,
    )) as unknown as [{ table_name: string; column_name: string; data_type: string }[], unknown];

    const tables = new Map<string, SqlTableInfo>();
    for (const row of rows) {
      const table = tables.get(row.table_name) ?? {
        name: row.table_name,
        type: 'table',
        rows: null,
        columns: [],
      };
      table.columns.push({ name: row.column_name, type: row.data_type });
      tables.set(row.table_name, table);
    }

    return {
      kind: 'mysql',
      label: connection.name,
      path: describe(connection),
      readOnly: true,
      tables: [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export async function getConnectionSchema(id: number): Promise<SqlSchema> {
  const connection = getConnectionForQuery(id);
  try {
    if (connection.driver === 'sqlite') {
      if (!connection.filePath) throw new ConfigError('La conexión SQLite no tiene archivo.');
      return sqliteSchema(connection.filePath, connection);
    }
    if (connection.driver === 'postgres') return await pgSchema(connection);
    return await mysqlSchema(connection);
  } catch (err) {
    throw errorMessage(err);
  }
}

export async function runConnectionQuery(
  id: number,
  rawSql: unknown,
  rawLimit: unknown,
): Promise<SqlQueryResult> {
  const sql = normalizeReadOnlySql(rawSql);
  const limit = limitOf(rawLimit);
  const connection = getConnectionForQuery(id);
  const started = performance.now();

  try {
    if (connection.driver === 'sqlite') {
      if (!connection.filePath) throw new ConfigError('La conexión SQLite no tiene archivo.');
      const db = new DatabaseSync(resolveSqlitePath(connection.filePath), { readOnly: true });
      try {
        db.exec('PRAGMA query_only = ON;');
        const statement = db.prepare(sql);
        const columns = statement.columns().map((column) => column.name);
        const rows: Record<string, unknown>[] = [];
        let truncated = false;
        for (const row of statement.iterate()) {
          if (rows.length >= limit) {
            truncated = true;
            break;
          }
          const mapped: Record<string, unknown> = {};
          for (const column of columns) mapped[column] = serialize(row[column]);
          rows.push(mapped);
        }
        return { columns, rows, truncated, elapsedMs: Math.round(performance.now() - started) };
      } finally {
        db.close();
      }
    }

    if (connection.driver === 'postgres') {
      const client = new PgClient({
        host: connection.host ?? undefined,
        port: connection.port ?? undefined,
        database: connection.database ?? undefined,
        user: connection.username ?? undefined,
        password: connection.password ?? undefined,
        ssl: connection.ssl ? true : undefined,
        connectionTimeoutMillis: 10_000,
      });
      try {
        await client.connect();
        await client.query('SET statement_timeout = 15000');
        await client.query('BEGIN TRANSACTION READ ONLY');
        const result = await client.query(sql);
        await client.query('ROLLBACK');
        const columns = result.fields.map((field) => field.name);
        const rows = result.rows.slice(0, limit).map((row: Record<string, unknown>) => {
          const mapped: Record<string, unknown> = {};
          for (const column of columns) mapped[column] = serialize(row[column]);
          return mapped;
        });
        return {
          columns,
          rows,
          truncated: result.rows.length > limit,
          elapsedMs: Math.round(performance.now() - started),
        };
      } finally {
        await client.end().catch(() => {});
      }
    }

    const client = await createMysqlConnection({
      host: connection.host ?? undefined,
      port: connection.port ?? undefined,
      database: connection.database ?? undefined,
      user: connection.username ?? undefined,
      password: connection.password ?? undefined,
      ssl: connection.ssl ? {} : undefined,
      connectTimeout: 10_000,
      multipleStatements: false,
    });
    try {
      await client.query('START TRANSACTION READ ONLY');
      const [result, fields] = await client.query({ sql, timeout: 15_000 });
      await client.query('ROLLBACK');
      const columns = ((fields ?? []) as { name: string }[]).map((field) => field.name);
      const list = (Array.isArray(result) ? result : []) as unknown as Record<string, unknown>[];
      const rows = list.slice(0, limit).map((row: Record<string, unknown>) => {
        const mapped: Record<string, unknown> = {};
        for (const column of columns) mapped[column] = serialize(row[column]);
        return mapped;
      });
      return {
        columns,
        rows,
        truncated: list.length > limit,
        elapsedMs: Math.round(performance.now() - started),
      };
    } finally {
      await client.end().catch(() => {});
    }
  } catch (err) {
    throw errorMessage(err);
  }
}
