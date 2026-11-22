import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components';
import { ThemePicker } from '../theme';
import {
  api,
  type DbConnection,
  type DbConnectionInput,
  type DbDriver,
  type StorageInfo,
} from '../lib/api';

type FormState = {
  id: number | null;
  name: string;
  driver: DbDriver;
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  filePath: string;
};

const emptyForm: FormState = {
  id: null,
  name: '',
  driver: 'postgres',
  host: 'localhost',
  port: '5432',
  database: '',
  username: '',
  password: '',
  ssl: false,
  filePath: '',
};

function summary(connection: DbConnection): string {
  if (connection.driver === 'sqlite') return connection.filePath ?? 'sin archivo';
  return `${connection.host ?? '—'}:${connection.port ?? '—'}/${connection.database ?? '—'}`;
}

export default function Settings() {
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [info, list] = await Promise.all([
        api.settings.storage(),
        api.settings.connections.list(),
      ]);
      setStorage(info);
      setConnections(list);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude cargar la configuración');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setForm({ ...emptyForm });
    setFormError(null);
  };

  const openEdit = (connection: DbConnection) => {
    setForm({
      id: connection.id,
      name: connection.name,
      driver: connection.driver,
      host: connection.host ?? 'localhost',
      port: connection.port ? String(connection.port) : '',
      database: connection.database ?? '',
      username: connection.username ?? '',
      password: '',
      ssl: connection.ssl,
      filePath: connection.filePath ?? '',
    });
    setFormError(null);
  };

  const changeDriver = (driver: DbDriver) => {
    setForm((current) =>
      current
        ? {
            ...current,
            driver,
            port: driver === 'postgres' ? '5432' : driver === 'mysql' ? '3306' : '',
          }
        : current,
    );
  };

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setFormError(null);

    const input: DbConnectionInput = {
      name: form.name,
      driver: form.driver,
      ssl: form.ssl,
    };

    if (form.driver === 'sqlite') {
      input.filePath = form.filePath;
    } else {
      input.host = form.host;
      input.port = Number(form.port) || undefined;
      input.database = form.database;
      input.username = form.username;
      if (form.password) input.password = form.password;
    }

    try {
      if (form.id) {
        await api.settings.connections.update(form.id, input);
      } else {
        await api.settings.connections.create(input);
      }
      setForm(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No pude guardar la conexión');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (connection: DbConnection) => {
    if (!window.confirm(`¿Eliminar la conexión "${connection.name}"?`)) return;
    try {
      await api.settings.connections.remove(connection.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la conexión');
    }
  };

  return (
    <div className="settings-page">
      <PageHeader icon="settings" title="Ajustes" subtitle="Preferencias y conexiones del dashboard." />

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Apariencia</h2>
          <p>Elegí cómo se ve el dashboard. La preferencia se guarda en este navegador.</p>
        </div>
        <ThemePicker />
      </section>

      <section className="settings-block">
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>Conexiones SQL</h2>
            <p>Se guardan en el archivo de configuración local. Las contraseñas quedan en ese archivo.</p>
          </div>
          {!form && (
            <button className="btn" type="button" onClick={openCreate}>
              Agregar conexión
            </button>
          )}
        </div>

        {error && <div className="alert">{error}</div>}

        {loading ? (
          <p className="connection-empty">Cargando…</p>
        ) : connections.length === 0 && !form ? (
          <p className="connection-empty">Todavía no hay conexiones guardadas.</p>
        ) : (
          <div className="connection-list">
            {connections.map((connection) => (
              <div className="connection-row" key={connection.id}>
                <div className="connection-main">
                  <span>
                    <strong>{connection.name}</strong>
                    <span className="badge badge-neutral connection-driver">{connection.driver}</span>
                  </span>
                  <span className="connection-meta">
                    {summary(connection)}
                    {connection.username ? ` · ${connection.username}` : ''}
                    {connection.hasPassword ? ' · con contraseña' : ''}
                  </span>
                </div>
                <div className="connection-actions">
                  <button className="btn btn-sm" type="button" onClick={() => openEdit(connection)}>
                    Editar
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    type="button"
                    onClick={() => void remove(connection)}
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {form && (
          <form
            className="connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="form-grid">
              <label className="field">
                <span>Nombre</span>
                <input
                  required
                  maxLength={80}
                  value={form.name}
                  placeholder="Producción"
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Motor</span>
                <select
                  value={form.driver}
                  onChange={(event) => changeDriver(event.target.value as DbDriver)}
                >
                  <option value="postgres">PostgreSQL</option>
                  <option value="mysql">MySQL</option>
                  <option value="sqlite">SQLite</option>
                </select>
              </label>

              {form.driver === 'sqlite' ? (
                <label className="field full">
                  <span>Archivo</span>
                  <input
                    required
                    value={form.filePath}
                    placeholder="~/datos/app.sqlite"
                    onChange={(event) => setForm({ ...form, filePath: event.target.value })}
                  />
                </label>
              ) : (
                <>
                  <label className="field">
                    <span>Host</span>
                    <input
                      required
                      value={form.host}
                      placeholder="localhost"
                      onChange={(event) => setForm({ ...form, host: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Puerto</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={form.port}
                      onChange={(event) => setForm({ ...form, port: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Base de datos</span>
                    <input
                      required
                      value={form.database}
                      placeholder="app"
                      onChange={(event) => setForm({ ...form, database: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Usuario</span>
                    <input
                      value={form.username}
                      placeholder="postgres"
                      onChange={(event) => setForm({ ...form, username: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Contraseña</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={form.password}
                      placeholder={form.id ? 'Sin cambios' : 'Opcional'}
                      onChange={(event) => setForm({ ...form, password: event.target.value })}
                    />
                  </label>

                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.ssl}
                      onChange={(event) => setForm({ ...form, ssl: event.target.checked })}
                    />
                    Usar SSL
                  </label>
                </>
              )}
            </div>

            {formError && <div className="alert mt">{formError}</div>}

            <div className="form-actions">
              <button className="btn" type="button" onClick={() => setForm(null)}>
                Cancelar
              </button>
              <button className="btn btn-primary" type="submit" disabled={saving}>
                {saving ? 'Guardando…' : form.id ? 'Guardar cambios' : 'Crear conexión'}
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Almacenamiento</h2>
          <p>La configuración de la app vive en un archivo SQLite local.</p>
        </div>
        <p className="settings-note">
          Archivo: <code>{storage?.databasePath ?? 'cargando…'}</code>
          <br />
          Contiene {storage?.connections ?? 0} conexión(es). Está protegido por los permisos del
          sistema de archivos; no lo subas al repositorio.
          <br />
          <Link className="inline-link" to="/sql">
            Abrir en SQL
          </Link>
        </p>
      </section>
    </div>
  );
}
