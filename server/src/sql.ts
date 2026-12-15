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
  primaryKey: string[];
};

export type SqlSchema = {
  kind: 'sqlite' | 'postgres' | 'mysql';
  label: string;
  path: string | null;
  readOnly: boolean;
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

function normalizeConnectionSql(raw: unknown, allowWrite: boolean): string {
  if (typeof raw !== 'string') throw new ConfigError('Query is required.');

  const sql = raw.trim().replace(/;\s*$/, '');
  if (!sql) throw new ConfigError('Query is empty.');
  if (sql.includes(';')) throw new ConfigError('Only one statement is allowed at a time.');

  if (!allowWrite) {
    const withoutComments = sql.replace(/^(?:\s*--[^\n]*\n|\s*\/\*[\s\S]*?\*\/)*\s*/, '');
    const firstWord = withoutComments.split(/\s+/, 1)[0]?.toLowerCase();
    if (
      !firstWord ||
      !['select', 'with', 'explain', 'show', 'describe', 'desc'].includes(firstWord)
    ) {
      throw new ConfigError(
        'Connections are queried in read-only mode: use SELECT, WITH, EXPLAIN, SHOW, or DESCRIBE.',
      );
    }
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
  if (connection.driver === 'sqlite') return connection.filePath ?? 'no file';
  return `${connection.host ?? '—'}:${connection.port ?? '—'}/${connection.database ?? '—'}`;
}

/** Reads tables, columns and primary keys from any SQLite file. */
export function readSqliteSchema(filePath: string): SqlTableInfo[] {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as unknown as { name: string; type: string }[];

    return tables.map((table) => {
      const quoted = `"${table.name.replaceAll('"', '""')}"`;
      const columns = db.prepare(`PRAGMA table_info(${quoted})`).all() as unknown as {
        name: string;
        type: string;
        pk: number;
      }[];
      let rows: number | null = null;
      try {
        const count = db.prepare(`SELECT COUNT(*) AS total FROM ${quoted}`).get() as
          | { total: number | bigint }
          | undefined;
        rows = Number(count?.total ?? 0);
      } catch {
        // a view may not be countable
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
    });
  } finally {
    db.close();
  }
}

/** Runs an UPDATE against any SQLite file. */
export function execSqliteUpdate(
  filePath: string,
  statement: string,
  values: unknown[],
): number {
  const db = new DatabaseSync(filePath);
  try {
    const result = db.prepare(statement).run(...(values as never[]));
    return Number(result.changes ?? 0);
  } finally {
    db.close();
  }
}

function sqliteSchema(filePath: string, connection: DbConnection): SqlSchema {
  return {
    kind: 'sqlite',
    label: connection.name,
    path: describe(connection),
    readOnly: false,
    tables: readSqliteSchema(resolveSqlitePath(filePath)),
  };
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

    const pkResult = await client.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
    }>(
      `SELECT tc.table_schema, tc.table_name, kcu.column_name, kcu.ordinal_position
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
       WHERE tc.constraint_type = 'PRIMARY KEY'
       ORDER BY tc.table_schema, tc.table_name, kcu.ordinal_position`,
    );
    const primaryKeys = new Map<string, string[]>();
    for (const row of pkResult.rows) {
      const name =
        row.table_schema === 'public' ? row.table_name : `${row.table_schema}.${row.table_name}`;
      const list = primaryKeys.get(name) ?? [];
      list.push(row.column_name);
      primaryKeys.set(name, list);
    }

    const tables = new Map<string, SqlTableInfo>();
    for (const row of result.rows) {
      const name =
        row.table_schema === 'public' ? row.table_name : `${row.table_schema}.${row.table_name}`;
      const table = tables.get(name) ?? {
        name,
        type: 'table',
        rows: null,
        columns: [],
        primaryKey: primaryKeys.get(name) ?? [],
      };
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

    const [pkRows] = (await client.query(
      `SELECT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
        AND tc.table_name = kcu.table_name
       WHERE tc.constraint_type = 'PRIMARY KEY' AND kcu.table_schema = DATABASE()
       ORDER BY kcu.ordinal_position`,
    )) as unknown as [{ table_name: string; column_name: string }[], unknown];
    const primaryKeys = new Map<string, string[]>();
    for (const row of pkRows) {
      const list = primaryKeys.get(row.table_name) ?? [];
      list.push(row.column_name);
      primaryKeys.set(row.table_name, list);
    }

    const tables = new Map<string, SqlTableInfo>();
    for (const row of rows) {
      const table = tables.get(row.table_name) ?? {
        name: row.table_name,
        type: 'table',
        rows: null,
        columns: [],
        primaryKey: primaryKeys.get(row.table_name) ?? [],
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
      if (!connection.filePath) throw new ConfigError('SQLite connection has no file.');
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
  allowWrite = true,
): Promise<SqlQueryResult> {
  const connection = getConnectionForQuery(id);
  const canWrite = allowWrite && connection.driver === 'sqlite';
  const sql = normalizeConnectionSql(rawSql, canWrite);
  const limit = limitOf(rawLimit);
  const started = performance.now();

  try {
    if (connection.driver === 'sqlite') {
      if (!connection.filePath) throw new ConfigError('SQLite connection has no file.');
      const db = new DatabaseSync(resolveSqlitePath(connection.filePath), { readOnly: !canWrite });
      try {
        if (!canWrite) db.exec('PRAGMA query_only = ON;');
        const statement = db.prepare(sql);
        const columns = statement.columns().map((column) => column.name);
        if (canWrite && columns.length === 0) {
          const result = statement.run();
          return {
            columns: ['changes'],
            rows: [{ changes: Number(result.changes ?? 0) }],
            truncated: false,
            elapsedMs: Math.round(performance.now() - started),
          };
        }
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

function quoteIdentifier(name: string, kind: SqlSchema['kind']): string {
  if (kind === 'mysql') return `\`${name.replaceAll('`', '``')}\``;
  return `"${name.replaceAll('"', '""')}"`;
}

function tableTarget(table: string, kind: SqlSchema['kind']): string {
  if (kind === 'postgres' && table.includes('.')) {
    const [schemaName, ...rest] = table.split('.');
    return `${quoteIdentifier(schemaName ?? 'public', kind)}.${quoteIdentifier(rest.join('.'), kind)}`;
  }
  return quoteIdentifier(table, kind);
}

function parameterValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value;
  return value;
}

export type RowUpdateTarget = {
  name: string;
  type: string;
  columns: { name: string; type: string }[];
  primaryKey: string[];
};

/** Validates a row update against the live schema and builds the statement. */

/** Validates a row update against the live schema and builds the statement. */
export function buildRowUpdate(
  kind: SqlSchema['kind'],
  table: RowUpdateTarget,
  key: Record<string, unknown>,
  changes: Record<string, unknown>,
): { statement: string; values: unknown[] } {
  const columns = new Set(table.columns.map((column) => column.name));
  const entries = Object.entries(changes);

  if (entries.length === 0) throw new ConfigError('There is nothing to update.');
  for (const [column] of entries) {
    if (!columns.has(column)) throw new ConfigError(`Unknown column "${column}".`);
    if (table.primaryKey.includes(column)) {
      throw new ConfigError('Primary key columns cannot be edited.');
    }
  }
  if (table.primaryKey.length === 0) {
    throw new ConfigError(`Table "${table.name}" has no primary key, so rows cannot be edited.`);
  }
  for (const column of table.primaryKey) {
    if (!(column in key)) throw new ConfigError(`Missing primary key column "${column}".`);
  }
  for (const column of Object.keys(key)) {
    if (!columns.has(column)) throw new ConfigError(`Unknown column "${column}".`);
  }

  const values: unknown[] = [];
  const marker = (value: unknown) => {
    values.push(parameterValue(value));
    return kind === 'postgres' ? `$${values.length}` : '?';
  };

  const setSql = entries
    .map(([column, value]) => `${quoteIdentifier(column, kind)} = ${marker(value)}`)
    .join(', ');
  const whereSql = table.primaryKey
    .map((column) => `${quoteIdentifier(column, kind)} = ${marker(key[column])}`)
    .join(' AND ');

  return {
    statement: `UPDATE ${tableTarget(table.name, kind)} SET ${setSql} WHERE ${whereSql}`,
    values,
  };
}

export function buildRowDelete(
  kind: SqlSchema['kind'],
  table: RowUpdateTarget,
  key: Record<string, unknown>,
): { statement: string; values: unknown[] } {
  if (table.type !== 'table') throw new ConfigError('Views cannot be edited.');
  if (table.primaryKey.length === 0) {
    throw new ConfigError(`Table "${table.name}" has no primary key, so rows cannot be deleted.`);
  }
  const columns = new Set(table.columns.map((column) => column.name));
  for (const column of Object.keys(key)) {
    if (!columns.has(column)) throw new ConfigError(`Unknown column "${column}".`);
  }
  for (const column of table.primaryKey) {
    if (!(column in key)) throw new ConfigError(`Missing primary key column "${column}".`);
  }

  const values: unknown[] = [];
  const marker = (value: unknown) => {
    values.push(parameterValue(value));
    return kind === 'postgres' ? `$${values.length}` : '?';
  };
  const whereSql = table.primaryKey
    .map((column) => `${quoteIdentifier(column, kind)} = ${marker(key[column])}`)
    .join(' AND ');

  return {
    statement: `DELETE FROM ${tableTarget(table.name, kind)} WHERE ${whereSql}`,
    values,
  };
}

export async function updateConnectionRow(
  id: number,
  raw: { table?: unknown; key?: unknown; changes?: unknown },
): Promise<{ updated: number }> {
  const connection = getConnectionForQuery(id);
  const tableName = String(raw.table ?? '').trim();
  if (!tableName) throw new ConfigError('Table is required.');
  const key = (raw.key ?? {}) as Record<string, unknown>;
  const changes = (raw.changes ?? {}) as Record<string, unknown>;

  const schema = await getConnectionSchema(id);
  const table = schema.tables.find((item) => item.name === tableName);
  if (!table) throw new ConfigError(`Unknown table "${tableName}".`);
  if (table.type !== 'table') throw new ConfigError('Views cannot be edited.');

  const { statement, values } = buildRowUpdate(schema.kind, table, key, changes);

  try {
    return { updated: await execConnectionStatement(connection, schema.kind, statement, values) };
  } catch (err) {
    throw errorMessage(err);
  }
}

async function execConnectionStatement(
  connection: DbConnection & { password: string | null },
  kind: SqlSchema['kind'],
  statement: string,
  values: unknown[],
): Promise<number> {
  if (kind === 'sqlite') {
    if (!connection.filePath) throw new ConfigError('SQLite connection has no file.');
    return execSqliteUpdate(resolveSqlitePath(connection.filePath), statement, values);
  }

  if (kind === 'postgres') {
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
      const result = await client.query(statement, values);
      return result.rowCount ?? 0;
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
  });
  try {
    const [result] = (await client.query(statement, values)) as unknown as [
      { affectedRows?: number },
      unknown,
    ];
    return result.affectedRows ?? 0;
  } finally {
    await client.end().catch(() => {});
  }
}

export async function deleteConnectionRow(
  id: number,
  raw: { table?: unknown; key?: unknown },
): Promise<{ deleted: number }> {
  const connection = getConnectionForQuery(id);
  const tableName = String(raw.table ?? '').trim();
  if (!tableName) throw new ConfigError('Table is required.');
  const key = (raw.key ?? {}) as Record<string, unknown>;

  const schema = await getConnectionSchema(id);
  const table = schema.tables.find((item) => item.name === tableName);
  if (!table) throw new ConfigError(`Unknown table "${tableName}".`);

  const { statement, values } = buildRowDelete(schema.kind, table, key);
  try {
    return { deleted: await execConnectionStatement(connection, schema.kind, statement, values) };
  } catch (err) {
    throw errorMessage(err);
  }
}
