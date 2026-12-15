import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { format as formatSql } from 'sql-formatter';
import CodeEditor, { type SqlCompletionSchema } from '../CodeEditor';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  type DbConnection,
  type SavedSqlQuerySummary,
  type SqliteQueryResult,
  type SqliteTable,
  type SqlQueryFolder,
  type SqlSchema,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';

const DEFAULT_SQL = 'SELECT name, type FROM sqlite_master ORDER BY name;';
const LIMITS = [100, 200, 500, 1000];
const DEFAULT_EDITOR_HEIGHT = 210;
const MIN_EDITOR_HEIGHT = 120;
const MAX_EDITOR_HEIGHT = 540;
const MAX_HISTORY_ITEMS = 30;
const IS_MAC =
  typeof navigator !== 'undefined' && /mac|iphone|ipad|ipod/i.test(navigator.platform);
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+';

type HistoryEntry = {
  id: string;
  sql: string;
  connectionKey: string;
  connectionLabel: string;
  ranAt: number;
  elapsedMs: number | null;
  rowCount: number | null;
  error: string | null;
};

type SortState = {
  column: string;
  direction: 'asc' | 'desc';
} | null;

type SavedSnapshot = {
  name: string;
  folderId: number | null;
  connectionKey: string;
  sql: string;
};

function quoteIdentifier(name: string, kind: SqlSchema['kind']): string {
  if (kind === 'postgres' && name.includes('.')) {
    return name
      .split('.')
      .map((part) => `"${part.replaceAll('"', '""')}"`)
      .join('.');
  }
  if (kind === 'mysql') return `\`${name.replaceAll('`', '``')}\``;
  return `"${name.replaceAll('"', '""')}"`;
}

function cellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function tryPrettyValue(value: unknown): { text: string; isJson: boolean } {
  if (value === null || value === undefined) return { text: 'NULL', isJson: false };
  if (typeof value === 'object') {
    try {
      return { text: JSON.stringify(value, null, 2), isJson: true };
    } catch {
      return { text: String(value), isJson: false };
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        return { text: JSON.stringify(JSON.parse(trimmed), null, 2), isJson: true };
      } catch {
        // not valid JSON
      }
    }
    return { text: value, isJson: false };
  }
  return { text: String(value), isJson: false };
}

function driverShortLabel(kind: SqlSchema['kind'] | DbConnection['driver']): string {
  if (kind === 'postgres') return 'PG';
  if (kind === 'mysql') return 'MySQL';
  return 'SQLite';
}

function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const escape = (raw: string) => {
    if (/[",\n\r]/.test(raw)) return `"${raw.replaceAll('"', '""')}"`;
    return raw;
  };
  const header = columns.map(escape).join(',');
  const lines = rows.map((row) =>
    columns
      .map((column) => {
        const value = row[column];
        if (value === null || value === undefined) return '';
        if (typeof value === 'object') return escape(JSON.stringify(value));
        return escape(String(value));
      })
      .join(','),
  );
  return [header, ...lines].join('\n');
}

function compareCellValues(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  const aStr = cellValue(a);
  const bStr = cellValue(b);
  const aNum = Number(aStr);
  const bNum = Number(bStr);
  if (aStr !== '' && bStr !== '' && Number.isFinite(aNum) && Number.isFinite(bNum)) {
    return aNum - bNum;
  }
  return aStr.localeCompare(bStr, undefined, { numeric: true, sensitivity: 'base' });
}

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(profileStorageKey('xj-sql-history'));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]).slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: HistoryEntry[]) {
  try {
    localStorage.setItem(
      profileStorageKey('xj-sql-history'),
      JSON.stringify(entries.slice(0, MAX_HISTORY_ITEMS)),
    );
  } catch {
    // localStorage unavailable
  }
}

