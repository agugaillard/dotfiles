import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

export const databasePath = process.env.XJ_DB_PATH
  ? path.resolve(projectRoot, expandHome(process.env.XJ_DB_PATH))
  : path.join(projectRoot, 'data', 'xj.sqlite');

fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });

const db = new DatabaseSync(databasePath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS db_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    driver TEXT NOT NULL CHECK (driver IN ('postgres', 'mysql', 'sqlite')),
    host TEXT,
    port INTEGER,
    dbname TEXT,
    username TEXT,
    password TEXT,
    ssl INTEGER NOT NULL DEFAULT 0,
    file_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS scratchpad_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS scratchpad_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'markdown',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS http_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS sql_query_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS sql_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    query TEXT NOT NULL DEFAULT '',
    connection_key TEXT NOT NULL DEFAULT 'config',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS http_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT 'GET',
    url TEXT NOT NULL DEFAULT '',
    headers TEXT NOT NULL DEFAULT '[]',
    body TEXT NOT NULL DEFAULT '',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

db.prepare(
  "INSERT INTO app_settings (key, value) VALUES ('schema_version', '1') ON CONFLICT(key) DO NOTHING",
).run();

// Migración desde el scratchpad único anterior.
const legacyScratchpad = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scratchpad'")
  .get();
const countNotes = () => {
  const row = db.prepare('SELECT COUNT(*) AS total FROM scratchpad_notes').get() as
    | { total: number | bigint }
    | undefined;
  return Number(row?.total ?? 0);
};

if (legacyScratchpad) {
  if (countNotes() === 0) {
    const old = db.prepare('SELECT content FROM scratchpad WHERE id = 1').get() as
      | { content: string }
      | undefined;
    db.prepare('INSERT INTO scratchpad_notes (title, content) VALUES (?, ?)').run(
      'Nota',
      old?.content ?? '',
    );
  }
  db.exec('DROP TABLE scratchpad');
}

if (countNotes() === 0) {
  db.prepare('INSERT INTO scratchpad_notes (title, content) VALUES (?, ?)').run('', '');
}

// Migración para bases existentes: columna folder_id en scratchpad_notes.
const noteColumns = db.prepare('PRAGMA table_info(scratchpad_notes)').all() as unknown as {
  name: string;
}[];
if (!noteColumns.some((column) => column.name === 'folder_id')) {
  db.exec('ALTER TABLE scratchpad_notes ADD COLUMN folder_id INTEGER');
}
if (!noteColumns.some((column) => column.name === 'language')) {
  db.exec("ALTER TABLE scratchpad_notes ADD COLUMN language TEXT NOT NULL DEFAULT 'markdown'");
}

// Migración para bases existentes: columna folder_id en http_requests.
const httpColumns = db.prepare('PRAGMA table_info(http_requests)').all() as unknown as {
  name: string;
}[];
if (!httpColumns.some((column) => column.name === 'folder_id')) {
  db.exec('ALTER TABLE http_requests ADD COLUMN folder_id INTEGER');
}

// El archivo contiene contraseñas de conexiones: solo el dueño debe leerlo.
for (const suffix of ['', '-wal', '-shm']) {
  try {
    fs.chmodSync(`${databasePath}${suffix}`, 0o600);
  } catch {
    // el archivo auxiliar puede no existir todavía
  }
}

process.on('exit', () => {
  try {
    db.close();
  } catch {
    // ya cerrada
  }
});

export class ConfigError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ConfigError';
    this.status = status;
  }
}

export type DbDriver = 'postgres' | 'mysql' | 'sqlite';

export type DbConnection = {
  id: number;
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  ssl: boolean;
  filePath: string | null;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};

type ConnectionRow = {
  id: number;
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  dbname: string | null;
  username: string | null;
  password: string | null;
  ssl: number;
  file_path: string | null;
  created_at: string;
  updated_at: string;
};

type NormalizedConnection = {
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  password: string | null;
  ssl: boolean;
  filePath: string | null;
};

