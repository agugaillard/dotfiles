import { useEffect, useMemo, useState } from 'react';
import { profileStorageKey } from '../lib/profile';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import CodeEditor, { type SqlCompletionSchema } from '../CodeEditor';
import { format as formatSql } from 'sql-formatter';
import { useUI } from '../ui';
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
  const [editCell, setEditCell] = useState<{ row: number; column: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [savingCell, setSavingCell] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const buildConfigSchema = (info: Awaited<ReturnType<typeof api.sql.config>>): SqlSchema => ({
    kind: 'sqlite',
    label: 'Local configuration',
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
        if (!configSchema) throw new Error('Could not read the local configuration.');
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
      setSchemaError(err instanceof Error ? err.message : 'Could not read the schema');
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
                err instanceof Error ? err.message : 'Could not read the saved connection',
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
            setSchemaError(err instanceof Error ? err.message : 'Could not read the connection');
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
          setError(err instanceof Error ? err.message : 'Could not open the local database');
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
      setError(err instanceof Error ? err.message : 'Could not format the query');
    }
  };

  const run = async (text = sql, table: SqliteTable | null = null) => {
    setRunning(true);
    setError(null);
    setEditCell(null);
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
      setError(err instanceof Error ? err.message : 'Could not run the query');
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

  const editable =
    Boolean(editingTable && result) &&
    (editingTable?.primaryKey ?? []).every((column) => result?.columns.includes(column) ?? false);

  const commitCell = async (rowIndex: number, column: string, original: unknown) => {
    if (!editingTable || !result) return;
    const text = draft;
    setEditCell(null);
    const unchanged = text === cellValue(original);
    if (unchanged) return;

    const key: Record<string, unknown> = {};
    for (const pk of editingTable.primaryKey ?? []) key[pk] = result.rows[rowIndex]?.[pk];

    let value: unknown = text === '' ? null : text;
    if (text !== '' && typeof original === 'number' && Number.isFinite(Number(text))) {
      value = Number(text);
    }

    setSavingCell(true);
    setError(null);
    try {
      const { updated } =
        selection === 'config'
          ? await api.sql.updateConfigRow(editingTable.name, key, { [column]: value })
          : await api.sql.updateRow(Number(selection), editingTable.name, key, {
              [column]: value,
            });
      if (updated === 0) {
        setError('No row matched that primary key.');
        return;
      }
      setResult({
        ...result,
        rows: result.rows.map((row, index) =>
          index === rowIndex ? { ...row, [column]: value } : row,
        ),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the row');
    } finally {
      setSavingCell(false);
    }
  };

  const copyColumnName = async (columnName: string) => {
    try {
      await navigator.clipboard.writeText(columnName);
      ui.toast(`Copied "${columnName}"`, 'ok');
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
      setError(err instanceof Error ? err.message : 'Could not open the query');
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
      setError('Write a query before saving.');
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
      ui.toast('Query saved', 'ok');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the query');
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
      ui.toast('Query duplicated', 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the query');
    }
  };

  const removeQuery = async (query: SavedSqlQuerySummary) => {
    const ok = await ui.confirm({
      title: 'Delete query',
      message: `Delete "${query.name}"? This cannot be undone.`,
      confirmLabel: 'Delete',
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
      ui.toast('Query deleted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the query');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const name = await ui.prompt({
      title: parentId ? 'New subfolder' : 'New folder',
      label: 'Folder name',
      placeholder: 'Analytics',
      confirmLabel: 'Create',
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
      ui.toast(`Folder "${folder.name}" created`, 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the folder');
    }
  };

  const renameFolder = async (folder: SqlQueryFolder) => {
    const name = await ui.prompt({
      title: 'Rename folder',
      label: 'New name',
      initialValue: folder.name,
      confirmLabel: 'Rename',
    });
    if (!name || name === folder.name) return;
    try {
      const updated = await api.sql.folders.update(folder.id, name);
      setQueryFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
      ui.toast('Folder renamed', 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the folder');
    }
  };

  const duplicateFolder = async (folder: SqlQueryFolder) => {
    try {
      const copy = await api.sql.folders.duplicate(folder.id);
      setActiveFolderId(copy.id);
      await refreshLists();
      ui.toast('Folder duplicated', 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the folder');
    }
  };

  const removeFolder = async (folder: SqlQueryFolder) => {
    const ok = await ui.confirm({
      title: 'Delete folder',
      message: `Delete "${folder.name}" and all its saved queries?`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.sql.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedQueryId && !list.some((item) => item.id === selectedQueryId)) newQuery();
      ui.toast('Folder deleted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the folder');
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
    if (key === 'config') return 'Local configuration';
    return connections.find((connection) => String(connection.id) === key)?.name ?? 'Deleted connection';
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
        title="Duplicate query"
        onClick={() => void duplicateQuery(query)}
      >
        <Icon name="copy" width={13} height={13} />
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Delete query"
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
                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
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
                  <button type="button" title="New subfolder" onClick={() => void createFolder(folder.id)}>
                    <Icon name="plus" width={12} height={12} />
                  </button>
                  <button type="button" title="Duplicate" onClick={() => void duplicateFolder(folder)}>
                    <Icon name="copy" width={12} height={12} />
                  </button>
                  <button type="button" title="Rename" onClick={() => void renameFolder(folder)}>
                    <Icon name="edit" width={12} height={12} />
                  </button>
                  <button type="button" title="Delete" onClick={() => void removeFolder(folder)}>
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
      <PageHeader
        icon="database"
        title="SQL"
        subtitle="Read-only queries with schema-aware autocompletion."
        actions={
          <button
            className="btn"
            type="button"
            onClick={() => setPanelCollapsed((value) => !value)}
          >
            {panelCollapsed ? 'Show panel' : 'Hide panel'}
          </button>
        }
      />

      <div className={`http-layout${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="http-list">
            <div className="panel-tabs">
              <button
                type="button"
                className={`panel-tab${panelTab === 'queries' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('queries')}
              >
                Queries <span className="tab-count">{queries.length}</span>
              </button>
              <button
                type="button"
                className={`panel-tab${panelTab === 'schema' ? ' is-active' : ''}`}
                onClick={() => setPanelTab('schema')}
              >
                Schema <span className="tab-count">{schema?.tables.length ?? 0}</span>
              </button>
            </div>

            {panelTab === 'queries' ? (
              <>
                <div className="http-list-head">
                  <button className="btn btn-sm" type="button" onClick={newQuery}>
                    + Query
                  </button>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => void createFolder(activeFolderId)}
                  >
                    + Folder
                  </button>
                </div>
                <div className="tree-filter-wrap">
                  <Icon name="search" width={13} height={13} className="tree-filter-icon" />
                  <input
                    className="tree-filter-input"
                    value={treeFilter}
                    placeholder="Filter queries…"
                    onChange={(event) => setTreeFilter(event.target.value)}
                  />
                </div>
                <div className="http-saved-list">
                  {normalizedFilter ? (
                    filteredQueries.length > 0 ? (
                      filteredQueries.map((query) => queryItem(query, 0))
                    ) : (
                      <p className="http-empty">No matching queries.</p>
                    )
                  ) : (
                    <>
                      {renderTree(null, 0)}
                      {queries.length === 0 && queryFolders.length === 0 && (
                        <p className="http-empty">No saved queries.</p>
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
                    placeholder="Filter tables or columns…"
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
                      {schema?.tables.length === 0 ? 'No visible tables.' : 'No matching tables.'}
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
                              aria-label={isExpanded ? 'Collapse columns' : 'Expand columns'}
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
                              title={`Run SELECT * FROM ${table.name}`}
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
                                  title="Click to copy column name"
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
                aria-label="SQL connection"
                value={selection}
                disabled={loadingSchema}
                onChange={(event) => void selectConnection(event.target.value)}
              >
                <option value="config">Local configuration (SQLite)</option>
                {connections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} · {connection.driver}
                  </option>
                ))}
              </select>
              <span className="sql-connection-detail">
                {schema
                  ? `${schema.tables.length} table(s) · ${schema.path ?? schema.label}`
                  : loadingSchema
                    ? 'Reading schema…'
                    : 'Not connected'}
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
                  Browse schema
                </button>
                <Link className="btn btn-sm" to="/settings">
                  Connections
                </Link>
              </div>
            </div>

            {schemaError && <div className="alert mt">{schemaError}</div>}

            <div className="sql-save-row mt">
              <input
                className="http-name"
                value={queryName}
                maxLength={200}
                placeholder="Query name to save"
                onChange={(event) => setQueryName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={queryFolderId ?? ''}
                title="Folder"
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setQueryFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">No folder</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
              <button className="btn btn-sm" type="button" onClick={formatQuery}>
                Format
              </button>
              <button className="btn btn-sm" type="button" onClick={() => void saveQuery()}>
                {selectedQueryId ? 'Save changes' : 'Save'}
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
                Ctrl+Space autocomplete · Ctrl+Enter to run
              </span>
              <div className="sql-actions-right">
                <label className="field sql-limit">
                  <select
                    aria-label="Row limit"
                    value={limit}
                    onChange={(event) => setLimit(Number(event.target.value))}
                  >
                    {LIMITS.map((value) => (
                      <option key={value} value={value}>
                        {value} rows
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
                  {running ? 'Running…' : 'Run'}
                </button>
              </div>
            </div>
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="sql-result">
            <div className="sql-result-head">
              <h2>Result</h2>
              {result && (
                <span className="sql-hint">
                  {result.rows.length} row(s) · {result.elapsedMs} ms
                  {editable && (
                    <span className="sql-editable-hint">
                      {' '}
                      · editable: {editingTable?.name} (pk: {(editingTable?.primaryKey ?? []).join(', ')})
                    </span>
                  )}
                  {result.truncated ? ' · truncated' : ''}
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
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, index) => (
                      <tr key={index}>
                        {result.columns.map((column) => {
                          const value = row[column];
                          const masked = value === '[hidden]';
                          const isPk = (editingTable?.primaryKey ?? []).includes(column);
                          const canEdit = editable && !isPk && !masked && !savingCell;
                          const editing = editCell?.row === index && editCell.column === column;

                          if (editing) {
                            return (
                              <td key={column} className="sql-edit-cell">
                                <input
                                  className="sql-cell-input"
                                  value={draft}
                                  autoFocus
                                  onChange={(event) => setDraft(event.target.value)}
                                  onBlur={() => void commitCell(index, column, value)}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.preventDefault();
                                      void commitCell(index, column, value);
                                    } else if (event.key === 'Escape') {
                                      event.preventDefault();
                                      setEditCell(null);
                                    }
                                  }}
                                />
                              </td>
                            );
                          }

                          return (
                            <td
                              key={column}
                              className={`${masked || value === null ? 'sql-null' : 'mono'}${
                                canEdit ? ' is-editable' : ''
                              }`}
                              title={canEdit ? 'Click to edit' : cellValue(value)}
                              onClick={() => {
                                if (!canEdit) return;
                                setDraft(cellValue(value));
                                setEditCell({ row: index, column });
                              }}
                            >
                              {cellValue(value)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.rows.length === 0 && (
                  <p className="table-empty">The query returned no rows.</p>
                )}
              </div>
            ) : (
              <EmptyState
                icon="database"
                title="No query results yet"
                description="Write a SELECT query or open the Schema tab on the left to browse tables."
              />
            )}
          </section>

          <p className="terminal-hint">
            Queries run read-only. Opening a table with a primary key lets you click a cell to
            edit that row in place. Sensitive columns in the configuration file are shown as{' '}
            <code>[hidden]</code>. Manage connections in{' '}
            <Link className="inline-link" to="/settings">
              Settings
            </Link>
            .
          </p>
        </div>
      </div>
    </>
  );
}