function formatRelativeTime(timestamp: number, t: (en: string, es: string) => string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return t('just now', 'ahora');
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

export default function Sql() {
  const ui = useUI();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [configSchema, setConfigSchema] = useState<SqlSchema | null>(null);
  const [selection, setSelection] = useState('config');
  const [schema, setSchema] = useState<SqlSchema | null>(null);
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  const queryParam = searchParams.get('query');
  const connectionParam = searchParams.get('connection');

  const [panelTab, setPanelTab] = useState<'queries' | 'schema' | 'history'>('schema');
  const [treeFilter, setTreeFilter] = useState('');
  const [schemaFilter, setSchemaFilter] = useState('');
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  const [queries, setQueries] = useState<SavedSqlQuerySummary[]>([]);
  const [queryFolders, setQueryFolders] = useState<SqlQueryFolder[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [selectedQueryId, setSelectedQueryId] = useState<number | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<SavedSnapshot | null>(null);
  const [queryName, setQueryName] = useState('');
  const [queryFolderId, setQueryFolderId] = useState<number | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(profileStorageKey('xj-sql-panel-collapsed')) === '1';
    } catch {
      return false;
    }
  });
  const [editorHeight, setEditorHeight] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(profileStorageKey('xj-sql-editor-height')));
      if (Number.isFinite(saved) && saved >= MIN_EDITOR_HEIGHT && saved <= MAX_EDITOR_HEIGHT) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_EDITOR_HEIGHT;
  });
  const [resizing, setResizing] = useState(false);

  const [sql, setSql] = useState(DEFAULT_SQL);
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [resultFilter, setResultFilter] = useState('');
  const [sort, setSort] = useState<SortState>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);

  const [editingTable, setEditingTable] = useState<SqliteTable | null>(null);
  const [editingRow, setEditingRow] = useState<{
    index: number;
    draft: Record<string, string>;
  } | null>(null);
  const [savingRow, setSavingRow] = useState(false);
  const [inspectedRow, setInspectedRow] = useState<{
    index: number;
    focusColumn?: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    index: number;
    row: Record<string, unknown>;
  } | null>(null);
  const [deleteInput, setDeleteInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiExplanation, setAiExplanation] = useState('');
  const aiInputRef = useRef<HTMLInputElement>(null);

  const selectedConnection = connections.find(
    (connection) => String(connection.id) === selection,
  );

  const activeDialect: SqlSchema['kind'] =
    schema?.kind ?? selectedConnection?.driver ?? 'sqlite';

  const isDirty = useMemo(() => {
    if (!selectedQueryId || !savedSnapshot) return false;
    return (
      savedSnapshot.sql !== sql ||
      savedSnapshot.name !== queryName.trim() ||
      savedSnapshot.folderId !== queryFolderId ||
      savedSnapshot.connectionKey !== selection
    );
  }, [selectedQueryId, savedSnapshot, sql, queryName, queryFolderId, selection]);

  useSetViewContext({
    page: 'SQL',
    route: `/sql?connection=${encodeURIComponent(selection)}`,
    summary:
      selection === 'config'
        ? 'Local configuration'
        : selectedConnection?.name ?? `Connection ${selection}`,
    details: {
      Connection:
        selection === 'config'
          ? 'Local configuration'
          : selectedConnection?.name,
      Driver: selectedConnection?.driver,
      Database: selectedConnection?.database ?? undefined,
      'Saved query': queries.find((query) => query.id === selectedQueryId)?.name,
      Limit: String(limit),
      SQL: sql.trim().slice(0, 4_000),
      Result: result
        ? `${result.rows.length} rows in ${result.elapsedMs} ms${
            result.truncated ? ' (truncated)' : ''
          }`
        : undefined,
      Error: error ?? undefined,
    },
  });

  const buildConfigSchema = useCallback(
    (info: Awaited<ReturnType<typeof api.sql.config>>): SqlSchema => ({
      kind: 'sqlite',
      label: t('Local configuration', 'Configuración local'),
      path: info.path,
      readOnly: true,
      tables: info.tables,
    }),
    [t],
  );

  const connectionLabel = useCallback(
    (key: string) => {
      if (key === 'config') return t('Local configuration', 'Configuración local');
      return (
        connections.find((connection) => String(connection.id) === key)?.name ??
        t('Deleted connection', 'Conexión eliminada')
      );
    },
    [connections, t],
  );

  const execute = async (target: string, text: string, maxRows: number) => {
    if (target === 'config') return api.sql.query(text, maxRows);
    return api.sql.connectionQuery(Number(target), text, maxRows);
  };

  const loadSchemaOnly = async (key: string, forceRefresh = false) => {
    setLoadingSchema(true);
    setSchemaError(null);
    if (!forceRefresh) setExpandedTables(new Set());
    try {
      if (key === 'config') {
        if (forceRefresh || !configSchema) {
          const fresh = buildConfigSchema(await api.sql.config());
          setConfigSchema(fresh);
          setSchema(fresh);
          setSelection('config');
          return;
        }
        setSchema(configSchema);
        setSelection('config');
        return;
      }
      const next = await api.sql.connectionSchema(Number(key));
      setSchema(next);
      setSelection(key);
    } catch (err) {
      setSchema(null);
      setSelection(key);
      setSchemaError(
        err instanceof Error
          ? err.message
          : t('Could not read the schema', 'No se pudo leer el esquema'),
      );
    } finally {
      setLoadingSchema(false);
    }
  };

  const refreshLists = async () => {
    const [list, folderList] = await Promise.all([
      api.sql.queries.list(),
      api.sql.folders.list(),
    ]);
    setQueries(list);
    setQueryFolders(folderList);
    setExpanded((current) => {
      const next = new Set(current);
      for (const folder of folderList) next.add(folder.id);
      return next;
    });
    return list;
  };

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const [config, connectionList, queryList, folderList] = await Promise.all([
          api.sql.config(),
          api.settings.connections.list(),
          api.sql.queries.list(),
          api.sql.folders.list(),
        ]);
        if (!alive) return;

        const local = buildConfigSchema(config);
        setConnections(connectionList);
        setConfigSchema(local);
        setQueries(queryList);
        setQueryFolders(folderList);
        setExpanded(new Set(folderList.map((folder) => folder.id)));

        const requestedQueryId = queryParam ? Number(queryParam) : null;
        const requestedConnId = connectionParam ? String(connectionParam) : null;

        const targetQuery =
          requestedQueryId && queryList.some((item) => item.id === requestedQueryId)
            ? queryList.find((item) => item.id === requestedQueryId) ?? null
            : !requestedConnId
              ? queryList[0] ?? null
              : null;

        if (targetQuery) {
          setPanelTab('queries');
          const detail = await api.sql.queries.get(targetQuery.id);
          if (!alive) return;
          setSelectedQueryId(detail.id);
          setQueryName(detail.name);
          setQueryFolderId(detail.folderId);
          setActiveFolderId(detail.folderId);
          setSql(detail.query);

          const exists =
            detail.connectionKey === 'config' ||
            connectionList.some((connection) => String(connection.id) === detail.connectionKey);
          const key = exists ? detail.connectionKey : 'config';
          setSavedSnapshot({
            name: detail.name,
            folderId: detail.folderId,
            connectionKey: key,
            sql: detail.query,
          });
          if (key === 'config') {
            setSelection('config');
            setSchema(local);
            setLoadingSchema(false);
          } else {
            try {
              const next = await api.sql.connectionSchema(Number(key));
              if (!alive) return;
              setSelection(key);
              setSchema(next);
            } catch (err) {
              if (!alive) return;
              setSelection('config');
              setSchema(local);
              setSchemaError(
                err instanceof Error
                  ? err.message
                  : t('Could not read the saved connection', 'No se pudo leer la conexión guardada'),
              );
            } finally {
              if (alive) setLoadingSchema(false);
            }
          }
          setInitialized(true);
          return;
        }

        if (
          requestedConnId &&
          connectionList.some((connection) => String(connection.id) === requestedConnId)
        ) {
          setPanelTab('schema');
          try {
            const next = await api.sql.connectionSchema(Number(requestedConnId));
            if (!alive) return;
            setSelection(requestedConnId);
            setSchema(next);
          } catch (err) {
            if (!alive) return;
            setSelection('config');
            setSchema(local);
            setSchemaError(
              err instanceof Error
                ? err.message
                : t('Could not read the connection', 'No se pudo leer la conexión'),
            );
          } finally {
            if (alive) {
              setLoadingSchema(false);
              setInitialized(true);
            }
          }
          return;
        }

        setSelection('config');
        setSchema(local);
        setLoadingSchema(false);
        setInitialized(true);
        const first =
          config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
        if (first) {
          const initial = `SELECT * FROM ${quoteIdentifier(first.name, 'sqlite')} LIMIT 100;`;
          setSql(initial);
          const initialResult = await api.sql.query(initial, 200);
          if (!alive) return;
          setResult(initialResult);
          if (first.type === 'table' && first.primaryKey.length > 0) {
            setEditingTable(first);
          }
        }
      } catch (err) {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : t('Could not open the local database', 'No se pudo abrir la base de datos local'),
          );
          setLoadingSchema(false);
          setInitialized(true);
        }
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!initialized) return;
    if (queryParam) {
      const id = Number(queryParam);
      if (Number.isInteger(id) && id !== selectedQueryId) {
        void loadSavedQuery(id);
      }
      return;
    }
    if (connectionParam && connectionParam !== selection) {
      const exists =
        connectionParam === 'config' ||
        connections.some((connection) => String(connection.id) === connectionParam);
      if (exists) {
        void selectConnection(connectionParam);
      }
    }
  }, [queryParam, connectionParam, initialized]);

  useEffect(() => {
    try {
      localStorage.setItem(
        profileStorageKey('xj-sql-panel-collapsed'),
        panelCollapsed ? '1' : '0',
      );
    } catch {
      // no localStorage
    }
  }, [panelCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(profileStorageKey('xj-sql-editor-height'), String(editorHeight));
    } catch {
      // no localStorage
    }
  }, [editorHeight]);

  useEffect(() => {
    if (!aiOpen) return;
    const frame = requestAnimationFrame(() => aiInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [aiOpen]);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [exportOpen]);

  useEffect(() => {
    if (!inspectedRow && !deleteTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (deleteTarget && !savingRow) {
          setDeleteTarget(null);
        } else if (inspectedRow) {
          setInspectedRow(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedRow, deleteTarget, savingRow]);

  const recordHistory = useCallback(
    (entry: Omit<HistoryEntry, 'id' | 'ranAt'>) => {
      setHistory((current) => {
        const next: HistoryEntry[] = [
          {
            ...entry,
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            ranAt: Date.now(),
          },
          ...current,
        ].slice(0, MAX_HISTORY_ITEMS);
        saveHistory(next);
        return next;
      });
    },
    [],
  );

  const generateWithAi = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || aiGenerating || loadingSchema || !schema) return;
    setAiGenerating(true);
    setAiError(null);
    setAiExplanation('');
    try {
      const result = await api.sql.generate(selection, prompt);
      setSql(result.sql);
      setError(null);
      setAiExplanation(result.explanation);
      ui.toast(t('Query generated', 'Consulta generada'), 'ok');
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : t('Could not generate the query', 'No se pudo generar la consulta'),
      );
    } finally {
      setAiGenerating(false);
    }
  };

  const formatQuery = () => {
    if (!sql.trim()) return;
    const dialect =
      schema?.kind === 'mysql' ? 'mysql' : schema?.kind === 'postgres' ? 'postgresql' : 'sqlite';
    try {
      setSql(formatSql(sql, { language: dialect }));
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not format the query', 'No se pudo formatear la consulta'),
      );
    }
  };

  const run = async (text = sql, table: SqliteTable | null = null) => {
    if (!text.trim()) return;
    setRunning(true);
    setError(null);
    setEditingRow(null);
    setDeleteTarget(null);
    setInspectedRow(null);
    setResultFilter('');
    setSort(null);
    const label = connectionLabel(selection);
    try {
      const next = await execute(selection, text, limit);
      setResult(next);
      const primaryKey = table?.primaryKey ?? [];
      setEditingTable(
        table && table.type === 'table' && primaryKey.length > 0 ? table : null,
      );
      recordHistory({
        sql: text.trim(),
        connectionKey: selection,
        connectionLabel: label,
        elapsedMs: next.elapsedMs,
        rowCount: next.rows.length,
        error: null,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : t('Could not run the query', 'No se pudo ejecutar la consulta');
      setResult(null);
      setEditingTable(null);
      setError(message);
      recordHistory({
        sql: text.trim(),
        connectionKey: selection,
        connectionLabel: label,
        elapsedMs: null,
        rowCount: null,
        error: message,
      });
    } finally {
      setRunning(false);
    }
  };

  const openTable = (table: SqliteTable) => {
    if (!schema) return;
    const next = `SELECT * FROM ${quoteIdentifier(table.name, schema.kind)} LIMIT ${Math.min(limit, 100)};`;
    setSql(next);
    void run(next, table);
  };

  const insertIdentifierIntoEditor = (identifier: string) => {
    const quoted = quoteIdentifier(identifier, activeDialect);
    setSql((current) => {
      if (!current.trim()) return quoted;
      const sep = /[\s(,.]$/.test(current) ? '' : ' ';
      return `${current}${sep}${quoted}`;
    });
    ui.toast(t('Inserted "{name}"', 'Se insertó "{name}"', { name: identifier }), 'ok');
  };

  const copyText = async (value: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(value);
      ui.toast(
        label
          ? t('Copied {label}', 'Se copió {label}', { label })
          : t('Copied to clipboard', 'Copiado al portapapeles'),
        'ok',
      );
    } catch {
      // clipboard unavailable
    }
  };

  const deleteKeyLabel =
    editingTable && deleteTarget
      ? (editingTable.primaryKey ?? [])
          .map((column) => String(deleteTarget.row[column] ?? ''))
          .join(' / ')
      : '';

  const editable =
    Boolean(editingTable && result) &&
    (editingTable?.primaryKey ?? []).every((column) => result?.columns.includes(column) ?? false);

  const columnTypesByName = useMemo(() => {
    const map = new Map<string, string>();
    if (!editingTable) return map;
    for (const column of editingTable.columns) {
      if (column.type) map.set(column.name, column.type);
    }
    return map;
  }, [editingTable]);

  const rowKey = (row: Record<string, unknown>): Record<string, unknown> => {
    const key: Record<string, unknown> = {};
    for (const pk of editingTable?.primaryKey ?? []) key[pk] = row[pk];
    return key;
  };

  const startRowEdit = (originalIndex: number, row: Record<string, unknown>) => {
    if (!editingTable) return;
    const draft: Record<string, string> = {};
    for (const column of result?.columns ?? []) {
      if (editingTable.primaryKey.includes(column)) continue;
      if (row[column] === '[hidden]') continue;
      draft[column] = cellValue(row[column]);
    }
    setDeleteTarget(null);
    setInspectedRow(null);
    setEditingRow({ index: originalIndex, draft });
  };

  const saveRow = async () => {
    if (!editingTable || !result || !editingRow || savingRow) return;
    const row = result.rows[editingRow.index];
    if (!row) return;

    const changes: Record<string, unknown> = {};
    for (const [column, text] of Object.entries(editingRow.draft)) {
      const original = row[column];
      if (text === cellValue(original)) continue;
      let value: unknown = text === '' ? null : text;
      if (text !== '' && typeof original === 'number' && Number.isFinite(Number(text))) {
        value = Number(text);
      }
      changes[column] = value;
    }

    if (Object.keys(changes).length === 0) {
      setEditingRow(null);
      return;
    }

    setSavingRow(true);
    setError(null);
    try {
      const key = rowKey(row);
      const { updated } =
        selection === 'config'
          ? await api.sql.updateConfigRow(editingTable.name, key, changes)
          : await api.sql.updateRow(Number(selection), editingTable.name, key, changes);
      if (updated === 0) {
        setError(
          t(
            'No row matched that primary key.',
            'Ninguna fila coincidió con esa clave primaria.',
          ),
        );
        return;
      }
      setResult({
        ...result,
        rows: result.rows.map((item, index) =>
          index === editingRow.index ? { ...item, ...changes } : item,
        ),
      });
      setEditingRow(null);
      ui.toast(
        t('Row saved in {name}', 'Fila guardada en {name}', { name: editingTable.name }),
        'ok',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not update the row', 'No se pudo actualizar la fila'),
      );
    } finally {
      setSavingRow(false);
    }
  };

  const confirmDelete = async () => {
    if (!editingTable || !deleteTarget) return;
    const key = rowKey(deleteTarget.row);
    setSavingRow(true);
    setError(null);
    try {
      const { deleted } =
        selection === 'config'
          ? await api.sql.deleteConfigRow(editingTable.name, key)
          : await api.sql.deleteRow(Number(selection), editingTable.name, key);
      if (deleted === 0) {
        setError(
          t(
            'No row matched that primary key.',
            'Ninguna fila coincidió con esa clave primaria.',
          ),
        );
        return;
      }
      setResult((current) =>
        current
          ? { ...current, rows: current.rows.filter((_, index) => index !== deleteTarget.index) }
          : current,
      );
      setInspectedRow(null);
      setDeleteTarget(null);
      setDeleteInput('');
      ui.toast(
        t('Row deleted from {name}', 'Fila eliminada de {name}', { name: editingTable.name }),
        'ok',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the row', 'No se pudo eliminar la fila'),
      );
    } finally {
      setSavingRow(false);
    }
  };

  const sqlCompletionSchema = useMemo<SqlCompletionSchema | null>(
    () => (schema ? { dialect: schema.kind, tables: schema.tables } : null),
    [schema],
  );

  const selectConnection = async (value: string) => {
    if (value === selection) return;
    setResult(null);
    setEditingTable(null);
    setInspectedRow(null);
    setError(null);
    setSearchParams({}, { replace: true });
    await loadSchemaOnly(value);
  };

  const loadSavedQuery = async (id: number) => {
    try {
      const detail = await api.sql.queries.get(id);
      setSelectedQueryId(detail.id);
      setQueryName(detail.name);
      setQueryFolderId(detail.folderId);
      setActiveFolderId(detail.folderId);
      setSql(detail.query);
      setResult(null);
      setEditingTable(null);
      setInspectedRow(null);
      setError(null);
      const exists =
        detail.connectionKey === 'config' ||
        connections.some((connection) => String(connection.id) === detail.connectionKey);
      const targetKey = exists ? detail.connectionKey : 'config';
      setSavedSnapshot({
        name: detail.name,
        folderId: detail.folderId,
        connectionKey: targetKey,
        sql: detail.query,
      });
      await loadSchemaOnly(targetKey);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not open the query', 'No se pudo abrir la consulta'),
      );
    }
  };

  const newQuery = () => {
    setSelectedQueryId(null);
    setSavedSnapshot(null);
    setQueryName('');
    setQueryFolderId(activeFolderId);
    setSql('');
    setResult(null);
    setEditingTable(null);
    setInspectedRow(null);
    setError(null);
  };

  const saveQuery = useCallback(async () => {
    if (!sql.trim()) {
      setError(t('Write a query before saving.', 'Escribe una consulta antes de guardar.'));
      return;
    }
    const payload = {
      name: queryName.trim(),
      query: sql,
      connectionKey: selection,
      folderId: queryFolderId,
    };
    try {
      const data = selectedQueryId
        ? await api.sql.queries.update(selectedQueryId, payload)
        : await api.sql.queries.create(payload);
      setSelectedQueryId(data.id);
      setQueryName(data.name);
      setSavedSnapshot({
        name: data.name,
        folderId: data.folderId,
        connectionKey: data.connectionKey,
        sql: data.query,
      });
      setQueries((current) => {
        const summary = {
          id: data.id,
          name: data.name,
          connectionKey: data.connectionKey,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        };
        return current.some((item) => item.id === data.id)
          ? current.map((item) => (item.id === data.id ? summary : item))
          : [summary, ...current];
      });
      ui.toast(t('Query saved', 'Consulta guardada'), 'ok');
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not save the query', 'No se pudo guardar la consulta'),
      );
    }
  }, [sql, queryName, selection, queryFolderId, selectedQueryId, ui, t]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveQuery();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveQuery]);

  const duplicateQuery = async (query: SavedSqlQuerySummary) => {
    try {
      const data = await api.sql.queries.duplicate(query.id);
      setQueries((current) => [
        {
          id: data.id,
          name: data.name,
          connectionKey: data.connectionKey,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        },
        ...current,
      ]);
      await loadSavedQuery(data.id);
      ui.toast(t('Query duplicated', 'Consulta duplicada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not duplicate the query', 'No se pudo duplicar la consulta'),
      );
    }
  };

  const removeQuery = async (query: SavedSqlQuerySummary) => {
    const ok = await ui.confirm({
      title: t('Delete query', 'Eliminar consulta'),
      message: t(
        'Delete "{name}"? This cannot be undone.',
        '¿Eliminar "{name}"? Esta acción no se puede deshacer.',
        { name: query.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.sql.queries.remove(query.id);
      const remaining = queries.filter((item) => item.id !== query.id);
      setQueries(remaining);
      if (selectedQueryId === query.id) {
        if (remaining[0]) await loadSavedQuery(remaining[0].id);
        else newQuery();
      }
      ui.toast(t('Query deleted', 'Consulta eliminada'));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the query', 'No se pudo eliminar la consulta'),
      );
    }
  };

  const createFolder = async (parentId: number | null) => {
    const name = await ui.prompt({
      title: parentId ? t('New subfolder', 'Nueva subcarpeta') : t('New folder', 'Nueva carpeta'),
      label: t('Folder name', 'Nombre de la carpeta'),
      placeholder: t('Analytics', 'Analítica'),
      confirmLabel: t('Create', 'Crear'),
    });
    if (!name) return;
    try {
      const folder = await api.sql.folders.create(name, parentId);
      setQueryFolders((current) => [...current, folder]);
      setExpanded((current) => {
        const next = new Set(current);
        next.add(folder.id);
        if (parentId) next.add(parentId);
        return next;
      });
      setActiveFolderId(folder.id);
      ui.toast(
        t('Folder "{name}" created', 'Carpeta "{name}" creada', { name: folder.name }),
        'ok',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not create the folder', 'No se pudo crear la carpeta'),
      );
    }
  };

  const renameFolder = async (folder: SqlQueryFolder) => {
    const name = await ui.prompt({
      title: t('Rename folder', 'Renombrar carpeta'),
      label: t('New name', 'Nuevo nombre'),
      initialValue: folder.name,
      confirmLabel: t('Rename', 'Renombrar'),
    });
    if (!name || name === folder.name) return;
    try {
      const updated = await api.sql.folders.update(folder.id, name);
      setQueryFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
      ui.toast(t('Folder renamed', 'Carpeta renombrada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not rename the folder', 'No se pudo renombrar la carpeta'),
      );
    }
  };

  const duplicateFolder = async (folder: SqlQueryFolder) => {
    try {
      const copy = await api.sql.folders.duplicate(folder.id);
      setActiveFolderId(copy.id);
      await refreshLists();
      ui.toast(t('Folder duplicated', 'Carpeta duplicada'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not duplicate the folder', 'No se pudo duplicar la carpeta'),
      );
    }
  };

  const removeFolder = async (folder: SqlQueryFolder) => {
    const ok = await ui.confirm({
      title: t('Delete folder', 'Eliminar carpeta'),
      message: t(
        'Delete "{name}" and all its saved queries?',
        '¿Eliminar "{name}" y todas sus consultas guardadas?',
        { name: folder.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.sql.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedQueryId && !list.some((item) => item.id === selectedQueryId)) newQuery();
      ui.toast(t('Folder deleted', 'Carpeta eliminada'));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not delete the folder', 'No se pudo eliminar la carpeta'),
      );
    }
  };

  const toggleFolder = (id: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleTable = (name: string) => {
    setExpandedTables((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleAllTables = () => {
    const allNames = (schema?.tables ?? []).map((table) => table.name);
    if (allNames.length === 0) return;
    if (expandedTables.size >= allNames.length) {
      setExpandedTables(new Set());
    } else {
      setExpandedTables(new Set(allNames));
    }
  };

  const startResize = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = editorHeight;
    setResizing(true);

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientY - startY;
      const clamped = Math.min(
        MAX_EDITOR_HEIGHT,
        Math.max(MIN_EDITOR_HEIGHT, startHeight + delta),
      );
      setEditorHeight(clamped);
    };

    const onUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const flattenedFolders = useMemo(() => {
    const list: { folder: SqlQueryFolder; depth: number }[] = [];
    const walk = (parentId: number | null, depth: number) => {
      for (const folder of queryFolders.filter((item) => item.parentId === parentId)) {
        list.push({ folder, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return list;
  }, [queryFolders]);

  const normalizedFilter = treeFilter.trim().toLowerCase();
  const filteredQueries = useMemo(() => {
    if (!normalizedFilter) return queries;
    return queries.filter((q) =>
      `${q.name} ${connectionLabel(q.connectionKey)}`.toLowerCase().includes(normalizedFilter),
    );
  }, [queries, normalizedFilter, connectionLabel]);

  const filteredTables = useMemo(() => {
    const tables = schema?.tables ?? [];
    const q = schemaFilter.trim().toLowerCase();
    if (!q) return tables;
    return tables.filter(
      (table) =>
        table.name.toLowerCase().includes(q) ||
        table.columns.some((col) => col.name.toLowerCase().includes(q)),
    );
  }, [schema, schemaFilter]);

  const displayedRows = useMemo(() => {
    if (!result) return [];
    const indexed = result.rows.map((row, originalIndex) => ({ row, originalIndex }));
    const needle = resultFilter.trim().toLowerCase();
    const filtered = needle
      ? indexed.filter(({ row }) =>
          result.columns.some((column) =>
            cellValue(row[column]).toLowerCase().includes(needle),
          ),
        )
      : indexed;
    if (!sort) return filtered;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...filtered].sort(
      (a, b) => compareCellValues(a.row[sort.column], b.row[sort.column]) * factor,
    );
  }, [result, resultFilter, sort]);

  const toggleSort = (column: string) => {
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: 'asc' };
      if (current.direction === 'asc') return { column, direction: 'desc' };
      return null;
    });
  };

  const exportRows = displayedRows.map((item) => item.row);

  const handleCopyJson = () => {
    if (!result) return;
    setExportOpen(false);
    void copyText(JSON.stringify(exportRows, null, 2), 'JSON');
  };

  const handleCopyCsv = () => {
    if (!result) return;
    setExportOpen(false);
    void copyText(toCsv(result.columns, exportRows), 'CSV');
  };

  const handleDownloadCsv = () => {
    if (!result) return;
    setExportOpen(false);
    const csv = toCsv(result.columns, exportRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const baseName = (editingTable?.name || queryName.trim() || 'sql-result')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .toLowerCase();
    anchor.href = url;
    anchor.download = `${baseName}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    ui.toast(t('Downloaded CSV', 'CSV descargado'), 'ok');
  };

  const restoreHistoryEntry = async (entry: HistoryEntry) => {
    setSql(entry.sql);
    setSelectedQueryId(null);
    setSavedSnapshot(null);
    setQueryName('');
    setError(null);
    const exists =
      entry.connectionKey === 'config' ||
      connections.some((connection) => String(connection.id) === entry.connectionKey);
    if (exists && entry.connectionKey !== selection) {
      await loadSchemaOnly(entry.connectionKey);
    }
  };

  const clearHistory = () => {
    setHistory([]);
    saveHistory([]);
  };

  const queryItem = (query: SavedSqlQuerySummary, depth: number) => (
    <div
      key={query.id}
      className={`sql-tree-query${query.id === selectedQueryId ? ' is-active' : ''}`}
    >
      <button
        className="sql-tree-query-main"
        type="button"
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => void loadSavedQuery(query.id)}
      >
        <Icon name="code" width={13} height={13} className="sql-tree-query-icon" />
        <span className="sql-tree-query-text">
          <strong>{query.name}</strong>
          <small>{connectionLabel(query.connectionKey)}</small>
        </span>
      </button>
      <span className="sql-tree-item-actions">
        <button
          type="button"
          title={t('Duplicate query', 'Duplicar consulta')}
          onClick={() => void duplicateQuery(query)}
        >
          <Icon name="copy" width={12} height={12} />
        </button>
        <button
          type="button"
          className="is-danger"
          title={t('Delete query', 'Eliminar consulta')}
          onClick={() => void removeQuery(query)}
        >
          <Icon name="x" width={12} height={12} />
        </button>
      </span>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {queryFolders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id} className="sql-tree-folder-group">
              <div
                className={`sql-tree-folder${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 6 + depth * 14 }}
              >
                <button
                  className="sql-tree-chevron"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={
                    isExpanded
                      ? t('Collapse folder', 'Contraer carpeta')
                      : t('Expand folder', 'Expandir carpeta')
                  }
                >
                  <Icon
                    name={isExpanded ? 'chevron-down' : 'chevron-right'}
                    width={12}
                    height={12}
                  />
                </button>
                <button
                  className="sql-tree-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <Icon name="folder" width={13} height={13} />
                  <span>{folder.name}</span>
                </button>
                <span className="sql-tree-item-actions">
                  <button
                    type="button"
                    title={t('New subfolder', 'Nueva subcarpeta')}
                    onClick={() => void createFolder(folder.id)}
                  >
                    <Icon name="plus" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    title={t('Duplicate', 'Duplicar')}
                    onClick={() => void duplicateFolder(folder)}
                  >
                    <Icon name="copy" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    title={t('Rename', 'Renombrar')}
                    onClick={() => void renameFolder(folder)}
                  >
                    <Icon name="edit" width={12} height={12} />
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    title={t('Delete', 'Eliminar')}
                    onClick={() => void removeFolder(folder)}
                  >
                    <Icon name="x" width={12} height={12} />
                  </button>
                </span>
              </div>
              {isExpanded && renderTree(folder.id, depth + 1)}
            </div>
          );
        })}
      {queries
        .filter((query) => query.folderId === parentId)
        .map((query) => queryItem(query, depth))}
    </>
  );

  const inspectedRowData =
    inspectedRow && result ? result.rows[inspectedRow.index] ?? null : null;

  const connectionStatus = loadingSchema ? 'loading' : schema ? 'ok' : 'error';

  return (
    <div className={`sql-workbench${resizing ? ' is-resizing' : ''}`}>
      <header className="sql-topbar">
        <div className="sql-topbar-left">
          <button
            type="button"
            className={`sql-icon-btn${!panelCollapsed ? ' is-active' : ''}`}
            onClick={() => setPanelCollapsed((value) => !value)}
            title={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
            aria-label={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
          >
            <Icon name="sidebar" width={15} height={15} />
          </button>

          <div className="sql-conn-picker">
            <span
              className={`sql-conn-dot is-${connectionStatus}`}
              title={
                connectionStatus === 'ok'
                  ? t('Connected', 'Conectado')
                  : connectionStatus === 'loading'
                    ? t('Connecting…', 'Conectando…')
                    : t('Connection error', 'Error de conexión')
              }
            />
            <span className={`sql-driver-pill is-${activeDialect}`}>
              {driverShortLabel(activeDialect)}
            </span>
            <select
              className="sql-conn-select"
              aria-label={t('SQL connection', 'Conexión SQL')}
              value={selection}
              disabled={loadingSchema}
              onChange={(event) => void selectConnection(event.target.value)}
            >
              <option value="config">
                {t('Local configuration (SQLite)', 'Configuración local (SQLite)')}
              </option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name} · {connection.driver}
                </option>
              ))}
            </select>
          </div>

          <span className="sql-conn-meta mono" title={schema?.path ?? schema?.label ?? ''}>
            {schema
              ? `${schema.tables.length} ${
                  schema.tables.length === 1 ? t('table', 'tabla') : t('tables', 'tablas')
                }${schema.path ? ` · ${schema.path}` : ''}`
              : loadingSchema
                ? t('Reading schema…', 'Leyendo el esquema…')
                : t('Disconnected', 'Sin conexión')}
          </span>
        </div>

        <div className="sql-topbar-right">
          {(() => {
            const writable = schema?.kind === 'sqlite';
            return (
              <span
                className={`sql-readonly-pill${writable ? ' is-writable' : ''}`}
                title={
                  writable
                    ? t(
                        'SQLite connections allow read and write queries.',
                        'Las conexiones SQLite permiten consultas de lectura y escritura.',
                      )
                    : t(
                        'Queries run read-only. Opening a table with a primary key enables inline Edit and Delete actions.',
                        'Las consultas se ejecutan en solo lectura. Abrir una tabla con clave primaria habilita Editar y Eliminar por fila.',
                      )
                }
              >
                <Icon name={writable ? 'edit' : 'lock'} width={11} height={11} />
                <span>
                  {writable
                    ? t('Read & write', 'Lectura y escritura')
                    : t('Read-only', 'Solo lectura')}
                </span>
              </span>
            );
          })()}

          <button
            type="button"
            className="sql-icon-btn"
            disabled={loadingSchema}
            onClick={() => void loadSchemaOnly(selection, true)}
            title={t('Refresh schema', 'Actualizar esquema')}
            aria-label={t('Refresh schema', 'Actualizar esquema')}
          >
            <Icon
              name="refresh"
              width={14}
              height={14}
              className={loadingSchema ? 'sql-spin' : undefined}
            />
          </button>

          <Link className="btn btn-sm sql-topbar-link" to="/settings">
            <Icon name="settings" width={13} height={13} />
            <span>{t('Connections', 'Conexiones')}</span>
          </Link>
        </div>
      </header>

      <div className={`sql-body${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="sql-sidebar">
            <div className="sql-sidebar-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'schema'}
                className={`sql-sidebar-tab${panelTab === 'schema' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('schema')}
              >
                <span>{t('Schema', 'Esquema')}</span>
                <span className="sql-tab-badge">{schema?.tables.length ?? 0}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'queries'}
                className={`sql-sidebar-tab${panelTab === 'queries' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('queries')}
              >
                <span>{t('Saved', 'Guardadas')}</span>
                <span className="sql-tab-badge">{queries.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={panelTab === 'history'}
                className={`sql-sidebar-tab${panelTab === 'history' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('history')}
              >
                <span>{t('History', 'Historial')}</span>
                {history.length > 0 && (
                  <span className="sql-tab-badge">{history.length}</span>
                )}
              </button>
            </div>

            {panelTab === 'queries' && (
              <>
                <div className="sql-sidebar-actions">
                  <button className="btn btn-sm" type="button" onClick={newQuery}>
                    <Icon name="plus" width={12} height={12} />
                    <span>{t('Query', 'Consulta')}</span>
                  </button>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => void createFolder(activeFolderId)}
                  >
                    <Icon name="folder" width={12} height={12} />
                    <span>{t('Folder', 'Carpeta')}</span>
                  </button>
                </div>
                <div className="sql-sidebar-search">
                  <Icon name="search" width={13} height={13} />
                  <input
                    value={treeFilter}
                    placeholder={t('Filter queries…', 'Filtrar consultas…')}
                    onChange={(event) => setTreeFilter(event.target.value)}
                  />
                  {treeFilter && (
                    <button
                      type="button"
                      className="sql-input-clear"
                      onClick={() => setTreeFilter('')}
                      aria-label={t('Clear filter', 'Limpiar filtro')}
                    >
                      <Icon name="x" width={11} height={11} />
                    </button>
                  )}
                </div>
                <div className="sql-sidebar-scroll">
                  {normalizedFilter ? (
                    filteredQueries.length > 0 ? (
                      filteredQueries.map((query) => queryItem(query, 0))
                    ) : (
                      <p className="sql-sidebar-empty">
                        {t('No matching queries.', 'No hay consultas coincidentes.')}
                      </p>
                    )
                  ) : (
                    <>
                      {renderTree(null, 0)}
                      {queries.length === 0 && queryFolders.length === 0 && (
                        <p className="sql-sidebar-empty">
                          {t('No saved queries yet.', 'Aún no hay consultas guardadas.')}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {panelTab === 'schema' && (
              <>
                <div className="sql-sidebar-search has-extra">
                  <Icon name="search" width={13} height={13} />
                  <input
                    value={schemaFilter}
                    placeholder={t('Filter tables or columns…', 'Filtrar tablas o columnas…')}
                    onChange={(event) => setSchemaFilter(event.target.value)}
                  />
                  {schemaFilter && (
                    <button
                      type="button"
                      className="sql-input-clear"
                      onClick={() => setSchemaFilter('')}
                      aria-label={t('Clear filter', 'Limpiar filtro')}
                    >
                      <Icon name="x" width={11} height={11} />
                    </button>
                  )}
                  {(schema?.tables.length ?? 0) > 0 && (
                    <button
                      type="button"
                      className="sql-sidebar-mini-btn"
                      onClick={toggleAllTables}
                      title={
                        expandedTables.size >= (schema?.tables.length ?? 0)
                          ? t('Collapse all tables', 'Contraer todas las tablas')
                          : t('Expand all tables', 'Expandir todas las tablas')
                      }
                    >
                      <Icon
                        name={
                          expandedTables.size >= (schema?.tables.length ?? 0)
                            ? 'minimize'
                            : 'maximize'
                        }
                        width={12}
                        height={12}
                      />
                    </button>
                  )}
                </div>

                <div className="sql-sidebar-scroll">
                  {loadingSchema ? (
                    <div className="schema-loading-pad">
                      <Skeleton lines={6} height={16} />
                    </div>
                  ) : filteredTables.length === 0 ? (
                    <p className="sql-sidebar-empty">
                      {schema?.tables.length === 0
                        ? t('No visible tables.', 'No hay tablas visibles.')
                        : t('No matching tables.', 'No hay tablas coincidentes.')}
                    </p>
                  ) : (
                    filteredTables.map((table) => {
                      const isExpanded =
                        expandedTables.has(table.name) || schemaFilter.trim().length > 0;
                      const isActiveTable = editingTable?.name === table.name;
                      const isView = table.type.toLowerCase() === 'view';
                      return (
                        <div key={table.name} className="sql-schema-group">
                          <div
                            className={`sql-schema-table${isActiveTable ? ' is-active' : ''}`}
                          >
                            <button
                              type="button"
                              className="sql-tree-chevron"
                              onClick={() => toggleTable(table.name)}
                              aria-label={
                                isExpanded
                                  ? t('Collapse columns', 'Contraer columnas')
                                  : t('Expand columns', 'Expandir columnas')
                              }
                            >
                              <Icon
                                name={isExpanded ? 'chevron-down' : 'chevron-right'}
                                width={12}
                                height={12}
                              />
                            </button>
                            <button
                              type="button"
                              className="sql-schema-table-main"
                              title={t(
                                'Run SELECT * FROM {table}',
                                'Ejecutar SELECT * FROM {table}',
                                { table: table.name },
                              )}
                              onClick={() => openTable(table)}
                            >
                              <Icon
                                name={isView ? 'eye' : 'table'}
                                width={13}
                                height={13}
                                className="sql-schema-table-icon"
                              />
                              <span className="sql-schema-table-name mono">{table.name}</span>
                              {table.rows !== null && (
                                <span className="sql-schema-count">{table.rows}</span>
                              )}
                            </button>
                            <button
                              type="button"
                              className="sql-schema-insert"
                              title={t(
                                'Insert table name in editor',
                                'Insertar nombre de tabla en el editor',
                              )}
                              onClick={() => insertIdentifierIntoEditor(table.name)}
                            >
                              <Icon name="plus" width={11} height={11} />
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="sql-schema-cols">
                              {table.columns.map((column) => {
                                const isPk = table.primaryKey.includes(column.name);
                                return (
                                  <button
                                    key={column.name}
                                    type="button"
                                    className="sql-schema-col"
                                    title={t(
                                      'Click to copy "{name}"',
                                      'Haz clic para copiar "{name}"',
                                      { name: column.name },
                                    )}
                                    onClick={() =>
                                      void copyText(column.name, `"${column.name}"`)
                                    }
                                  >
                                    <span className="sql-schema-col-left">
                                      {isPk ? (
                                        <Icon
                                          name="key"
                                          width={11}
                                          height={11}
                                          className="sql-pk-icon"
                                        />
                                      ) : (
                                        <span className="sql-col-bullet" />
                                      )}
                                      <span className="mono">{column.name}</span>
                                    </span>
                                    {column.type && (
                                      <span className="sql-schema-col-type">
                                        {column.type.toLowerCase()}
                                      </span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {panelTab === 'history' && (
              <>
                {history.length > 0 && (
                  <div className="sql-history-head">
                    <span>
                      {t('{count} recent', '{count} recientes', { count: history.length })}
                    </span>
                    <button
                      type="button"
                      className="sql-text-btn"
                      onClick={clearHistory}
                    >
                      {t('Clear', 'Limpiar')}
                    </button>
                  </div>
                )}
                <div className="sql-sidebar-scroll">
                  {history.length === 0 ? (
                    <p className="sql-sidebar-empty">
                      {t(
                        'Executed queries will appear here.',
                        'Las consultas ejecutadas aparecerán aquí.',
                      )}
                    </p>
                  ) : (
                    history.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={`sql-history-item${entry.error ? ' is-error' : ''}`}
                        onClick={() => void restoreHistoryEntry(entry)}
                      >
                        <div className="sql-history-sql mono">
                          {entry.sql.replace(/\s+/g, ' ')}
                        </div>
                        <div className="sql-history-meta">
                          <span
                            className={`sql-history-status ${entry.error ? 'is-error' : 'is-ok'}`}
                          />
                          <span className="sql-history-conn">{entry.connectionLabel}</span>
                          <span className="sql-history-stats">
                            {entry.error
                              ? t('Error', 'Error')
                              : `${entry.rowCount ?? 0} · ${entry.elapsedMs ?? 0}ms`}
                          </span>
                          <span className="sql-history-time">
                            {formatRelativeTime(entry.ranAt, t)}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
          </aside>
        )}

        <div className="sql-workspace">
          {schemaError && (
            <div className="sql-error-banner" role="alert">
              <Icon name="alert-triangle" width={15} height={15} className="sql-error-icon" />
              <div className="sql-error-content">
                <strong>{t('Schema error', 'Error de esquema')}</strong>
                <span className="mono">{schemaError}</span>
              </div>
              <button
                type="button"
                className="sql-error-dismiss"
                onClick={() => setSchemaError(null)}
                aria-label={t('Dismiss', 'Cerrar')}
              >
                <Icon name="x" width={13} height={13} />
              </button>
            </div>
          )}

          <section className="sql-editor-card">
            <div className="sql-editor-header">
              <div className="sql-query-identity">
                <input
                  className="sql-query-title"
                  value={queryName}
                  maxLength={200}
                  placeholder={t('Untitled query…', 'Consulta sin título…')}
                  onChange={(event) => setQueryName(event.target.value)}
                />
                {isDirty && (
                  <span
                    className="sql-dirty-dot"
                    title={t('Unsaved changes', 'Cambios sin guardar')}
                  />
                )}
              </div>

              <div className="sql-editor-controls">
                <select
                  className="sql-folder-select"
                  value={queryFolderId ?? ''}
                  title={t('Folder', 'Carpeta')}
                  aria-label={t('Folder', 'Carpeta')}
                  onChange={(event) => {
                    const value = event.target.value ? Number(event.target.value) : null;
                    setQueryFolderId(value);
                    setActiveFolderId(value);
                  }}
                >
                  <option value="">{t('No folder', 'Sin carpeta')}</option>
                  {flattenedFolders.map(({ folder, depth }) => (
                    <option key={folder.id} value={folder.id}>
                      {'— '.repeat(depth)}
                      {folder.name}
                    </option>
                  ))}
                </select>

                <button
                  className={`btn btn-sm sql-tool-btn sql-ai-toggle${aiOpen ? ' is-active' : ''}`}
                  type="button"
                  onClick={() => setAiOpen((open) => !open)}
                  disabled={loadingSchema || !schema}
                  title={t('Generate query with AI', 'Generar consulta con IA')}
                  aria-expanded={aiOpen}
                >
                  <Icon name="sparkles" width={13} height={13} />
                  <span>{t('AI', 'IA')}</span>
                </button>

                <button
                  className="btn btn-sm sql-tool-btn"
                  type="button"
                  onClick={formatQuery}
                  disabled={!sql.trim()}
                  title={t('Format SQL', 'Formatear SQL')}
                >
                  <Icon name="code" width={13} height={13} />
                  <span>{t('Format', 'Formatear')}</span>
                </button>

                <button
                  className="sql-icon-btn sql-icon-btn-sm"
                  type="button"
                  onClick={() => void copyText(sql, 'SQL')}
                  disabled={!sql.trim()}
                  title={t('Copy SQL', 'Copiar SQL')}
                  aria-label={t('Copy SQL', 'Copiar SQL')}
                >
                  <Icon name="copy" width={13} height={13} />
                </button>

                <button
                  className={`btn btn-sm sql-tool-btn${isDirty ? ' is-dirty' : ''}`}
                  type="button"
                  onClick={() => void saveQuery()}
                  title={`${
                    selectedQueryId ? t('Save changes', 'Guardar cambios') : t('Save', 'Guardar')
                  } (${MOD_LABEL}S)`}
                >
                  <Icon name="save" width={13} height={13} />
                  <span>{t('Save', 'Guardar')}</span>
                </button>
              </div>
            </div>

            {aiOpen && (
              <div className="sql-ai-panel">
                <form
                  className="sql-ai-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void generateWithAi();
                  }}
                >
                  <div className="sql-ai-panel-head">
                    <div className="sql-ai-panel-title">
                      <Icon name="sparkles" width={13} height={13} />
                      <strong>{t('Generate query with AI', 'Generar consulta con IA')}</strong>
                      <span className="sql-ai-panel-context mono">
                        {connectionLabel(selection)} · {driverShortLabel(activeDialect)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setAiOpen(false)}
                      disabled={aiGenerating}
                      aria-label={t('Close', 'Cerrar')}
                    >
                      <Icon name="x" width={13} height={13} />
                    </button>
                  </div>
                  <div className="sql-ai-row">
                    <input
                      ref={aiInputRef}
                      value={aiPrompt}
                      maxLength={4000}
                      placeholder={t(
                        'e.g. count rows per table, or list the 10 most recent records',
                        'ej. contar filas por tabla, o listar los 10 registros más recientes',
                      )}
                      onChange={(event) => setAiPrompt(event.target.value)}
                    />
                    <button
                      className="btn btn-sm btn-primary"
                      type="submit"
                      disabled={
                        aiGenerating || !aiPrompt.trim() || loadingSchema || !schema
                      }
                    >
                      <Icon
                        name={aiGenerating ? 'refresh' : 'sparkles'}
                        width={13}
                        height={13}
                        className={aiGenerating ? 'sql-spin' : undefined}
                      />
                      <span>
                        {aiGenerating
                          ? t('Generating…', 'Generando…')
                          : t('Generate', 'Generar')}
                      </span>
                    </button>
                  </div>
                  <p className="sql-ai-hint">
                    {t(
                      'Uses the current connection schema and the OpenCode model from Settings.',
                      'Usa el esquema de la conexión actual y el modelo de OpenCode de Configuración.',
                    )}
                  </p>
                  {aiExplanation && (
                    <p className="sql-ai-explanation">{aiExplanation}</p>
                  )}
                  {aiError && (
                    <div className="sql-ai-error" role="alert">
                      <Icon name="alert-triangle" width={13} height={13} />
                      <span>{aiError}</span>
                    </div>
                  )}
                </form>
              </div>
            )}

            <div className="sql-editor-surface" style={{ height: editorHeight }}>
              <CodeEditor
                className="sql-code-editor"
                language="sql"
                sqlSchema={sqlCompletionSchema}
                value={sql}
                height="100%"
                onChange={setSql}
                onRun={() => void run()}
                placeholderText="SELECT * FROM table LIMIT 100;"
              />
            </div>

            <div className="sql-editor-footer">
              <div className="sql-shortcuts">
                <span className="sql-shortcut-item">
                  <kbd className="kbd">{MOD_LABEL}Enter</kbd>
                  <span>{t('Run', 'Ejecutar')}</span>
                </span>
                <span className="sql-shortcut-item">
                  <kbd className="kbd">Ctrl+Space</kbd>
                  <span>{t('Complete', 'Autocompletar')}</span>
                </span>
              </div>

              <div className="sql-run-group">
                <select
                  className="sql-limit-select"
                  aria-label={t('Row limit', 'Límite de filas')}
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                >
                  {LIMITS.map((value) => (
                    <option key={value} value={value}>
                      {t('Limit {count}', 'Límite {count}', { count: value })}
                    </option>
                  ))}
                </select>
                <button
                  className="btn btn-primary sql-run-btn"
                  type="button"
                  onClick={() => void run()}
                  disabled={running || !sql.trim()}
                >
                  <Icon
                    name={running ? 'refresh' : 'play'}
                    width={13}
                    height={13}
                    className={running ? 'sql-spin' : undefined}
                  />
                  <span>{running ? t('Running…', 'Ejecutando…') : t('Run', 'Ejecutar')}</span>
                </button>
              </div>
            </div>
          </section>

          <div
            className="sql-resizer"
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('Resize SQL editor', 'Redimensionar editor SQL')}
            title={t(
              'Drag to resize editor · Double-click to reset',
              'Arrastra para redimensionar · Doble clic para restablecer',
            )}
            onMouseDown={startResize}
            onDoubleClick={() => setEditorHeight(DEFAULT_EDITOR_HEIGHT)}
          >
            <span className="sql-resizer-grip" />
          </div>

          {error && (
            <div className="sql-error-banner" role="alert">
              <Icon name="alert-triangle" width={15} height={15} className="sql-error-icon" />
              <div className="sql-error-content">
                <strong>{t('Query error', 'Error en la consulta')}</strong>
                <span className="mono">{error}</span>
              </div>
              <button
                type="button"
                className="sql-error-dismiss"
                onClick={() => setError(null)}
                aria-label={t('Dismiss', 'Cerrar')}
              >
                <Icon name="x" width={13} height={13} />
              </button>
            </div>
          )}

          <section className="sql-results-card">
            <div className="sql-results-header">
              <div className="sql-results-meta">
                <h2>{t('Results', 'Resultados')}</h2>
                {result && (
                  <>
                    <span className="sql-stat-pill is-ok">
                      <span className="sql-stat-dot" />
                      {resultFilter.trim()
                        ? `${displayedRows.length} / ${result.rows.length} ${
                            result.rows.length === 1 ? t('row', 'fila') : t('rows', 'filas')
                          }`
                        : `${result.rows.length} ${
                            result.rows.length === 1 ? t('row', 'fila') : t('rows', 'filas')
                          }`}
                    </span>
                    <span className="sql-stat-pill mono">{result.elapsedMs} ms</span>
                    {result.truncated && (
                      <span className="sql-stat-pill is-warn">
                        {t('Truncated', 'Truncado')}
                      </span>
                    )}
                    {editable && editingTable && (
                      <span
                        className="sql-stat-pill is-editable"
                        title={t('Primary key: {pk}', 'Clave primaria: {pk}', {
                          pk: editingTable.primaryKey.join(', '),
                        })}
                      >
                        <Icon name="key" width={11} height={11} />
                        <span>{editingTable.name}</span>
                      </span>
                    )}
                  </>
                )}
              </div>

              {result && result.columns.length > 0 && (
                <div className="sql-results-tools">
                  <div className="sql-results-search">
                    <Icon name="search" width={13} height={13} />
                    <input
                      value={resultFilter}
                      placeholder={t('Filter results…', 'Filtrar resultados…')}
                      onChange={(event) => setResultFilter(event.target.value)}
                    />
                    {resultFilter && (
                      <button
                        type="button"
                        className="sql-input-clear"
                        onClick={() => setResultFilter('')}
                        aria-label={t('Clear filter', 'Limpiar filtro')}
                      >
                        <Icon name="x" width={11} height={11} />
                      </button>
                    )}
                  </div>

                  <div className="sql-export-wrap" ref={exportMenuRef}>
                    <button
                      type="button"
                      className="btn btn-sm sql-tool-btn"
                      onClick={() => setExportOpen((open) => !open)}
                      disabled={displayedRows.length === 0}
                    >
                      <Icon name="download" width={13} height={13} />
                      <span>{t('Export', 'Exportar')}</span>
                    </button>
                    {exportOpen && (
                      <div className="sql-export-menu" role="menu">
                        <button type="button" role="menuitem" onClick={handleCopyJson}>
                          <Icon name="copy" width={13} height={13} />
                          <span>{t('Copy as JSON', 'Copiar como JSON')}</span>
                        </button>
                        <button type="button" role="menuitem" onClick={handleCopyCsv}>
                          <Icon name="copy" width={13} height={13} />
                          <span>{t('Copy as CSV', 'Copiar como CSV')}</span>
                        </button>
                        <button type="button" role="menuitem" onClick={handleDownloadCsv}>
                          <Icon name="download" width={13} height={13} />
                          <span>{t('Download CSV', 'Descargar CSV')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {running ? (
              <div className="sql-results-skeleton">
                <Skeleton lines={6} height={20} />
              </div>
            ) : result && result.columns.length > 0 ? (
              <div className="sql-grid-wrap">
                <table className="sql-grid">
                  <thead>
                    <tr>
                      <th className="sql-grid-num-head">#</th>
                      {result.columns.map((column) => {
                        const isPk = (editingTable?.primaryKey ?? []).includes(column);
                        const colType = columnTypesByName.get(column);
                        const isSorted = sort?.column === column;
                        return (
                          <th
                            key={column}
                            className={`sql-grid-th${isSorted ? ' is-sorted' : ''}`}
                            aria-sort={
                              isSorted
                                ? sort.direction === 'asc'
                                  ? 'ascending'
                                  : 'descending'
                                : 'none'
                            }
                          >
                            <button
                              type="button"
                              className="sql-grid-th-btn"
                              onClick={() => toggleSort(column)}
                              title={t('Sort by {column}', 'Ordenar por {column}', { column })}
                            >
                              <span className="sql-grid-th-top">
                                {isPk && (
                                  <Icon
                                    name="key"
                                    width={11}
                                    height={11}
                                    className="sql-pk-icon"
                                  />
                                )}
                                <span className="sql-grid-th-name">{column}</span>
                                {isSorted && (
                                  <Icon
                                    name={
                                      sort.direction === 'asc' ? 'chevron-up' : 'chevron-down'
                                    }
                                    width={12}
                                    height={12}
                                    className="sql-sort-icon"
                                  />
                                )}
                              </span>
                              {colType && (
                                <span className="sql-grid-th-type mono">
                                  {colType.toLowerCase()}
                                </span>
                              )}
                            </button>
                          </th>
                        );
                      })}
                      {editable && (
                        <th className="sql-grid-actions-head">
                          {t('Actions', 'Acciones')}
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedRows.map(({ row, originalIndex }) => {
                      const editing = editingRow?.index === originalIndex;
                      const isInspected = inspectedRow?.index === originalIndex;
                      return (
                        <tr
                          key={originalIndex}
                          className={`${editing ? 'is-editing' : ''}${
                            isInspected ? ' is-inspected' : ''
                          }`}
                        >
                          <td className="sql-grid-num">
                            <button
                              type="button"
                              className="sql-row-inspect-num"
                              title={t('Inspect row', 'Inspeccionar fila')}
                              onClick={() => setInspectedRow({ index: originalIndex })}
                            >
                              {originalIndex + 1}
                            </button>
                          </td>
                          {result.columns.map((column) => {
                            const value = row[column];
                            const masked = value === '[hidden]';
                            const isNull = value === null || value === undefined;
                            const isBool = typeof value === 'boolean';
                            const isNum = typeof value === 'number';
                            const isPk = (editingTable?.primaryKey ?? []).includes(column);

                            if (editing && !isPk && !masked) {
                              return (
                                <td key={column} className="mono sql-edit-cell">
                                  <span className="sql-cell-ghost" aria-hidden="true">
                                    {cellValue(value)}
                                  </span>
                                  <input
                                    className="sql-cell-input"
                                    value={editingRow?.draft[column] ?? ''}
                                    onChange={(event) =>
                                      setEditingRow((current) =>
                                        current
                                          ? {
                                              ...current,
                                              draft: {
                                                ...current.draft,
                                                [column]: event.target.value,
                                              },
                                            }
                                          : current,
                                      )
                                    }
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        void saveRow();
                                      } else if (event.key === 'Escape') {
                                        event.preventDefault();
                                        setEditingRow(null);
                                      }
                                    }}
                                  />
                                </td>
                              );
                            }

                            const text = cellValue(value);
                            return (
                              <td
                                key={column}
                                className={`sql-grid-cell${isNum ? ' is-num' : ''}${
                                  isPk ? ' is-pk' : ''
                                }`}
                                title={text}
                                onClick={() => {
                                  if (!editing) {
                                    setInspectedRow({
                                      index: originalIndex,
                                      focusColumn: column,
                                    });
                                  }
                                }}
                              >
                                {masked ? (
                                  <span className="sql-cell-pill is-hidden">
                                    <Icon name="lock" width={10} height={10} />
                                    <span>hidden</span>
                                  </span>
                                ) : isNull ? (
                                  <span className="sql-cell-pill is-null">NULL</span>
                                ) : isBool ? (
                                  <span
                                    className={`sql-cell-pill is-bool ${
                                      value ? 'is-true' : 'is-false'
                                    }`}
                                  >
                                    {String(value)}
                                  </span>
                                ) : (
                                  <span className="mono">{text}</span>
                                )}
                              </td>
                            );
                          })}
                          {editable && (
                            <td className="sql-grid-actions">
                              {editing ? (
                                <div className="sql-row-btn-group">
                                  <button
                                    className="btn btn-sm btn-primary"
                                    type="button"
                                    disabled={savingRow}
                                    onClick={() => void saveRow()}
                                  >
                                    {savingRow
                                      ? t('Saving…', 'Guardando…')
                                      : t('Save', 'Guardar')}
                                  </button>
                                  <button
                                    className="btn btn-sm"
                                    type="button"
                                    disabled={savingRow}
                                    onClick={() => setEditingRow(null)}
                                  >
                                    {t('Cancel', 'Cancelar')}
                                  </button>
                                </div>
                              ) : (
                                <div className="sql-row-btn-group">
                                  <button
                                    className="sql-row-icon-btn"
                                    type="button"
                                    disabled={editingRow !== null}
                                    title={t('Edit row', 'Editar fila')}
                                    aria-label={t('Edit row', 'Editar fila')}
                                    onClick={() => startRowEdit(originalIndex, row)}
                                  >
                                    <Icon name="edit" width={13} height={13} />
                                  </button>
                                  <button
                                    className="sql-row-icon-btn is-danger"
                                    type="button"
                                    disabled={editingRow !== null}
                                    title={t('Delete row', 'Eliminar fila')}
                                    aria-label={t('Delete row', 'Eliminar fila')}
                                    onClick={() => {
                                      setEditingRow(null);
                                      setDeleteInput('');
                                      setDeleteTarget({ index: originalIndex, row });
                                    }}
                                  >
                                    <Icon name="trash" width={13} height={13} />
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {result.rows.length === 0 ? (
                  <p className="sql-grid-empty">
                    {t('The query returned no rows.', 'La consulta no devolvió filas.')}
                  </p>
                ) : displayedRows.length === 0 ? (
                  <div className="sql-grid-empty">
                    <span>
                      {t(
                        'No rows match "{query}".',
                        'Ninguna fila coincide con "{query}".',
                        { query: resultFilter },
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setResultFilter('')}
                    >
                      {t('Clear filter', 'Limpiar filtro')}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="sql-results-empty">
                <EmptyState
                  icon="database"
                  title={t('Ready to query', 'Listo para consultar')}
                  description={t(
                    'Run a SELECT query with Ctrl+Enter or click any table in the Schema explorer.',
                    'Ejecuta una consulta SELECT con Ctrl+Enter o haz clic en una tabla del explorador de Esquema.',
                  )}
                />
              </div>
            )}
          </section>
        </div>
      </div>

      {inspectedRow && inspectedRowData && result && (
        <div className="drawer-backdrop" onClick={() => setInspectedRow(null)}>
          <aside
            className="drawer sql-inspector-drawer"
            onClick={(event) => event.stopPropagation()}
            aria-label={t('Row inspector', 'Inspector de fila')}
          >
            <header className="drawer-head">
              <div className="sql-inspector-head-title">
                <h2>
                  {t('Row #{n}', 'Fila #{n}', { n: inspectedRow.index + 1 })}
                </h2>
                <p className="muted mono">
                  {editingTable?.name ?? connectionLabel(selection)} ·{' '}
                  {result.columns.length}{' '}
                  {result.columns.length === 1
                    ? t('column', 'columna')
                    : t('columns', 'columnas')}
                </p>
              </div>
              <div className="sql-inspector-head-actions">
                <button
                  type="button"
                  className="btn btn-sm sql-tool-btn"
                  onClick={() =>
                    void copyText(JSON.stringify(inspectedRowData, null, 2), 'JSON')
                  }
                >
                  <Icon name="copy" width={12} height={12} />
                  <span>JSON</span>
                </button>
                {editable && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm sql-tool-btn"
                      onClick={() => startRowEdit(inspectedRow.index, inspectedRowData)}
                    >
                      <Icon name="edit" width={12} height={12} />
                      <span>{t('Edit', 'Editar')}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger sql-tool-btn"
                      onClick={() => {
                        setInspectedRow(null);
                        setDeleteInput('');
                        setDeleteTarget({
                          index: inspectedRow.index,
                          row: inspectedRowData,
                        });
                      }}
                    >
                      <Icon name="trash" width={12} height={12} />
                    </button>
                  </>
                )}
                <button
                  className="icon-btn"
                  type="button"
                  onClick={() => setInspectedRow(null)}
                  aria-label={t('Close', 'Cerrar')}
                >
                  <Icon name="x" width={14} height={14} />
                </button>
              </div>
            </header>

            <div className="sql-inspector-body">
              {result.columns.map((column) => {
                const raw = inspectedRowData[column];
                const isPk = (editingTable?.primaryKey ?? []).includes(column);
                const colType = columnTypesByName.get(column);
                const isNull = raw === null || raw === undefined;
                const isMasked = raw === '[hidden]';
                const formatted = tryPrettyValue(raw);
                const isFocused = inspectedRow.focusColumn === column;

                return (
                  <div
                    key={column}
                    className={`sql-inspector-field${isFocused ? ' is-focused' : ''}`}
                  >
                    <div className="sql-inspector-field-head">
                      <span className="sql-inspector-col">
                        {isPk && (
                          <Icon name="key" width={11} height={11} className="sql-pk-icon" />
                        )}
                        <strong className="mono">{column}</strong>
                        {colType && (
                          <span className="sql-inspector-type mono">
                            {colType.toLowerCase()}
                          </span>
                        )}
                        {formatted.isJson && (
                          <span className="sql-inspector-type mono">json</span>
                        )}
                      </span>
                      {!isMasked && !isNull && (
                        <button
                          type="button"
                          className="sql-inspector-copy"
                          title={t('Copy value', 'Copiar valor')}
                          onClick={() => void copyText(formatted.text, `"${column}"`)}
                        >
                          <Icon name="copy" width={12} height={12} />
                        </button>
                      )}
                    </div>
                    <div className="sql-inspector-value">
                      {isMasked ? (
                        <span className="sql-cell-pill is-hidden">
                          <Icon name="lock" width={10} height={10} />
                          <span>hidden</span>
                        </span>
                      ) : isNull ? (
                        <span className="sql-cell-pill is-null">NULL</span>
                      ) : (
                        <pre className="mono">{formatted.text}</pre>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {deleteTarget && editingTable && (
        <div
          className="drawer-backdrop"
          onClick={() => {
            if (!savingRow) setDeleteTarget(null);
          }}
        >
          <aside
            className="drawer confirm-dialog"
            onClick={(event) => event.stopPropagation()}
            aria-label={t('Confirm row delete', 'Confirmar eliminación de fila')}
          >
            <header className="drawer-head">
              <div>
                <h2>{t('Delete row', 'Eliminar fila')}</h2>
                <p className="muted mono">{editingTable.name}</p>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={savingRow}
                aria-label={t('Close', 'Cerrar')}
              >
                <Icon name="x" width={14} height={14} />
              </button>
            </header>

            <div className="confirm-body">
              <p>
                {t(
                  'This deletes the row permanently.',
                  'Esto elimina la fila de forma permanente.',
                )}
              </p>
              <p>
                {t('Type the key', 'Escribe la clave')}{' '}
                <code>{(editingTable.primaryKey ?? []).join(', ')}</code>{' '}
                {t('to confirm:', 'para confirmar:')}
              </p>
              <p className="mono strong confirm-key">{deleteKeyLabel}</p>
              <input
                className="confirm-input"
                autoFocus
                value={deleteInput}
                onChange={(event) => setDeleteInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && deleteInput.trim() === deleteKeyLabel) {
                    event.preventDefault();
                    void confirmDelete();
                  }
                }}
              />
            </div>

            <footer className="confirm-foot">
              <button
                className="btn"
                type="button"
                disabled={savingRow}
                onClick={() => setDeleteTarget(null)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button
                className="btn btn-danger-solid"
                type="button"
                disabled={savingRow || deleteInput.trim() !== deleteKeyLabel}
                onClick={() => void confirmDelete()}
              >
                {savingRow
                  ? t('Deleting…', 'Eliminando…')
                  : t('Delete row', 'Eliminar fila')}
              </button>
            </footer>
          </aside>
        </div>
      )}
    </div>
  );
}