function asText(value: unknown, max = 300): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

function asPassword(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.length > 0 ? value.slice(0, 500) : null;
}

function asBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function normalizeConnection(raw: Record<string, unknown>): NormalizedConnection {
  const name = asText(raw.name, 80);
  if (!name) throw new ConfigError('El nombre de la conexión es obligatorio.');

  const driver = raw.driver;
  if (driver !== 'postgres' && driver !== 'mysql' && driver !== 'sqlite') {
    throw new ConfigError('El motor debe ser postgres, mysql o sqlite.');
  }

  if (driver === 'sqlite') {
    const filePath = asText(raw.filePath, 500);
    if (!filePath) throw new ConfigError('La ruta del archivo SQLite es obligatoria.');
    return {
      name,
      driver,
      host: null,
      port: null,
      database: null,
      username: null,
      password: null,
      ssl: false,
      filePath,
    };
  }

  const host = asText(raw.host, 255);
  if (!host) throw new ConfigError('El host es obligatorio.');

  const database = asText(raw.database, 255);
  if (!database) throw new ConfigError('El nombre de la base es obligatorio.');

  const defaultPort = driver === 'postgres' ? 5432 : 3306;
  const portValue = raw.port === undefined || raw.port === null || raw.port === '' ? defaultPort : Number(raw.port);
  if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
    throw new ConfigError('El puerto debe ser un número entre 1 y 65535.');
  }

  return {
    name,
    driver,
    host,
    port: portValue,
    database,
    username: asText(raw.username, 255),
    password: asPassword(raw.password),
    ssl: asBool(raw.ssl),
    filePath: null,
  };
}

