import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components';
import { format as formatSql } from 'sql-formatter';
import CodeEditor from '../CodeEditor';
import {
  api,
  type DbConnection,
  type SqliteQueryResult,
  type SqliteTable,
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
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [configSchema, setConfigSchema] = useState<SqlSchema | null>(null);
  const [selection, setSelection] = useState('config');
  const [schema, setSchema] = useState<SqlSchema | null>(null);
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [sql, setSql] = useState(DEFAULT_SQL);
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const execute = async (target: string, text: string, maxRows: number) => {
    if (target === 'config') return api.sql.query(text, maxRows);
    return api.sql.connectionQuery(Number(target), text, maxRows);
  };

  const loadInitial = async () => {
    try {
      const [config, list] = await Promise.all([
        api.sql.config(),
        api.settings.connections.list(),
      ]);

      const local: SqlSchema = {
        kind: 'sqlite',
        label: 'Configuración local',
        path: config.path,
        readOnly: true,
        tables: config.tables,
      };

      setConnections(list);
      setConfigSchema(local);
      setSchema(local);
      setLoadingSchema(false);

      const first = config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
      if (first) {
        const initial = `SELECT * FROM ${quoteIdentifier(first.name, 'sqlite')} LIMIT 100;`;
        setSql(initial);
        setResult(await api.sql.query(initial, 200));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude abrir la base local');
      setLoadingSchema(false);
    }
  };

  useEffect(() => {
    void loadInitial();
  }, []);

  const selectConnection = async (value: string) => {
    if (value === selection) return;
    setSelection(value);
    setSchema(null);
    setResult(null);
    setError(null);
    setSchemaError(null);
    setLoadingSchema(true);

    let next: SqlSchema | null = null;
    try {
      if (value === 'config') {
        next = configSchema;
        if (!next) {
          const info = await api.sql.config();
          next = {
            kind: 'sqlite',
            label: 'Configuración local',
            path: info.path,
            readOnly: true,
            tables: info.tables,
          };
          setConfigSchema(next);
        }
      } else {
        next = await api.sql.connectionSchema(Number(value));
      }
      setSchema(next);

      const first = next?.tables[0];
      if (first && next) {
        const initial = `SELECT * FROM ${quoteIdentifier(first.name, next.kind)} LIMIT 100;`;
        setSql(initial);
        try {
          setResult(await execute(value, initial, limit));
        } catch (err) {
          setResult(null);
          setError(err instanceof Error ? err.message : 'No pude ejecutar la query inicial');
        }
      } else {
        setSql('');
      }
    } catch (err) {
      setSchema(null);
      setSchemaError(err instanceof Error ? err.message : 'No pude leer el esquema');
    } finally {
      setLoadingSchema(false);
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
      setError(err instanceof Error ? err.message : 'No pude formatear la query');
    }
  };

  const run = async (text = sql) => {
    setRunning(true);
    setError(null);
    try {
      const data = await execute(selection, text, limit);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'No pude ejecutar la query');
    } finally {
      setRunning(false);
    }
  };

  const openTable = (table: SqliteTable) => {
    if (!schema) return;
    const next = `SELECT * FROM ${quoteIdentifier(table.name, schema.kind)} LIMIT 100;`;
    setSql(next);
    void run(next);
  };

  return (
    <div className="sql-page">
      <PageHeader
        icon="database"
        title="SQL"
        subtitle="Consultas de solo lectura sobre tus conexiones."
      />

      <section className="settings-block">
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>Conexión</h2>
            <p>
              {schema
                ? `${schema.kind} · ${schema.path ?? schema.label}`
                : 'Elegí una conexión guardada.'}
            </p>
          </div>
          <Link className="inline-link" to="/settings">
            Administrar conexiones
          </Link>
        </div>

        <label className="field sql-connection-select">
          <span>Conexión</span>
          <select
            value={selection}
            disabled={loadingSchema}
            onChange={(event) => void selectConnection(event.target.value)}
          >
            <option value="config">Configuración local (SQLite)</option>
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name} · {connection.driver}
              </option>
            ))}
          </select>
        </label>


        {schemaError && <div className="alert mt">{schemaError}</div>}

        <div className="sql-tables">
          {schema?.tables.map((table) => (
            <button
              key={table.name}
              type="button"
              className="btn btn-sm"
              title={table.columns.map((column) => `${column.name} ${column.type}`).join('\n')}
              onClick={() => openTable(table)}
            >
              {table.name}
              {table.rows !== null && <span className="sql-table-count">{table.rows}</span>}
            </button>
          ))}
          {loadingSchema && <span className="sql-hint">Leyendo esquema…</span>}
          {!loadingSchema && schema?.tables.length === 0 && (
            <span className="sql-hint">No hay tablas visibles.</span>
          )}
        </div>
      </section>

      <section className="sql-editor-block">
        <div className="sql-editor-head">
          <span>Query</span>
          <div className="sql-editor-tools">
            <button className="btn btn-sm" type="button" onClick={formatQuery}>
              Formatear
            </button>
            <span className="sql-hint">Ctrl+Enter para ejecutar</span>
          </div>
        </div>
        <CodeEditor
          language="sql"
          value={sql}
          onChange={setSql}
          onRun={() => void run()}
          placeholderText="SELECT * FROM tabla LIMIT 100;"
        />
        <div className="sql-actions">
          <label className="field sql-limit">
            <span>Límite</span>
            <select value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
              {LIMITS.map((value) => (
                <option key={value} value={value}>
                  {value} filas
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" type="button" onClick={() => void run()} disabled={running}>
            {running ? 'Ejecutando…' : 'Ejecutar'}
          </button>
        </div>
      </section>

      {error && <div className="alert">{error}</div>}

      <section className="sql-result">
        <div className="sql-result-head">
          <h2>Resultado</h2>
          {result && (
            <span className="sql-hint">
              {result.rows.length} fila(s) · {result.elapsedMs} ms
              {result.truncated ? ' · truncado' : ''}
            </span>
          )}
        </div>

        {result && result.columns.length > 0 ? (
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
                      return (
                        <td
                          key={column}
                          className={value === null || value === '[oculto]' ? 'sql-null' : 'mono'}
                          title={cellValue(value)}
                        >
                          {cellValue(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {result.rows.length === 0 && <p className="table-empty">La query no devolvió filas.</p>}
          </div>
        ) : (
          <p className="connection-empty">
            {running ? 'Ejecutando…' : 'Elegí una tabla o escribí una query para empezar.'}
          </p>
        )}
      </section>

      <p className="terminal-hint">
        Las conexiones se consultan en modo lectura. Las columnas sensibles del archivo de
        configuración se muestran como <code>[oculto]</code>. Administrá las conexiones en{' '}
        <Link className="inline-link" to="/settings">
          Ajustes
        </Link>
        .
      </p>
    </div>
  );
}
