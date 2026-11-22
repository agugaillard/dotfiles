import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components';
import {
  api,
  type SqliteConfigInfo,
  type SqliteQueryResult,
  type SqliteTable,
} from '../lib/api';

const DEFAULT_SQL = 'SELECT name, type FROM sqlite_master ORDER BY name;';
const LIMITS = [100, 200, 500, 1000];

function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function cellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function Sql() {
  const [info, setInfo] = useState<SqliteConfigInfo | null>(null);
  const [sql, setSql] = useState(DEFAULT_SQL);
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const config = await api.sql.config();
        if (!alive) return;
        setInfo(config);

        const first =
          config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
        if (first) {
          const initial = `SELECT * FROM ${quoteIdentifier(first.name)} LIMIT 100;`;
          setSql(initial);
          const data = await api.sql.query(initial, 200);
          if (alive) setResult(data);
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : 'No pude abrir la base local');
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  const run = async (text = sql) => {
    setRunning(true);
    setError(null);
    try {
      const data = await api.sql.query(text, limit);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'No pude ejecutar la query');
    } finally {
      setRunning(false);
    }
  };

  const openTable = (table: SqliteTable) => {
    const next = `SELECT * FROM ${quoteIdentifier(table.name)} LIMIT 100;`;
    setSql(next);
    void run(next);
  };

  return (
    <div className="sql-page">
      <PageHeader
        icon="database"
        title="SQL"
        subtitle="Consultas de solo lectura sobre el SQLite de configuración."
      />

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Base de configuración</h2>
          <p>
            <code>{info?.path ?? 'cargando…'}</code>
          </p>
        </div>
        <div className="sql-tables">
          {info?.tables.map((table) => (
            <button
              key={table.name}
              type="button"
              className="btn btn-sm"
              title={table.columns.map((column) => `${column.name} ${column.type}`).join('\n')}
              onClick={() => openTable(table)}
            >
              {table.name}
              <span className="sql-table-count">{table.rows}</span>
            </button>
          ))}
          {info?.tables.length === 0 && <span className="sql-hint">No hay tablas.</span>}
        </div>
      </section>

      <section className="sql-editor-block">
        <div className="sql-editor-head">
          <span>Query</span>
          <span className="sql-hint">Ctrl+Enter para ejecutar</span>
        </div>
        <textarea
          className="sql-editor"
          value={sql}
          spellCheck={false}
          onChange={(event) => setSql(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              void run();
            }
          }}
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
        Solo SELECT, WITH y EXPLAIN. Las columnas con contraseñas, tokens o secretos se muestran
        como <code>[oculto]</code>. Las conexiones a otras bases se administran en{' '}
        <Link className="inline-link" to="/settings">
          Ajustes
        </Link>
        .
      </p>
    </div>
  );
}