function toPublic(row: ConnectionRow): DbConnection {
  return {
    id: row.id,
    name: row.name,
    driver: row.driver,
    host: row.host,
    port: row.port,
    database: row.dbname,
    username: row.username,
    ssl: row.ssl === 1,
    filePath: row.file_path,
    hasPassword: Boolean(row.password),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const selectColumns = `
  id, name, driver, host, port, dbname, username, password, ssl, file_path,
  created_at, updated_at
`;

function getRow(id: number): ConnectionRow | undefined {
  return db.prepare(`SELECT ${selectColumns} FROM db_connections WHERE id = ?`).get(id) as
    | ConnectionRow
    | undefined;
}

export function listConnections(): DbConnection[] {
  const rows = db
    .prepare(`SELECT ${selectColumns} FROM db_connections ORDER BY name COLLATE NOCASE`)
    .all() as unknown as ConnectionRow[];
  return rows.map(toPublic);
}

export function createConnection(raw: Record<string, unknown>): DbConnection {
  const input = normalizeConnection(raw);

  try {
    const result = db
      .prepare(
        `INSERT INTO db_connections
         (name, driver, host, port, dbname, username, password, ssl, file_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name,
        input.driver,
        input.host,
        input.port,
        input.database,
        input.username,
        input.password,
        input.ssl ? 1 : 0,
        input.filePath,
      );

    const row = getRow(Number(result.lastInsertRowid));
    if (!row) throw new ConfigError('No pude leer la conexión recién creada.', 500);
    return toPublic(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('Ya existe una conexión con ese nombre.', 409);
    }
    throw err;
  }
}

export function updateConnection(id: number, raw: Record<string, unknown>): DbConnection {
  const existing = getRow(id);
  if (!existing) throw new ConfigError('La conexión no existe.', 404);

  const input = normalizeConnection(raw);
  const password = input.driver === 'sqlite' ? null : (input.password ?? existing.password);

  try {
    db.prepare(
      `UPDATE db_connections SET
         name = ?, driver = ?, host = ?, port = ?, dbname = ?, username = ?,
         password = ?, ssl = ?, file_path = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      input.name,
      input.driver,
      input.host,
      input.port,
      input.database,
      input.username,
      password,
      input.ssl ? 1 : 0,
      input.filePath,
      id,
    );

    const row = getRow(id);
    if (!row) throw new ConfigError('No pude leer la conexión actualizada.', 500);
    return toPublic(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('Ya existe una conexión con ese nombre.', 409);
    }
    throw err;
  }
}

export function deleteConnection(id: number): void {
  const result = db.prepare('DELETE FROM db_connections WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('La conexión no existe.', 404);
}

export function getConnectionForQuery(id: number): DbConnection & { password: string | null } {
  const row = getRow(id);
  if (!row) throw new ConfigError('La conexión no existe.', 404);
  return { ...toPublic(row), password: row.password };
}

export function getStorageInfo(): { databasePath: string; connections: number } {
  const row = db.prepare('SELECT COUNT(*) AS total FROM db_connections').get() as
    | { total: number | bigint }
    | undefined;
  return { databasePath, connections: Number(row?.total ?? 0) };
}

export type ScratchpadFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNote = {
  id: number;
  title: string;
  preview: string;
  language: string;
  folderId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNoteDetail = ScratchpadNote & {
  content: string;
};

type ScratchpadFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type ScratchpadRow = {
  id: number;
  title: string;
  preview: string;
  language: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

type ScratchpadDetailRow = ScratchpadRow & { content: string };

function toScratchpadFolder(row: ScratchpadFolderRow): ScratchpadFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getScratchpadFolderRow(id: number): ScratchpadFolderRow | undefined {
  return db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM scratchpad_folders WHERE id = ?',
    )
    .get(id) as ScratchpadFolderRow | undefined;
}

export function listScratchpadFolders(): ScratchpadFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM scratchpad_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as ScratchpadFolderRow[];
  return rows.map(toScratchpadFolder);
}

function scratchpadFolderParent(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Carpeta inválida.');
  if (!getScratchpadFolderRow(id)) throw new ConfigError('La carpeta no existe.', 404);
  return id;
}

function scratchpadFolderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('El nombre de la carpeta es obligatorio.');
  return name.slice(0, 100);
}

function scratchpadDescendantIds(id: number): Set<number> {
  const folders = listScratchpadFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createScratchpadFolder(raw: Record<string, unknown>): ScratchpadFolder {
  const name = scratchpadFolderName(raw.name);
  const parentId = scratchpadFolderParent(raw.parentId);
  const result = db
    .prepare('INSERT INTO scratchpad_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getScratchpadFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('No pude leer la carpeta creada.', 500);
  return toScratchpadFolder(row);
}

export function updateScratchpadFolder(
  id: number,
  raw: Record<string, unknown>,
): ScratchpadFolder {
  const existing = getScratchpadFolderRow(id);
  if (!existing) throw new ConfigError('La carpeta no existe.', 404);
  const name = raw.name === undefined ? existing.name : scratchpadFolderName(raw.name);
  const parentId =
    raw.parentId === undefined ? existing.parent_id : scratchpadFolderParent(raw.parentId);
  if (parentId !== null && (parentId === id || scratchpadDescendantIds(id).has(parentId))) {
    throw new ConfigError('No podés mover una carpeta dentro de sí misma.');
  }
  db.prepare(
    `UPDATE scratchpad_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getScratchpadFolderRow(id);
  if (!row) throw new ConfigError('No pude leer la carpeta actualizada.', 500);
  return toScratchpadFolder(row);
}

export function deleteScratchpadFolder(id: number): void {
  if (!getScratchpadFolderRow(id)) throw new ConfigError('La carpeta no existe.', 404);
  const ids = [...scratchpadDescendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM scratchpad_notes WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM scratchpad_folders WHERE id IN (${placeholders})`).run(...ids);
}

function toNote(row: ScratchpadRow): ScratchpadNote {
  return {
    id: row.id,
    title: row.title,
    preview: row.preview.replace(/\s+/g, ' ').trim(),
    language: row.language,
    folderId: row.folder_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toNoteDetail(row: ScratchpadDetailRow): ScratchpadNoteDetail {
  return { ...toNote(row), content: row.content };
}

const noteListSelect = `
  id, title, substr(content, 1, 240) AS preview, language, folder_id, created_at, updated_at
`;

export function listScratchpadNotes(): ScratchpadNote[] {
  const rows = db
    .prepare(
      `SELECT ${noteListSelect} FROM scratchpad_notes ORDER BY updated_at DESC, id DESC`,
    )
    .all() as unknown as ScratchpadRow[];
  return rows.map(toNote);
}

export function getScratchpadNote(id: number): ScratchpadNoteDetail {
  const row = db
    .prepare(
      `SELECT id, title, content, substr(content, 1, 240) AS preview,
              language, folder_id, created_at, updated_at
       FROM scratchpad_notes WHERE id = ?`,
    )
    .get(id) as ScratchpadDetailRow | undefined;
  if (!row) throw new ConfigError('La nota no existe.', 404);
  return toNoteDetail(row);
}

const NOTE_LANGUAGES = [
  'markdown',
  'text',
  'javascript',
  'typescript',
  'python',
  'sql',
  'json',
  'html',
  'css',
  'yaml',
  'bash',
];

function validateNoteInput(
  title: unknown,
  content: unknown,
  rawFolderId: unknown,
  rawLanguage: unknown,
): { title: string; content: string; folderId: number | null; language: string } {
  if (typeof title !== 'string') throw new ConfigError('El título debe ser texto.');
  if (typeof content !== 'string') throw new ConfigError('El contenido debe ser texto.');
  if (title.length > 200) throw new ConfigError('El título no puede superar 200 caracteres.');
  if (content.length > 1_000_000) throw new ConfigError('La nota no puede superar 1 MB.');
  const language = typeof rawLanguage === 'string' && NOTE_LANGUAGES.includes(rawLanguage)
    ? rawLanguage
    : 'markdown';
  return {
    title,
    content,
    folderId: scratchpadFolderParent(rawFolderId),
    language,
  };
}

export function createScratchpadNote(
  rawTitle: unknown = '',
  rawContent: unknown = '',
  rawFolderId: unknown = null,
  rawLanguage: unknown = 'markdown',
): ScratchpadNoteDetail {
  const { title, content, folderId, language } = validateNoteInput(
    rawTitle,
    rawContent,
    rawFolderId,
    rawLanguage,
  );
  const result = db
    .prepare(
      'INSERT INTO scratchpad_notes (title, content, folder_id, language) VALUES (?, ?, ?, ?)',
    )
    .run(title, content, folderId, language);
  return getScratchpadNote(Number(result.lastInsertRowid));
}

export function updateScratchpadNote(
  id: number,
  rawTitle: unknown,
  rawContent: unknown,
  rawFolderId: unknown = null,
  rawLanguage: unknown = 'markdown',
): ScratchpadNoteDetail {
  getScratchpadNote(id);
  const { title, content, folderId, language } = validateNoteInput(
    rawTitle,
    rawContent,
    rawFolderId,
    rawLanguage,
  );
  db.prepare(
    `UPDATE scratchpad_notes SET
       title = ?, content = ?, folder_id = ?, language = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(title, content, folderId, language, id);
  return getScratchpadNote(id);
}

export function deleteScratchpadNote(id: number): void {
  const result = db.prepare('DELETE FROM scratchpad_notes WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('La nota no existe.', 404);
}

export type HttpHeader = { key: string; value: string };

export type HttpFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedHttpRequestSummary = {
  id: number;
  name: string;
  method: string;
  url: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedHttpRequest = SavedHttpRequestSummary & {
  headers: HttpHeader[];
  body: string;
  createdAt: string;
};

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

type HttpFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type HttpRequestRow = {
  id: number;
  name: string;
  method: string;
  url: string;
  headers: string;
  body: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

function toFolder(row: HttpFolderRow): HttpFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listHttpFolders(): HttpFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM http_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as HttpFolderRow[];
  return rows.map(toFolder);
}

function getFolderRow(id: number): HttpFolderRow | undefined {
  return db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM http_folders WHERE id = ?')
    .get(id) as HttpFolderRow | undefined;
}

function folderExists(id: number): boolean {
  return Boolean(db.prepare('SELECT 1 FROM http_folders WHERE id = ?').get(id));
}

function parentValue(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Carpeta inválida.');
  if (!folderExists(id)) throw new ConfigError('La carpeta no existe.', 404);
  return id;
}

function folderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('El nombre de la carpeta es obligatorio.');
  return name.slice(0, 100);
}

function descendantIds(id: number): Set<number> {
  const folders = listHttpFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createHttpFolder(raw: Record<string, unknown>): HttpFolder {
  const name = folderName(raw.name);
  const parentId = parentValue(raw.parentId);
  const result = db
    .prepare('INSERT INTO http_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('No pude leer la carpeta creada.', 500);
  return toFolder(row);
}

export function updateHttpFolder(id: number, raw: Record<string, unknown>): HttpFolder {
  const existing = getFolderRow(id);
  if (!existing) throw new ConfigError('La carpeta no existe.', 404);

  const name = raw.name === undefined ? existing.name : folderName(raw.name);
  const parentId = raw.parentId === undefined ? existing.parent_id : parentValue(raw.parentId);

  if (parentId !== null) {
    if (parentId === id || descendantIds(id).has(parentId)) {
      throw new ConfigError('No podés mover una carpeta dentro de sí misma.');
    }
  }

  db.prepare(
    `UPDATE http_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getFolderRow(id);
  if (!row) throw new ConfigError('No pude leer la carpeta actualizada.', 500);
  return toFolder(row);
}

export function deleteHttpFolder(id: number): void {
  if (!getFolderRow(id)) throw new ConfigError('La carpeta no existe.', 404);
  const ids = [...descendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM http_requests WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM http_folders WHERE id IN (${placeholders})`).run(...ids);
}

export function duplicateHttpFolder(id: number): HttpFolder {
  const source = getFolderRow(id);
  if (!source) throw new ConfigError('La carpeta no existe.', 404);

  const allFolders = db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM http_folders')
    .all() as unknown as HttpFolderRow[];
  const allRequests = db
    .prepare('SELECT id, name, method, url, headers, body, folder_id, created_at, updated_at FROM http_requests')
    .all() as unknown as HttpRequestRow[];

  const insertFolder = db.prepare('INSERT INTO http_folders (name, parent_id) VALUES (?, ?)');
  const insertRequest = db.prepare(
    'INSERT INTO http_requests (name, method, url, headers, body, folder_id) VALUES (?, ?, ?, ?, ?, ?)',
  );

  const clone = (folderId: number, parentId: number | null, root: boolean): number => {
    const folder = allFolders.find((item) => item.id === folderId);
    if (!folder) throw new ConfigError('La carpeta no existe.', 404);
    const name = root ? `${folder.name} (copia)`.slice(0, 100) : folder.name;
    const result = insertFolder.run(name, parentId);
    const newId = Number(result.lastInsertRowid);

    for (const request of allRequests.filter((item) => item.folder_id === folderId)) {
      insertRequest.run(
        request.name,
        request.method,
        request.url,
        request.headers,
        request.body,
        newId,
      );
    }

    for (const child of allFolders.filter((item) => item.parent_id === folderId)) {
      clone(child.id, newId, false);
    }
    return newId;
  };

  let newId: number;
  try {
    db.exec('BEGIN');
    newId = clone(id, source.parent_id, true);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // la transacción ya se cerró
    }
    throw err;
  }

  const created = getFolderRow(newId);
  if (!created) throw new ConfigError('No pude leer la carpeta duplicada.', 500);
  return toFolder(created);
}

function parseStoredHeaders(raw: string): HttpHeader[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { key: string; value: string } =>
        Boolean(item) && typeof item === 'object' && 'key' in item && 'value' in item,
      )
      .map((item) => ({ key: String(item.key), value: String(item.value) }));
  } catch {
    return [];
  }
}

function normalizeHttpRequest(raw: Record<string, unknown>): {
  name: string;
  method: string;
  url: string;
  headers: HttpHeader[];
  body: string;
  folderId: number | null;
} {
  const method = String(raw.method ?? 'GET').toUpperCase();
  if (!HTTP_METHODS.includes(method)) throw new ConfigError('Método HTTP inválido.');

  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!url) throw new ConfigError('La URL es obligatoria.');
  if (url.length > 2048) throw new ConfigError('La URL es demasiado larga.');
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('protocolo');
    }
  } catch {
    throw new ConfigError('La URL debe ser http o https.');
  }

  const headers: HttpHeader[] = [];
  if (Array.isArray(raw.headers)) {
    for (const item of raw.headers) {
      if (!item || typeof item !== 'object') continue;
      const key = String((item as { key?: unknown }).key ?? '').trim();
      const value = String((item as { value?: unknown }).value ?? '');
      if (!key) continue;
      headers.push({ key: key.slice(0, 200), value: value.slice(0, 4000) });
      if (headers.length >= 100) break;
    }
  }

  const body = typeof raw.body === 'string' ? raw.body : '';
  if (body.length > 1_000_000) throw new ConfigError('El body no puede superar 1 MB.');

  const name = String(raw.name ?? '').trim().slice(0, 200) || `${method} ${url}`.slice(0, 200);
  const folderId = parentValue(raw.folderId);

  return { name, method, url, headers, body, folderId };
}

function toHttpSummary(row: HttpRequestRow): SavedHttpRequestSummary {
  return {
    id: row.id,
    name: row.name,
    method: row.method,
    url: row.url,
    folderId: row.folder_id,
    updatedAt: row.updated_at,
  };
}

function toHttpDetail(row: HttpRequestRow): SavedHttpRequest {
  return {
    ...toHttpSummary(row),
    headers: parseStoredHeaders(row.headers),
    body: row.body,
    createdAt: row.created_at,
  };
}

const httpSelect = `
  id, name, method, url, headers, body, folder_id, created_at, updated_at
`;

export function listHttpRequests(): SavedHttpRequestSummary[] {
  const rows = db
    .prepare(
      `SELECT ${httpSelect} FROM http_requests ORDER BY updated_at DESC, id DESC`,
    )
    .all() as unknown as HttpRequestRow[];
  return rows.map(toHttpSummary);
}

export function getHttpRequest(id: number): SavedHttpRequest {
  const row = db
    .prepare(`SELECT ${httpSelect} FROM http_requests WHERE id = ?`)
    .get(id) as HttpRequestRow | undefined;
  if (!row) throw new ConfigError('El request no existe.', 404);
  return toHttpDetail(row);
}

export function createHttpRequest(raw: Record<string, unknown>): SavedHttpRequest {
  const input = normalizeHttpRequest(raw);
  const result = db
    .prepare(
      `INSERT INTO http_requests (name, method, url, headers, body, folder_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name,
      input.method,
      input.url,
      JSON.stringify(input.headers),
      input.body,
      input.folderId,
    );
  return getHttpRequest(Number(result.lastInsertRowid));
}

export function updateHttpRequest(id: number, raw: Record<string, unknown>): SavedHttpRequest {
  getHttpRequest(id);
  const input = normalizeHttpRequest(raw);
  db.prepare(
    `UPDATE http_requests SET
       name = ?, method = ?, url = ?, headers = ?, body = ?, folder_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(
    input.name,
    input.method,
    input.url,
    JSON.stringify(input.headers),
    input.body,
    input.folderId,
    id,
  );
  return getHttpRequest(id);
}

export function deleteHttpRequest(id: number): void {
  const result = db.prepare('DELETE FROM http_requests WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('El request no existe.', 404);
}

export function duplicateHttpRequest(id: number): SavedHttpRequest {
  const source = getHttpRequest(id);
  return createHttpRequest({
    name: `${source.name} (copia)`.slice(0, 200),
    method: source.method,
    url: source.url,
    headers: source.headers,
    body: source.body,
    folderId: source.folderId,
  });
}


export type SqlQueryFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedSqlQuerySummary = {
  id: number;
  name: string;
  connectionKey: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedSqlQuery = SavedSqlQuerySummary & {
  query: string;
  createdAt: string;
};

type SqlQueryFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type SqlQueryRow = {
  id: number;
  name: string;
  query: string;
  connection_key: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

function toSqlFolder(row: SqlQueryFolderRow): SqlQueryFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getSqlFolderRow(id: number): SqlQueryFolderRow | undefined {
  return db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders WHERE id = ?',
    )
    .get(id) as SqlQueryFolderRow | undefined;
}

export function listSqlQueryFolders(): SqlQueryFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as SqlQueryFolderRow[];
  return rows.map(toSqlFolder);
}

function sqlFolderParent(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Carpeta inválida.');
  if (!getSqlFolderRow(id)) throw new ConfigError('La carpeta no existe.', 404);
  return id;
}

function sqlFolderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('El nombre de la carpeta es obligatorio.');
  return name.slice(0, 100);
}

function sqlDescendantIds(id: number): Set<number> {
  const folders = listSqlQueryFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createSqlQueryFolder(raw: Record<string, unknown>): SqlQueryFolder {
  const name = sqlFolderName(raw.name);
  const parentId = sqlFolderParent(raw.parentId);
  const result = db
    .prepare('INSERT INTO sql_query_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getSqlFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('No pude leer la carpeta creada.', 500);
  return toSqlFolder(row);
}

export function updateSqlQueryFolder(id: number, raw: Record<string, unknown>): SqlQueryFolder {
  const existing = getSqlFolderRow(id);
  if (!existing) throw new ConfigError('La carpeta no existe.', 404);
  const name = raw.name === undefined ? existing.name : sqlFolderName(raw.name);
  const parentId = raw.parentId === undefined ? existing.parent_id : sqlFolderParent(raw.parentId);
  if (parentId !== null && (parentId === id || sqlDescendantIds(id).has(parentId))) {
    throw new ConfigError('No podés mover una carpeta dentro de sí misma.');
  }
  db.prepare(
    `UPDATE sql_query_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getSqlFolderRow(id);
  if (!row) throw new ConfigError('No pude leer la carpeta actualizada.', 500);
  return toSqlFolder(row);
}

export function deleteSqlQueryFolder(id: number): void {
  if (!getSqlFolderRow(id)) throw new ConfigError('La carpeta no existe.', 404);
  const ids = [...sqlDescendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM sql_queries WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM sql_query_folders WHERE id IN (${placeholders})`).run(...ids);
}

export function duplicateSqlQueryFolder(id: number): SqlQueryFolder {
  const source = getSqlFolderRow(id);
  if (!source) throw new ConfigError('La carpeta no existe.', 404);
  const allFolders = db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders')
    .all() as unknown as SqlQueryFolderRow[];
  const allQueries = db
    .prepare('SELECT id, name, query, connection_key, folder_id, created_at, updated_at FROM sql_queries')
    .all() as unknown as SqlQueryRow[];
  const insertFolder = db.prepare('INSERT INTO sql_query_folders (name, parent_id) VALUES (?, ?)');
  const insertQuery = db.prepare(
    'INSERT INTO sql_queries (name, query, connection_key, folder_id) VALUES (?, ?, ?, ?)',
  );

  const clone = (folderId: number, parentId: number | null, root: boolean): number => {
    const folder = allFolders.find((item) => item.id === folderId);
    if (!folder) throw new ConfigError('La carpeta no existe.', 404);
    const name = root ? `${folder.name} (copia)`.slice(0, 100) : folder.name;
    const result = insertFolder.run(name, parentId);
    const newId = Number(result.lastInsertRowid);
    for (const query of allQueries.filter((item) => item.folder_id === folderId)) {
      insertQuery.run(query.name, query.query, query.connection_key, newId);
    }
    for (const child of allFolders.filter((item) => item.parent_id === folderId)) {
      clone(child.id, newId, false);
    }
    return newId;
  };

  let newId: number;
  try {
    db.exec('BEGIN');
    newId = clone(id, source.parent_id, true);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ya cerrada
    }
    throw err;
  }
  const created = getSqlFolderRow(newId);
  if (!created) throw new ConfigError('No pude leer la carpeta duplicada.', 500);
  return toSqlFolder(created);
}

function normalizeSqlQuery(raw: Record<string, unknown>): {
  name: string;
  query: string;
  connectionKey: string;
  folderId: number | null;
} {
  const query = typeof raw.query === 'string' ? raw.query : '';
  if (!query.trim()) throw new ConfigError('La query es obligatoria.');
  if (query.length > 1_000_000) throw new ConfigError('La query no puede superar 1 MB.');
  const name = String(raw.name ?? '').trim().slice(0, 200) || query.trim().slice(0, 80);
  const connectionKey = String(raw.connectionKey ?? 'config').slice(0, 50) || 'config';
  const folderId = sqlFolderParent(raw.folderId);
  return { name, query, connectionKey, folderId };
}

function toSqlSummary(row: SqlQueryRow): SavedSqlQuerySummary {
  return {
    id: row.id,
    name: row.name,
    connectionKey: row.connection_key,
    folderId: row.folder_id,
    updatedAt: row.updated_at,
  };
}

function toSqlDetail(row: SqlQueryRow): SavedSqlQuery {
  return { ...toSqlSummary(row), query: row.query, createdAt: row.created_at };
}

const sqlQuerySelect = `
  id, name, query, connection_key, folder_id, created_at, updated_at
`;

export function listSqlQueries(): SavedSqlQuerySummary[] {
  const rows = db
    .prepare(`SELECT ${sqlQuerySelect} FROM sql_queries ORDER BY updated_at DESC, id DESC`)
    .all() as unknown as SqlQueryRow[];
  return rows.map(toSqlSummary);
}

export function getSqlQuery(id: number): SavedSqlQuery {
  const row = db
    .prepare(`SELECT ${sqlQuerySelect} FROM sql_queries WHERE id = ?`)
    .get(id) as SqlQueryRow | undefined;
  if (!row) throw new ConfigError('La query no existe.', 404);
  return toSqlDetail(row);
}

export function createSqlQuery(raw: Record<string, unknown>): SavedSqlQuery {
  const input = normalizeSqlQuery(raw);
  const result = db
    .prepare(
      'INSERT INTO sql_queries (name, query, connection_key, folder_id) VALUES (?, ?, ?, ?)',
    )
    .run(input.name, input.query, input.connectionKey, input.folderId);
  return getSqlQuery(Number(result.lastInsertRowid));
}

export function updateSqlQuery(id: number, raw: Record<string, unknown>): SavedSqlQuery {
  getSqlQuery(id);
  const input = normalizeSqlQuery(raw);
  db.prepare(
    `UPDATE sql_queries SET name = ?, query = ?, connection_key = ?, folder_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(input.name, input.query, input.connectionKey, input.folderId, id);
  return getSqlQuery(id);
}

export function deleteSqlQuery(id: number): void {
  const result = db.prepare('DELETE FROM sql_queries WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('La query no existe.', 404);
}

export function duplicateSqlQuery(id: number): SavedSqlQuery {
  const source = getSqlQuery(id);
  return createSqlQuery({
    name: `${source.name} (copia)`.slice(0, 200),
    query: source.query,
    connectionKey: source.connectionKey,
    folderId: source.folderId,
  });
}
