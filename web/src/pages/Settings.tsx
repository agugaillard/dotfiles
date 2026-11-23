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
  if (connection.driver === 'sqlite') return connection.filePath ?? 'no file';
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
      setError(err instanceof Error ? err.message : 'Could not load settings');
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
      setFormError(err instanceof Error ? err.message : 'Could not save the connection');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (connection: DbConnection) => {
    if (!window.confirm(`Delete the connection "${connection.name}"?`)) return;
    try {
      await api.settings.connections.remove(connection.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the connection');
    }
  };

  return (
    <div className="settings-page">
      <PageHeader icon="settings" title="Settings" subtitle="Preferences and dashboard connections." />

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Appearance</h2>
          <p>Choose how the dashboard looks. The preference is saved in this browser.</p>
        </div>
        <ThemePicker />
      </section>

      <section className="settings-block">
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>SQL connections</h2>
            <p>They are saved in the local configuration file. Passwords remain in that file.</p>
          </div>
          {!form && (
            <button className="btn" type="button" onClick={openCreate}>
              Add connection
            </button>
          )}
        </div>

        {error && <div className="alert">{error}</div>}

        {loading ? (
          <p className="connection-empty">Loading…</p>
        ) : connections.length === 0 && !form ? (
          <p className="connection-empty">No saved connections yet.</p>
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
                    {connection.hasPassword ? ' · with password' : ''}
                  </span>
                </div>
                <div className="connection-actions">
                  <button className="btn btn-sm" type="button" onClick={() => openEdit(connection)}>
                    Edit
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    type="button"
                    onClick={() => void remove(connection)}
                  >
                    Delete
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
                <span>Name</span>
                <input
                  required
                  maxLength={80}
                  value={form.name}
                  placeholder="Production"
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Driver</span>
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
                  <span>File</span>
                  <input
                    required
                    value={form.filePath}
                    placeholder="~/data/app.sqlite"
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
                    <span>Port</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={form.port}
                      onChange={(event) => setForm({ ...form, port: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Database</span>
                    <input
                      required
                      value={form.database}
                      placeholder="app"
                      onChange={(event) => setForm({ ...form, database: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Username</span>
                    <input
                      value={form.username}
                      placeholder="postgres"
                      onChange={(event) => setForm({ ...form, username: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Password</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={form.password}
                      placeholder={form.id ? 'Unchanged' : 'Optional'}
                      onChange={(event) => setForm({ ...form, password: event.target.value })}
                    />
                  </label>

                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.ssl}
                      onChange={(event) => setForm({ ...form, ssl: event.target.checked })}
                    />
                    Use SSL
                  </label>
                </>
              )}
            </div>

            {formError && <div className="alert mt">{formError}</div>}

            <div className="form-actions">
              <button className="btn" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" type="submit" disabled={saving}>
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Create connection'}
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="settings-block">
        <div className="settings-block-head">
          <h2>Storage</h2>
          <p>App configuration lives in a local SQLite file.</p>
        </div>
        <p className="settings-note">
          File: <code>{storage?.databasePath ?? 'loading…'}</code>
          <br />
          Contains {storage?.connections ?? 0} connection(s). It is protected by filesystem
          permissions; do not commit it to the repository.
          <br />
          <Link className="inline-link" to="/sql">
            Open in SQL
          </Link>
        </p>
      </section>
    </div>
  );
}
