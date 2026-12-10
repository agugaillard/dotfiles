import { useEffect, useMemo, useState } from 'react';
import { profileStorageKey } from '../lib/profile';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import CodeEditor, { type SqlCompletionSchema } from '../CodeEditor';
import { format as formatSql } from 'sql-formatter';
import { useUI } from '../ui';
import { useI18n } from '../lib/i18n';
import { useSetViewContext } from '../lib/viewContext';
import {
  api,
  type DbConnection,
  type SavedSqlQuerySummary,
  type SqliteQueryResult,
  type SqliteTable,
  type SqlQueryFolder,
  type SqlSchema,
} from '../lib/api';

const DEFAULT_SQL = 'SELECT name, type FROM sqlite_master ORDER BY name;';
const LIMITS = [100, 200, 500, 1000];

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

  const [panelTab, setPanelTab] = useState<'queries' | 'schema'>('queries');
  const [treeFilter, setTreeFilter] = useState('');
  const [schemaFilter, setSchemaFilter] = useState('');
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());

  const [queries, setQueries] = useState<SavedSqlQuerySummary[]>([]);
  const [queryFolders, setQueryFolders] = useState<SqlQueryFolder[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [selectedQueryId, setSelectedQueryId] = useState<number | null>(null);
  const [queryName, setQueryName] = useState('');
  const [queryFolderId, setQueryFolderId] = useState<number | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(profileStorageKey('xj-sql-panel-collapsed')) === '1';
    } catch {
      return false;
    }
  });

  const [sql, setSql] = useState(DEFAULT_SQL);
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [editingTable, setEditingTable] = useState<SqliteTable | null>(null);
  const [editingRow, setEditingRow] = useState<{
    index: number;
    draft: Record<string, string>;
  } | null>(null);
  const [savingRow, setSavingRow] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    index: number;
    row: Record<string, unknown>;
  } | null>(null);
  const [deleteInput, setDeleteInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const selectedConnection = connections.find(
    (connection) => String(connection.id) === selection,
  );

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

  const buildConfigSchema = (info: Awaited<ReturnType<typeof api.sql.config>>): SqlSchema => ({
    kind: 'sqlite',
    label: t('Local configuration', 'Configuración local'),
    path: info.path,
    readOnly: true,
    tables: info.tables,
  });

  const execute = async (target: string, text: string, maxRows: number) => {
    if (target === 'config') return api.sql.query(text, maxRows);
    return api.sql.connectionQuery(Number(target), text, maxRows);
  };

  const loadSchemaOnly = async (key: string) => {
    setLoadingSchema(true);
    setSchemaError(null);
    setExpandedTables(new Set());
    try {
      if (key === 'config') {
        if (!configSchema) throw new Error(t('Could not read the local configuration.', 'No se pudo leer la configuración local.'));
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
      setSchemaError(err instanceof Error ? err.message : t('Could not read the schema', 'No se pudo leer el esquema'));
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
          try {
            const next = await api.sql.connectionSchema(Number(requestedConnId));
            if (!alive) return;
            setSelection(requestedConnId);
            setSchema(next);
          } catch (err) {
            if (!alive) return;
            setSelection('config');
            setSchema(local);
            setSchemaError(err instanceof Error ? err.message : t('Could not read the connection', 'No se pudo leer la conexión'));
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
        const first = config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
        if (first) {
          const initial = `SELECT * FROM ${quoteIdentifier(first.name, 'sqlite')} LIMIT 100;`;
          setSql(initial);
          setResult(await api.sql.query(initial, 200));
        }
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : t('Could not open the local database', 'No se pudo abrir la base de datos local'));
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
      localStorage.setItem(profileStorageKey('xj-sql-panel-collapsed'), panelCollapsed ? '1' : '0');
    } catch {
      // no localStorage
    }
  }, [panelCollapsed]);

  const formatQuery = () => {
    if (!sql.trim()) return;
    const dialect =
      schema?.kind === 'mysql' ? 'mysql' : schema?.kind === 'postgres' ? 'postgresql' : 'sqlite';
    try {
      setSql(formatSql(sql, { language: dialect }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not format the query', 'No se pudo formatear la consulta'));
    }
  };

  const run = async (text = sql, table: SqliteTable | null = null) => {
    setRunning(true);
    setError(null);
    setEditingRow(null);
    setDeleteTarget(null);
    try {
      const next = await execute(selection, text, limit);
      setResult(next);
      const primaryKey = table?.primaryKey ?? [];
      setEditingTable(
        table && table.type === 'table' && primaryKey.length > 0 ? table : null,
      );
    } catch (err) {
      setResult(null);
      setEditingTable(null);
      setError(err instanceof Error ? err.message : t('Could not run the query', 'No se pudo ejecutar la consulta'));
    } finally {
      setRunning(false);
    }
  };

  const openTable = (table: SqliteTable) => {
    if (!schema) return;
    const next = `SELECT * FROM ${quoteIdentifier(table.name, schema.kind)} LIMIT 100;`;
    setSql(next);
    void run(next, table);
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

  const rowKey = (row: Record<string, unknown>): Record<string, unknown> => {
    const key: Record<string, unknown> = {};
    for (const pk of editingTable?.primaryKey ?? []) key[pk] = row[pk];
    return key;
  };

  const startRowEdit = (index: number, row: Record<string, unknown>) => {
    if (!editingTable) return;
    const draft: Record<string, string> = {};
    for (const column of result?.columns ?? []) {
      if (editingTable.primaryKey.includes(column)) continue;
      if (row[column] === '[hidden]') continue;
      draft[column] = cellValue(row[column]);
    }
    setDeleteTarget(null);
    setEditingRow({ index, draft });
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
        setError(t('No row matched that primary key.', 'Ninguna fila coincidió con esa clave primaria.'));
        return;
      }
      setResult({
        ...result,
        rows: result.rows.map((item, index) =>
          index === editingRow.index ? { ...item, ...changes } : item,
        ),
      });
      setEditingRow(null);
      ui.toast(t('Row saved in {name}', 'Fila guardada en {name}', { name: editingTable.name }), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not update the row', 'No se pudo actualizar la fila'));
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
        setError(t('No row matched that primary key.', 'Ninguna fila coincidió con esa clave primaria.'));
        return;
      }
      setResult((current) =>
        current
          ? { ...current, rows: current.rows.filter((_, index) => index !== deleteTarget.index) }
          : current,
      );
      setDeleteTarget(null);
      setDeleteInput('');
      ui.toast(t('Row deleted from {name}', 'Fila eliminada de {name}', { name: editingTable.name }), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not delete the row', 'No se pudo eliminar la fila'));
    } finally {
      setSavingRow(false);
    }
  };

  const copyColumnName = async (columnName: string) => {
    try {
      await navigator.clipboard.writeText(columnName);
      ui.toast(t('Copied "{name}"', 'Se copió "{name}"', { name: columnName }), 'ok');
    } catch {
      // clipboard unavailable
    }
  };

  const sqlCompletionSchema = useMemo<SqlCompletionSchema | null>(
    () => (schema ? { dialect: schema.kind, tables: schema.tables } : null),
    [schema],
  );

  const selectConnection = async (value: string) => {
    if (value === selection) return;
    setResult(null);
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
      setError(null);
      const exists =
        detail.connectionKey === 'config' ||
        connections.some((connection) => String(connection.id) === detail.connectionKey);
      await loadSchemaOnly(exists ? detail.connectionKey : 'config');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not open the query', 'No se pudo abrir la consulta'));
    }
  };

  const newQuery = () => {
    setSelectedQueryId(null);
    setQueryName('');
    setQueryFolderId(activeFolderId);
    setSql('');
    setResult(null);
    setError(null);
  };

  const saveQuery = async () => {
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
      setError(err instanceof Error ? err.message : t('Could not save the query', 'No se pudo guardar la consulta'));
    }
  };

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
      setError(err instanceof Error ? err.message : t('Could not duplicate the query', 'No se pudo duplicar la consulta'));
    }
  };

  const removeQuery = async (query: SavedSqlQuerySummary) => {
    const ok = await ui.confirm({
      title: t('Delete query', 'Eliminar consulta'),
      message: t('Delete "{name}"? This cannot be undone.', '¿Eliminar "{name}"? Esta acción no se puede deshacer.', {
        name: query.name,
      }),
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
      setError(err instanceof Error ? err.message : t('Could not delete the query', 'No se pudo eliminar la consulta'));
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
      ui.toast(t('Folder "{name}" created', 'Carpeta "{name}" creada', { name: folder.name }), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not create the folder', 'No se pudo crear la carpeta'));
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
      setError(err instanceof Error ? err.message : t('Could not rename the folder', 'No se pudo renombrar la carpeta'));
    }
  };

  const duplicateFolder = async (folder: SqlQueryFolder) => {
    try {
      const copy = await api.sql.folders.duplicate(folder.id);
      setActiveFolderId(copy.id);
      await refreshLists();
      ui.toast(t('Folder duplicated', 'Carpeta duplicada'), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not duplicate the folder', 'No se pudo duplicar la carpeta'));
    }
  };

  const removeFolder = async (folder: SqlQueryFolder) => {
    const ok = await ui.confirm({
      title: t('Delete folder', 'Eliminar carpeta'),
      message: t('Delete "{name}" and all its saved queries?', '¿Eliminar "{name}" y todas sus consultas guardadas?', {
        name: folder.name,
      }),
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
      setError(err instanceof Error ? err.message : t('Could not delete the folder', 'No se pudo eliminar la carpeta'));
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

  const connectionLabel = (key: string) => {
    if (key === 'config') return t('Local configuration', 'Configuración local');
    return (
      connections.find((connection) => String(connection.id) === key)?.name ??
      t('Deleted connection', 'Conexión eliminada')
    );
  };

  const normalizedFilter = treeFilter.trim().toLowerCase();
  const filteredQueries = useMemo(() => {
    if (!normalizedFilter) return queries;
    return queries.filter((q) =>
      `${q.name} ${connectionLabel(q.connectionKey)}`.toLowerCase().includes(normalizedFilter),
    );
  }, [queries, normalizedFilter, connections]);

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

  const queryItem = (query: SavedSqlQuerySummary, depth: number) => (
    <div key={query.id} className={`http-saved${query.id === selectedQueryId ? ' is-active' : ''}`}>
      <button
        className="http-saved-main"
        type="button"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => void loadSavedQuery(query.id)}
      >
        <span className="http-saved-text">
          <strong>{query.name}</strong>
          <small>{connectionLabel(query.connectionKey)}</small>
        </span>
      </button>
      <button
        className="http-saved-duplicate"
        type="button"
        title={t('Duplicate query', 'Duplicar consulta')}
        onClick={() => void duplicateQuery(query)}
      >
        <Icon name="copy" width={13} height={13} />
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title={t('Delete query', 'Eliminar consulta')}
        onClick={() => void removeQuery(query)}
      >
        <Icon name="x" width={13} height={13} />
      </button>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {queryFolders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id}>
              <div
                className={`http-folder-row${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 4 + depth * 14 }}
              >
                <button
                  className="http-folder-toggle"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={isExpanded ? t('Collapse folder', 'Contraer carpeta') : t('Expand folder', 'Expandir carpeta')}
                >
                  <Icon name={isExpanded ? 'chevron-down' : 'chevron-right'} width={12} height={12} />
                </button>
                <button
                  className="http-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <Icon name="folder" width={14} height={14} />
                  <span>{folder.name}</span>
                </button>
                <span className="http-folder-actions">
                  <button type="button" title={t('New subfolder', 'Nueva subcarpeta')} onClick={() => void createFolder(folder.id)}>
                    <Icon name="plus" width={12} height={12} />
                  </button>
                  <button type="button" title={t('Duplicate', 'Duplicar')} onClick={() => void duplicateFolder(folder)}>
                    <Icon name="copy" width={12} height={12} />
                  </button>
                  <button type="button" title={t('Rename', 'Renombrar')} onClick={() => void renameFolder(folder)}>
                    <Icon name="edit" width={12} height={12} />
                  </button>
                  <button type="button" title={t('Delete', 'Eliminar')} onClick={() => void removeFolder(folder)}>
                    <Icon name="x" width={12} height={12} />
                  </button>
                </span>
              </div>
              {isExpanded && renderTree(folder.id, depth + 1)}
            </div>
          );
        })}
      {queries.filter((query) => query.folderId === parentId).map((query) => queryItem(query, depth))}
    </>
  );

  return (
    <>

      <div className={`http-layout${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="http-list">
            <div className="panel-tabs">
              <button
                type="button"
                className={`panel-tab${panelTab === 'queries' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('queries')}
              >
                {t('Queries', 'Consultas')} <span className="tab-count">{queries.length}</span>
              </button>
              <button
                type="button"
                className={`panel-tab${panelTab === 'schema' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('schema')}
              >
                {t('Schema', 'Esquema')} <span className="tab-count">{schema?.tables.length ?? 0}</span>
              </button>
            </div>

            {panelTab === 'queries' ? (
              <>
                <div className="http-list-head">
                  <button className="btn btn-sm" type="button" onClick={newQuery}>
                    + {t('Query', 'Consulta')}
                  </button>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => void createFolder(activeFolderId)}
                  >
                    + {t('Folder', 'Carpeta')}
                  </button>
                </div>
                <div className="tree-filter-wrap">
                  <Icon name="search" width={13} height={13} className="tree-filter-icon" />
                  <input
                    className="tree-filter-input"
                    value={treeFilter}
                    placeholder={t('Filter queries…', 'Filtrar consultas…')}
                    onChange={(event) => setTreeFilter(event.target.value)}
                  />
                </div>
                <div className="http-saved-list">
                  {normalizedFilter ? (
                    filteredQueries.length > 0 ? (
                      filteredQueries.map((query) => queryItem(query, 0))
                    ) : (
                      <p className="http-empty">{t('No matching queries.', 'No hay consultas coincidentes.')}</p>
                    )
                  ) : (
                    <>
                      {renderTree(null, 0)}
                      {queries.length === 0 && queryFolders.length === 0 && (
                        <p className="http-empty">{t('No saved queries.', 'No hay consultas guardadas.')}</p>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="tree-filter-wrap">
                  <Icon name="search" width={13} height={13} className="tree-filter-icon" />
                  <input
                    className="tree-filter-input"
                    value={schemaFilter}
                    placeholder={t('Filter tables or columns…', 'Filtrar tablas o columnas…')}
                    onChange={(event) => setSchemaFilter(event.target.value)}
                  />
                </div>
                <div className="http-saved-list schema-browser-list">
                  {loadingSchema ? (
                    <div className="schema-loading-pad">
                      <Skeleton lines={5} height={16} />
                    </div>
                  ) : filteredTables.length === 0 ? (
                    <p className="http-empty">
                      {schema?.tables.length === 0
                        ? t('No visible tables.', 'No hay tablas visibles.')
                        : t('No matching tables.', 'No hay tablas coincidentes.')}
                    </p>
                  ) : (
                    filteredTables.map((table) => {
                      const isExpanded =
                        expandedTables.has(table.name) || schemaFilter.trim().length > 0;
                      return (
                        <div key={table.name} className="schema-table-group">
                          <div className="schema-table-row">
                            <button
                              type="button"
                              className="http-folder-toggle"
                              onClick={() => toggleTable(table.name)}
                              aria-label={isExpanded ? t('Collapse columns', 'Contraer columnas') : t('Expand columns', 'Expandir columnas')}
                            >
                              <Icon
                                name={isExpanded ? 'chevron-down' : 'chevron-right'}
                                width={12}
                                height={12}
                              />
                            </button>
                            <button
                              type="button"
                              className="schema-table-btn"
                              title={t('Run SELECT * FROM {table}', 'Ejecutar SELECT * FROM {table}', {
                                table: table.name,
                              })}
                              onClick={() => openTable(table)}
                            >
                              <Icon name="table" width={13} height={13} />
                              <span className="schema-table-name">{table.name}</span>
                              {table.rows !== null && (
                                <span className="sql-table-count">{table.rows}</span>
                              )}
                            </button>
                          </div>
                          {isExpanded && (
                            <div className="schema-columns">
                              {table.columns.map((column) => (
                                <button
                                  key={column.name}
                                  type="button"
                                  className="schema-column-row"
                                  title={t('Click to copy column name', 'Haz clic para copiar el nombre de la columna')}
                                  onClick={() => void copyColumnName(column.name)}
                                >
                                  <span className="mono">{column.name}</span>
                                  <span className="schema-column-type">{column.type}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </aside>
        )}

        <div className="http-main">
          <section className="sql-editor-block">
            <div className="sql-connection-bar">
              <select
                className="sql-connection-inline"
                aria-label={t('SQL connection', 'Conexión SQL')}
                value={selection}
                disabled={loadingSchema}
                onChange={(event) => void selectConnection(event.target.value)}
              >
                <option value="config">{t('Local configuration (SQLite)', 'Configuración local (SQLite)')}</option>
                {connections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} · {connection.driver}
                  </option>
                ))}
              </select>
              <span className="sql-connection-detail">
                {schema
                  ? t(
                      '{count} {tables} · {path}',
                      '{count} {tables} · {path}',
                      {
                        count: schema.tables.length,
                        tables:
                          schema.tables.length === 1
                            ? t('table', 'tabla')
                            : t('tables', 'tablas'),
                        path: schema.path ?? schema.label,
                      },
                    )
                  : loadingSchema
                    ? t('Reading schema…', 'Leyendo el esquema…')
                    : t('Not connected', 'Sin conexión')}
              </span>
              <div className="sql-editor-tools">
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => {
                    setPanelCollapsed(false);
                    setPanelTab('schema');
                  }}
                >
                  {t('Browse schema', 'Explorar esquema')}
                </button>
                <Link className="btn btn-sm" to="/settings">
                  {t('Connections', 'Conexiones')}
                </Link>
              </div>
            </div>

            {schemaError && <div className="alert mt">{schemaError}</div>}

            <div className="sql-save-row mt">
              <input
                className="http-name"
                value={queryName}
                maxLength={200}
                placeholder={t('Query name to save', 'Nombre de la consulta a guardar')}
                onChange={(event) => setQueryName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={queryFolderId ?? ''}
                title={t('Folder', 'Carpeta')}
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
              <button className="btn btn-sm" type="button" onClick={formatQuery}>
                {t('Format', 'Formatear')}
              </button>
              <button className="btn btn-sm" type="button" onClick={() => void saveQuery()}>
                {selectedQueryId ? t('Save changes', 'Guardar cambios') : t('Save', 'Guardar')}
              </button>
            </div>

            <CodeEditor
              language="sql"
              sqlSchema={sqlCompletionSchema}
              value={sql}
              onChange={setSql}
              onRun={() => void run()}
              placeholderText="SELECT * FROM table LIMIT 100;"
            />
            <div className="sql-actions">
              <span className="sql-hint sql-actions-hint">
                {t('Ctrl+Space autocomplete · Ctrl+Enter to run', 'Ctrl+Space autocompletar · Ctrl+Enter para ejecutar')}
              </span>
              <div className="sql-actions-right">
                <label className="field sql-limit">
                  <select
                    aria-label={t('Row limit', 'Límite de filas')}
                    value={limit}
                    onChange={(event) => setLimit(Number(event.target.value))}
                  >
                    {LIMITS.map((value) => (
                      <option key={value} value={value}>
                        {t('{count} rows', '{count} filas', { count: value })}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => void run()}
                  disabled={running}
                >
                  {running ? t('Running…', 'Ejecutando…') : t('Run', 'Ejecutar')}
                </button>
              </div>
            </div>
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="sql-result">
            <div className="sql-result-head">
              <h2>{t('Result', 'Resultado')}</h2>
              {result && (
                <span className="sql-hint">
                  {t('{count} {rows} · {ms} ms', '{count} {rows} · {ms} ms', {
                    count: result.rows.length,
                    rows: result.rows.length === 1 ? t('row', 'fila') : t('rows', 'filas'),
                    ms: result.elapsedMs,
                  })}
                  {editable && (
                    <span className="sql-editable-hint">
                      {' '}
                      ·{' '}
                      {t('editable: {name} (pk: {pk})', 'editable: {name} (pk: {pk})', {
                        name: editingTable?.name ?? '',
                        pk: (editingTable?.primaryKey ?? []).join(', '),
                      })}
                    </span>
                  )}
                  {result.truncated ? ` ${t('· truncated', '· truncado')}` : ''}
                </span>
              )}
            </div>

            {running ? (
              <div className="card">
                <Skeleton lines={5} height={18} />
              </div>
            ) : result && result.columns.length > 0 ? (
              <div className="table-wrap sql-result-table">
                <table className="table">
                  <thead>
                    <tr>
                      {result.columns.map((column) => (
                        <th key={column}>{column}</th>
                      ))}
                      {editable && <th className="sql-actions-head" />}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, index) => {
                      const editing = editingRow?.index === index;
                      return (
                        <tr key={index} className={editing ? 'sql-row-editing' : undefined}>
                          {result.columns.map((column) => {
                            const value = row[column];
                            const masked = value === '[hidden]';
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

                            return (
                              <td
                                key={column}
                                className={
                                  masked || value === null ? 'sql-null' : 'mono'
                                }
                                title={cellValue(value)}
                              >
                                {cellValue(value)}
                              </td>
                            );
                          })}
                          {editable && (
                            <td className="sql-actions-cell">
                              {editing ? (
                                <>
                                  <button
                                    className="btn btn-sm btn-primary"
                                    type="button"
                                    disabled={savingRow}
                                    onClick={() => void saveRow()}
                                  >
                                    {savingRow ? t('Saving…', 'Guardando…') : t('Save', 'Guardar')}
                                  </button>
                                  <button
                                    className="btn btn-sm"
                                    type="button"
                                    disabled={savingRow}
                                    onClick={() => setEditingRow(null)}
                                  >
                                    {t('Cancel', 'Cancelar')}
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    className="btn btn-sm"
                                    type="button"
                                    disabled={editingRow !== null}
                                    onClick={() => startRowEdit(index, row)}
                                  >
                                    {t('Edit', 'Editar')}
                                  </button>
                                  <button
                                    className="btn btn-sm btn-danger"
                                    type="button"
                                    disabled={editingRow !== null}
                                    onClick={() => {
                                      setEditingRow(null);
                                      setDeleteInput('');
                                      setDeleteTarget({ index, row });
                                    }}
                                  >
                                    {t('Delete', 'Eliminar')}
                                  </button>
                                </>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {result.rows.length === 0 && (
                  <p className="table-empty">{t('The query returned no rows.', 'La consulta no devolvió filas.')}</p>
                )}
              </div>
            ) : (
              <EmptyState
                icon="database"
                title={t('No query results yet', 'Aún no hay resultados de consulta')}
                description={t(
                  'Write a SELECT query or open the Schema tab on the left to browse tables.',
                  'Escribe una consulta SELECT o abre la pestaña Esquema a la izquierda para explorar las tablas.',
                )}
              />
            )}
          </section>

          <p className="terminal-hint">
            {t(
              'Queries run read-only. Opening a table with a primary key adds Edit and Delete actions to each row; deleting asks you to type the row key first. Sensitive columns in the configuration file are shown as',
              'Las consultas se ejecutan en solo lectura. Abrir una tabla con clave primaria añade las acciones Editar y Eliminar a cada fila; al eliminar se te pide escribir la clave de la fila primero. Las columnas sensibles del archivo de configuración se muestran como',
            )}{' '}
            <code>[hidden]</code>
            {t('. Manage connections in', '. Gestiona las conexiones en')}{' '}
            <Link className="inline-link" to="/settings">
              {t('Settings', 'Configuración')}
            </Link>
            .
          </p>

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
                    ✕
                  </button>
                </header>

                <div className="confirm-body">
                  <p>{t('This deletes the row permanently.', 'Esto elimina la fila de forma permanente.')}</p>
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
                    {savingRow ? t('Deleting…', 'Eliminando…') : t('Delete row', 'Eliminar fila')}
                  </button>
                </footer>
              </aside>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
