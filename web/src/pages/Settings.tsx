import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Skeleton, ToggleButton } from '../components';
import { Icon } from '../icons';
import { useAppSettings } from '../lib/appSettings';
import { LanguagePicker, useI18n, type I18nContextValue } from '../lib/i18n';
import { ThemePicker } from '../theme';
import { useUI } from '../ui';
import { activateProfile, activeProfileId } from '../lib/profile';
import {
  applyAccent,
  cacheAccent,
  currentAccent,
  DEFAULT_ACCENT,
  MONO_ACCENT,
  normalizeProfileColor,
  PASTEL_COLORS,
} from '../lib/accent';
import {
  api,
  type AppSettings,
  type AuthenticatorKey,
  type DbConnection,
  type DbConnectionInput,
  type DbDriver,
  type IntegrationAccount,
  type IntegrationKind,
  type RedisConnection,
  type RedisConnectionInput,
  type SettingsProfile,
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

type AppFormState = {
  terminalEnabled: 'auto' | 'true' | 'false';
  tasksEnabled: boolean;
  authenticatorKeys: AuthenticatorKey[];
  awsRegion: string;
  k8sConfigPath: string;
  k8sContext: string;
  opencodePort: string;
  opencodeModel: string;
  opencodeGuidePrompt: string;
  opencodeAiPrompt: string;
  opencodeBasicPrompt: string;
  opencodeHomePrompt: string;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
};

type AccountFormState = {
  id: number | null;
  kind: IntegrationKind;
  name: string;
  token: string;
  repos: string;
  baseUrl: string;
  email: string;
  apiToken: string;
  apiVersion: string;
  authMode: string;
  projects: string;
  configPath: string;
  context: string;
  refreshMode: string;
  refreshCommand: string;
};

type RedisFormState = {
  id: number | null;
  name: string;
  host: string;
  port: string;
  db: string;
  username: string;
  password: string;
  tls: boolean;
  readOnly: boolean;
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

const emptyAccountForm: AccountFormState = {
  id: null,
  kind: 'github',
  name: '',
  token: '',
  repos: '',
  baseUrl: '',
  email: '',
  apiToken: '',
  apiVersion: '3',
  authMode: 'auto',
  projects: '',
  configPath: '',
  context: '',
  refreshMode: 'aws-eks',
  refreshCommand: '',
};

const emptyRedisForm: RedisFormState = {
  id: null,
  name: '',
  host: 'localhost',
  port: '6379',
  db: '0',
  username: '',
  password: '',
  tls: false,
  readOnly: false,
};

function summary(connection: DbConnection, t: I18nContextValue['t']): string {
  if (connection.driver === 'sqlite') return connection.filePath ?? t('no file', 'sin archivo');
  return `${connection.host ?? '—'}:${connection.port ?? '—'}/${connection.database ?? '—'}`;
}

function ProfilePicker() {
  const { t } = useI18n();
  const ui = useUI();
  const [profiles, setProfiles] = useState<SettingsProfile[]>([]);
  const [profileName, setProfileName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [newIsWork, setNewIsWork] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteName, setDeleteName] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const colorTimer = useRef<number | null>(null);

  useEffect(() => {
    void api.settings.profiles.list().then(setProfiles, (error: Error) => setError(error.message));
  }, []);

  useEffect(
    () => () => {
      if (colorTimer.current) window.clearTimeout(colorTimer.current);
    },
    [],
  );

  const currentProfile = profiles.find((profile) => profile.id === activeProfileId);
  const profileColor = normalizeProfileColor(currentProfile?.color ?? null);

  useEffect(() => {
    setProfileName(currentProfile?.name ?? '');
  }, [currentProfile?.id, currentProfile?.name]);

  const renameProfile = async () => {
    const name = profileName.trim();
    if (!currentProfile || savingName || !name || name === currentProfile.name) {
      return;
    }
    setSavingName(true);
    setError(null);
    try {
      const updated = await api.settings.profiles.update(activeProfileId, { name });
      setProfiles((list) =>
        list.map((profile) => (profile.id === updated.id ? updated : profile)),
      );
      setProfileName(updated.name);
      window.dispatchEvent(new Event('xj-profiles-changed'));
      ui.toast(t('Profile renamed', 'Perfil renombrado'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not rename the profile', 'No se pudo renombrar el perfil'),
      );
    } finally {
      setSavingName(false);
    }
  };
  const monoColor = profileColor === MONO_ACCENT;
  const customColor = Boolean(
    profileColor &&
      !monoColor &&
      !PASTEL_COLORS.some((color) => color.hex === profileColor),
  );

  const exportProfile = async () => {
    if (!currentProfile || transferBusy) return;
    setTransferBusy(true);
    setError(null);
    try {
      const data = await api.settings.profiles.export(activeProfileId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `xj-profile-${currentProfile.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not export the profile', 'No se pudo exportar el perfil'),
      );
    } finally {
      setTransferBusy(false);
    }
  };

  const importProfileFile = async (file: File) => {
    setTransferBusy(true);
    setError(null);
    try {
      const payload = JSON.parse(await file.text()) as unknown;
      const created = await api.settings.profiles.import(payload);
      activateProfile(created.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not import the profile', 'No se pudo importar el perfil'),
      );
    } finally {
      setTransferBusy(false);
      if (importInput.current) importInput.current.value = '';
    }
  };

  const removeProfile = async () => {
    if (!currentProfile || deleteName.trim() !== currentProfile.name) return;
    setSaving(true);
    setError(null);
    try {
      await api.settings.profiles.remove(activeProfileId);
      setDeleteOpen(false);
      activateProfile(1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not delete the profile', 'No se pudo eliminar el perfil'),
      );
    } finally {
      setSaving(false);
    }
  };

  const saveColor = (value: string | null) => {
    const color = normalizeProfileColor(value);
    applyAccent(color);
    cacheAccent(activeProfileId, color);
    setProfiles((list) =>
      list.map((profile) =>
        profile.id === activeProfileId ? { ...profile, color } : profile,
      ),
    );
    if (colorTimer.current) window.clearTimeout(colorTimer.current);
    colorTimer.current = window.setTimeout(() => {
      void api.settings.profiles
        .update(activeProfileId, { color })
        .then(
          (updated) =>
            setProfiles((list) =>
              list.map((profile) => (profile.id === updated.id ? updated : profile)),
            ),
          (err: Error) => setError(err.message),
        );
    }, 350);
  };

  const saveIsWork = (isWork: boolean) => {
    if (!currentProfile || currentProfile.isWork === isWork) return;
    setProfiles((list) =>
      list.map((profile) =>
        profile.id === activeProfileId ? { ...profile, isWork } : profile,
      ),
    );
    void api.settings.profiles.update(activeProfileId, { isWork }).then(
      (updated) =>
        setProfiles((list) =>
          list.map((profile) => (profile.id === updated.id ? updated : profile)),
        ),
      (err: Error) => setError(err.message),
    );
  };

  const select = (id: number) => {
    try {
      activateProfile(id);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : t('Could not select the profile', 'No se pudo seleccionar el perfil'),
      );
    }
  };

  const create = async () => {
    if (!newName?.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const profile = await api.settings.profiles.create(newName, newIsWork);
      setProfiles((list) => [...list, profile]);
      setNewName(null);
      select(profile.id);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : t('Could not create the profile', 'No se pudo crear el perfil'),
      );
    } finally {
      setSaving(false);
    }
  };

  const available = profiles.some(({ id }) => id === activeProfileId);

  return (
    <section id="settings-profiles" className="settings-block">
      <div className="settings-block-head settings-block-head-row">
        <h2>{t('Profiles', 'Perfiles')}</h2>
        <div className="profile-head-actions">
          <button
            className="btn"
            type="button"
            disabled={!currentProfile || transferBusy}
            title={t(
              'Download this profile as JSON, including credentials',
              'Descargar este perfil como JSON, incluidas las credenciales',
            )}
            onClick={() => void exportProfile()}
          >
            {transferBusy ? '…' : t('Export', 'Exportar')}
          </button>
          <button
            className="btn"
            type="button"
            disabled={transferBusy}
            title={t(
              'Create a new profile from an exported JSON file',
              'Crear un nuevo perfil a partir de un archivo JSON exportado',
            )}
            onClick={() => importInput.current?.click()}
          >
            {t('Import', 'Importar')}
          </button>
          <input
            ref={importInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importProfileFile(file);
            }}
          />
          <button
            className="btn btn-danger"
            type="button"
            disabled={activeProfileId === 1 || profiles.length === 0 || newName !== null}
            title={
              activeProfileId === 1
                ? t('The main profile cannot be deleted', 'El perfil principal no se puede eliminar')
                : t('Delete the active profile', 'Eliminar el perfil activo')
            }
            onClick={() => {
              setError(null);
              setDeleteName('');
              setDeleteOpen(true);
            }}
          >
            {t('Delete profile', 'Eliminar perfil')}
          </button>
          <button
            className="btn"
            type="button"
            disabled={profiles.length === 0 || newName !== null}
            onClick={() => {
              setError(null);
              setNewName('');
              setNewIsWork(false);
            }}
          >
            <Icon name="plus" /> {t('New profile', 'Nuevo perfil')}
          </button>
        </div>
      </div>
      <label className="field">
        <span>{t('Active profile', 'Perfil activo')}</span>
        <select
          value={available ? String(activeProfileId) : ''}
          disabled={profiles.length === 0 || saving}
          onChange={(event) => select(Number(event.target.value))}
        >
          {!available && (
            <option value="" disabled>
              {profiles.length
                ? t('Select a profile', 'Seleccioná un perfil')
                : error
                  ? t('Profiles unavailable', 'Perfiles no disponibles')
                  : t('Loading profiles…', 'Cargando perfiles…')}
            </option>
          )}
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name} · {profile.isWork ? t('Work', 'Trabajo') : t('Personal', 'Personal')}
            </option>
          ))}
        </select>
      </label>
      <form
        className="profile-name-form"
        onSubmit={(event) => {
          event.preventDefault();
          void renameProfile();
        }}
      >
        <label className="field">
          <span>{t('Profile name', 'Nombre del perfil')}</span>
          <div className="profile-name-row">
            <input
              value={profileName}
              maxLength={80}
              disabled={!currentProfile || savingName}
              onChange={(event) => setProfileName(event.target.value)}
            />
            <button
              className="btn"
              type="submit"
              disabled={
                !currentProfile ||
                savingName ||
                !profileName.trim() ||
                profileName.trim() === currentProfile.name
              }
            >
              {savingName
                ? t('Saving…', 'Guardando…')
                : t('Save name', 'Guardar nombre')}
            </button>
          </div>
        </label>
      </form>
      <div className="profile-color">
        <div className="profile-color-head">
          <span className="profile-color-title">{t('Color', 'Color')}</span>
        </div>
        <div className="profile-swatches">
          <button
            className={`profile-swatch profile-swatch-mono${monoColor ? ' is-active' : ''}`}
            type="button"
            title={t('Black & white', 'Blanco y negro')}
            aria-label={t('Black & white', 'Blanco y negro')}
            onClick={() => saveColor(MONO_ACCENT)}
          />
          {PASTEL_COLORS.map((color) => (
            <button
              key={color.hex}
              className={`profile-swatch${
                (profileColor ?? DEFAULT_ACCENT) === color.hex ? ' is-active' : ''
              }`}
              type="button"
              title={color.name}
              aria-label={color.name}
              style={{ background: color.hex }}
              onClick={() => saveColor(color.hex)}
            />
          ))}
          <label
            className={`profile-swatch-custom${customColor ? ' is-active' : ''}`}
            title={t('Custom color', 'Color personalizado')}
            style={
              customColor && profileColor
                ? { background: profileColor, borderStyle: 'solid' }
                : undefined
            }
          >
            <input
              type="color"
              value={
                profileColor && profileColor !== MONO_ACCENT
                  ? profileColor
                  : currentAccent()
              }
              onChange={(event) => saveColor(event.target.value)}
            />
            {!customColor && <span aria-hidden="true">+</span>}
          </label>
        </div>
      </div>
      <label className="field profile-kind">
        <span>{t('Profile type', 'Tipo de perfil')}</span>
        <select
          value={currentProfile?.isWork ? 'work' : 'personal'}
          disabled={!currentProfile || saving}
          onChange={(event) => saveIsWork(event.target.value === 'work')}
        >
          <option value="personal">{t('Personal', 'Personal')}</option>
          <option value="work">{t('Work', 'Trabajo')}</option>
        </select>
      </label>
      {newName !== null && (
        <form
          className="connection-form"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label className="field">
            <span>{t('Profile name', 'Nombre del perfil')}</span>
            <input
              required
              maxLength={80}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('Type', 'Tipo')}</span>
            <select
              value={newIsWork ? 'work' : 'personal'}
              onChange={(event) => setNewIsWork(event.target.value === 'work')}
            >
              <option value="personal">{t('Personal', 'Personal')}</option>
              <option value="work">{t('Work', 'Trabajo')}</option>
            </select>
          </label>
          <div className="form-actions">
            <button className="btn" type="button" disabled={saving} onClick={() => setNewName(null)}>
              {t('Cancel', 'Cancelar')}
            </button>
            <button className="btn btn-primary" type="submit" disabled={saving || !newName.trim()}>
              {t('Create profile', 'Crear perfil')}
            </button>
          </div>
        </form>
      )}
      {error && <p className="alert" role="alert">{error}</p>}

      {deleteOpen && currentProfile && (
        <div
          className="drawer-backdrop"
          onClick={() => {
            if (!saving) setDeleteOpen(false);
          }}
        >
          <aside
            className="drawer confirm-dialog"
            onClick={(event) => event.stopPropagation()}
            aria-label={t('Delete profile', 'Eliminar perfil')}
          >
            <header className="drawer-head">
              <div>
                <h2>{t('Delete profile', 'Eliminar perfil')}</h2>
                <p className="muted mono">{currentProfile.name}</p>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={saving}
                aria-label={t('Close', 'Cerrar')}
              >
                ✕
              </button>
            </header>

            <div className="confirm-body">
              <p>
                {t(
                  'This removes the profile and everything it owns: queries, folders, notes, HTTP requests, connections, and accounts.',
                  'Esto elimina el perfil y todo lo que le pertenece: queries, carpetas, notas, requests HTTP, conexiones y cuentas.',
                )}
              </p>
              <p>
                {t('Type', 'Escribí')} <code>{currentProfile.name}</code>{' '}
                {t('to confirm:', 'para confirmar:')}
              </p>
              <p className="mono strong confirm-key">{currentProfile.name}</p>
              <input
                className="confirm-input"
                autoFocus
                value={deleteName}
                onChange={(event) => setDeleteName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && deleteName.trim() === currentProfile.name) {
                    event.preventDefault();
                    void removeProfile();
                  }
                }}
              />
            </div>

            <footer className="confirm-foot">
              <button
                className="btn"
                type="button"
                disabled={saving}
                onClick={() => setDeleteOpen(false)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button
                className="btn btn-danger-solid"
                type="button"
                disabled={saving || deleteName.trim() !== currentProfile.name}
                onClick={() => void removeProfile()}
              >
                {saving ? t('Deleting…', 'Eliminando…') : t('Delete profile', 'Eliminar perfil')}
              </button>
            </footer>
          </aside>
        </div>
      )}
    </section>
  );
}

export default function Settings() {
  const ui = useUI();
  const { t } = useI18n();
  const { setTasksEnabled, setOrcaSettings, setOpencodeModel } = useAppSettings();
  const tRef = useRef(t);
  tRef.current = t;
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [redisConnections, setRedisConnections] = useState<RedisConnection[]>([]);
  const [accounts, setAccounts] = useState<IntegrationAccount[]>([]);
  const [settingsSearch, setSettingsSearch] = useState('');
  const [appForm, setAppForm] = useState<AppFormState | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [savingApp, setSavingApp] = useState(false);
  const [savingExperimental, setSavingExperimental] = useState(false);
  const [experimentalError, setExperimentalError] = useState<string | null>(null);
  const [savingOrca, setSavingOrca] = useState(false);
  const [orcaError, setOrcaError] = useState<string | null>(null);
  const [savingGitPrompts, setSavingGitPrompts] = useState(false);
  const [gitPromptsError, setGitPromptsError] = useState<string | null>(null);
  const [opencodeModels, setOpenCodeModels] = useState<string[]>([]);
  const [opencodeModelsError, setOpenCodeModelsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [redisForm, setRedisForm] = useState<RedisFormState | null>(null);
  const [redisFormError, setRedisFormError] = useState<string | null>(null);
  const [savingRedis, setSavingRedis] = useState(false);
  const [accountForm, setAccountForm] = useState<AccountFormState | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [savingAccount, setSavingAccount] = useState(false);

  const load = useCallback(async () => {
    void api.opencode
      .models()
      .then((result) => {
        setOpenCodeModels(result.models);
        setOpenCodeModelsError(result.error ?? null);
      })
      .catch((err: unknown) => {
        setOpenCodeModels([]);
        setOpenCodeModelsError(
          err instanceof Error
            ? err.message
            : tRef.current(
                'Could not list OpenCode models',
                'No se pudieron listar los modelos de OpenCode',
              ),
        );
      });
    try {
      const [list, redisList, accountList, app] = await Promise.all([
        api.settings.connections.list(),
        api.settings.redis.list(),
        api.settings.accounts.list(),
        api.settings.app.get(),
      ]);
      setConnections(list);
      setRedisConnections(redisList);
      setAccounts(accountList);
      setAppForm({
        terminalEnabled: app.terminalEnabled,
        tasksEnabled: app.tasksEnabled,
        authenticatorKeys: app.authenticatorKeys,
        awsRegion: app.awsRegion,
        k8sConfigPath: app.k8sConfigPath,
        k8sContext: app.k8sContext,
        opencodePort: String(app.opencodePort),
        opencodeModel: app.opencodeModel,
        opencodeGuidePrompt: app.opencodeGuidePrompt,
        opencodeAiPrompt: app.opencodeAiPrompt,
        opencodeBasicPrompt: app.opencodeBasicPrompt,
        opencodeHomePrompt: app.opencodeHomePrompt,
        orcaProjectFilters: app.orcaProjectFilters,
        orcaShowToolCalls: app.orcaShowToolCalls,
      });
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : tRef.current('Could not load settings', 'No se pudo cargar la configuración'),
      );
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
        ui.toast(t('SQL connection updated', 'Conexión SQL actualizada'), 'ok');
      } else {
        await api.settings.connections.create(input);
        ui.toast(t('SQL connection created', 'Conexión SQL creada'), 'ok');
      }
      setForm(null);
      await load();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : t('Could not save the connection', 'No se pudo guardar la conexión'),
      );
    } finally {
      setSaving(false);
    }
  };

  const remove = async (connection: DbConnection) => {
    const ok = await ui.confirm({
      title: t('Delete SQL connection', 'Eliminar conexión SQL'),
      message: t('Delete "{name}"?', '¿Eliminar "{name}"?', { name: connection.name }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.connections.remove(connection.id);
      await load();
      ui.toast(t('Deleted "{name}"', 'Se eliminó "{name}"', { name: connection.name }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not delete the connection', 'No se pudo eliminar la conexión'),
      );
    }
  };

  const openCreateRedis = () => {
    setRedisForm({ ...emptyRedisForm });
    setRedisFormError(null);
  };

  const openEditRedis = (connection: RedisConnection) => {
    setRedisForm({
      id: connection.id,
      name: connection.name,
      host: connection.host,
      port: String(connection.port),
      db: String(connection.db),
      username: connection.username ?? '',
      password: '',
      tls: connection.tls,
      readOnly: connection.readOnly,
    });
    setRedisFormError(null);
  };

  const saveRedis = async () => {
    if (!redisForm) return;
    setSavingRedis(true);
    setRedisFormError(null);

    const input: RedisConnectionInput = {
      name: redisForm.name,
      host: redisForm.host,
      port: Number(redisForm.port) || 6379,
      db: Number(redisForm.db) || 0,
      username: redisForm.username,
      tls: redisForm.tls,
      readOnly: redisForm.readOnly,
    };
    if (redisForm.password) input.password = redisForm.password;

    try {
      if (redisForm.id) {
        await api.settings.redis.update(redisForm.id, input);
        ui.toast(t('Redis connection updated', 'Conexión Redis actualizada'), 'ok');
      } else {
        await api.settings.redis.create(input);
        ui.toast(t('Redis connection created', 'Conexión Redis creada'), 'ok');
      }
      setRedisForm(null);
      await load();
    } catch (err) {
      setRedisFormError(
        err instanceof Error ? err.message : t('Could not save Redis connection', 'No se pudo guardar la conexión Redis'),
      );
    } finally {
      setSavingRedis(false);
    }
  };

  const updateAuthenticatorKey = (
    index: number,
    patch: Partial<AuthenticatorKey>,
  ) => {
    setAppForm((current) =>
      current
        ? {
            ...current,
            authenticatorKeys: current.authenticatorKeys.map((key, keyIndex) =>
              keyIndex === index ? { ...key, ...patch } : key,
            ),
          }
        : current,
    );
  };

  const saveAppSettings = async () => {
    if (!appForm) return;
    const port = Number(appForm.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setAppError(
        t(
          'OpenCode port must be an integer between 1 and 65535.',
          'El puerto de OpenCode debe ser un entero entre 1 y 65535.',
        ),
      );
      return;
    }
    setSavingApp(true);
    setAppError(null);
    try {
      const updated = await api.settings.app.update({
        terminalEnabled: appForm.terminalEnabled,
        tasksEnabled: appForm.tasksEnabled,
        authenticatorKeys: appForm.authenticatorKeys,
        awsRegion: appForm.awsRegion,
        k8sConfigPath: appForm.k8sConfigPath,
        k8sContext: appForm.k8sContext,
        opencodePort: port,
        opencodeModel: appForm.opencodeModel,
        opencodeHomePrompt: appForm.opencodeHomePrompt,
      } satisfies Partial<AppSettings>);
      setAppForm((current) =>
        current
          ? {
              ...current,
              terminalEnabled: updated.terminalEnabled,
              tasksEnabled: updated.tasksEnabled,
              authenticatorKeys: updated.authenticatorKeys,
              awsRegion: updated.awsRegion,
              k8sConfigPath: updated.k8sConfigPath,
              k8sContext: updated.k8sContext,
              opencodePort: String(updated.opencodePort),
              opencodeModel: updated.opencodeModel,
              opencodeHomePrompt: updated.opencodeHomePrompt,
            }
          : current,
      );
      setTasksEnabled(updated.tasksEnabled);
      setOpencodeModel(updated.opencodeModel);
      ui.toast(t('Application settings saved', 'Configuración de la aplicación guardada'), 'ok');
    } catch (err) {
      setAppError(
        err instanceof Error
          ? err.message
          : t('Could not save application settings', 'No se pudo guardar la configuración de la aplicación'),
      );
    } finally {
      setSavingApp(false);
    }
  };

  const saveOrcaSettings = async () => {
    if (!appForm) return;
    setSavingOrca(true);
    setOrcaError(null);
    try {
      const updated = await api.settings.app.update({
        orcaProjectFilters: appForm.orcaProjectFilters,
        orcaShowToolCalls: appForm.orcaShowToolCalls,
      } satisfies Partial<AppSettings>);
      setAppForm((current) =>
        current
          ? {
              ...current,
              orcaProjectFilters: updated.orcaProjectFilters,
              orcaShowToolCalls: updated.orcaShowToolCalls,
            }
          : current,
      );
      setOrcaSettings({
        projectFilters: updated.orcaProjectFilters,
        showToolCalls: updated.orcaShowToolCalls,
      });
      ui.toast(t('Agents settings saved', 'Configuración de agentes guardada'), 'ok');
    } catch (err) {
      setOrcaError(
        err instanceof Error
          ? err.message
          : t('Could not save agents settings', 'No se pudo guardar la configuración de agentes'),
      );
    } finally {
      setSavingOrca(false);
    }
  };

  const updateTasksEnabled = async (enabled: boolean) => {
    if (!appForm || savingExperimental) return;
    const previous = appForm.tasksEnabled;
    setAppForm({ ...appForm, tasksEnabled: enabled });
    setSavingExperimental(true);
    setExperimentalError(null);
    try {
      const updated = await api.settings.app.update({ tasksEnabled: enabled });
      setAppForm((current) =>
        current ? { ...current, tasksEnabled: updated.tasksEnabled } : current,
      );
      setTasksEnabled(updated.tasksEnabled);
      ui.toast(
        t('Experimental settings saved', 'Configuración experimental guardada'),
        'ok',
      );
    } catch (err) {
      setAppForm((current) =>
        current ? { ...current, tasksEnabled: previous } : current,
      );
      setExperimentalError(
        err instanceof Error
          ? err.message
          : t(
              'Could not save experimental settings',
              'No se pudo guardar la configuración experimental',
            ),
      );
    } finally {
      setSavingExperimental(false);
    }
  };

  const saveGitPrompts = async () => {
    if (!appForm) return;
    setSavingGitPrompts(true);
    setGitPromptsError(null);
    try {
      const updated = await api.settings.app.update({
        opencodeGuidePrompt: appForm.opencodeGuidePrompt,
        opencodeAiPrompt: appForm.opencodeAiPrompt,
        opencodeBasicPrompt: appForm.opencodeBasicPrompt,
      } satisfies Partial<AppSettings>);
      setAppForm((current) =>
        current
          ? {
              ...current,
              opencodeGuidePrompt: updated.opencodeGuidePrompt,
              opencodeAiPrompt: updated.opencodeAiPrompt,
              opencodeBasicPrompt: updated.opencodeBasicPrompt,
            }
          : current,
      );
      ui.toast(t('Review prompts saved', 'Prompts de revisión guardados'), 'ok');
    } catch (err) {
      setGitPromptsError(
        err instanceof Error
          ? err.message
          : t('Could not save the review prompts', 'No se pudieron guardar los prompts de revisión'),
      );
    } finally {
      setSavingGitPrompts(false);
    }
  };

  const copyOpenCodePortCommand = async () => {
    if (!appForm) return;
    const port = Number(appForm.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      ui.toast(t('Enter a valid OpenCode port first', 'Primero ingresá un puerto de OpenCode válido'), 'danger');
      return;
    }
    const command = `opencode service set port ${port}\nopencode service start`;
    try {
      await navigator.clipboard.writeText(command);
      ui.toast(t('OpenCode commands copied', 'Comandos de OpenCode copiados'), 'ok');
    } catch {
      ui.toast(t('Could not copy the commands', 'No se pudieron copiar los comandos'), 'danger');
    }
  };

  const openCreateAccount = (kind: IntegrationKind = 'github') => {
    setAccountForm({ ...emptyAccountForm, kind });
    setAccountError(null);
  };

  const openEditAccount = (account: IntegrationAccount) => {
    const config = account.config;
    setAccountForm({
      ...emptyAccountForm,
      id: account.id,
      kind: account.kind,
      name: account.name,
      token: String(config.token ?? ''),
      repos: Array.isArray(config.repos) ? config.repos.join(', ') : '',
      baseUrl: String(config.baseUrl ?? ''),
      email: String(config.email ?? ''),
      apiToken: String(config.apiToken ?? ''),
      apiVersion: String(config.apiVersion ?? '3'),
      authMode: String(config.authMode ?? 'auto'),
      projects: Array.isArray(config.projects) ? config.projects.join(', ') : '',
      configPath: String(config.configPath ?? ''),
      context: String(config.context ?? ''),
      refreshMode: String(config.refreshMode ?? 'aws-eks'),
      refreshCommand: String(config.refreshCommand ?? ''),
    });
    setAccountError(null);
  };

  const saveAccount = async () => {
    if (!accountForm) return;
    setSavingAccount(true);
    setAccountError(null);
    const config: Record<string, unknown> =
      accountForm.kind === 'github'
        ? {
            token: accountForm.token,
            repos: accountForm.repos.split(',').map((repo) => repo.trim()).filter(Boolean),
          }
        : accountForm.kind === 'jira'
          ? {
              baseUrl: accountForm.baseUrl,
              email: accountForm.email,
              apiToken: accountForm.apiToken,
              apiVersion: accountForm.apiVersion,
              authMode: accountForm.authMode,
              projects: accountForm.projects
                .split(',')
                .map((project) => project.trim())
                .filter(Boolean),
            }
          : {
              ...(accountForm.configPath.trim()
                ? { configPath: accountForm.configPath.trim() }
                : {}),
              ...(accountForm.context.trim() ? { context: accountForm.context.trim() } : {}),
              refreshMode: accountForm.refreshMode,
              ...(accountForm.refreshMode === 'custom' && accountForm.refreshCommand.trim()
                ? { refreshCommand: accountForm.refreshCommand.trim() }
                : {}),
            };

    try {
      if (accountForm.id) {
        await api.settings.accounts.update(accountForm.id, {
          name: accountForm.name,
          config,
        });
        ui.toast(t('Account updated', 'Cuenta actualizada'), 'ok');
      } else {
        await api.settings.accounts.create({
          kind: accountForm.kind,
          name: accountForm.name,
          config,
        });
        ui.toast(t('Account created', 'Cuenta creada'), 'ok');
      }
      setAccountForm(null);
      await load();
    } catch (err) {
      setAccountError(
        err instanceof Error ? err.message : t('Could not save the account', 'No se pudo guardar la cuenta'),
      );
    } finally {
      setSavingAccount(false);
    }
  };

  const removeAccount = async (account: IntegrationAccount) => {
    const ok = await ui.confirm({
      title: t('Delete integration account', 'Eliminar cuenta de integración'),
      message: t(
        'Delete "{name}"? This does not delete any remote data.',
        '¿Eliminar "{name}"? Esto no elimina ningún dato remoto.',
        { name: account.name },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.accounts.remove(account.id);
      await load();
      ui.toast(t('Deleted "{name}"', 'Se eliminó "{name}"', { name: account.name }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not delete the account', 'No se pudo eliminar la cuenta'),
      );
    }
  };

  const removeRedis = async (connection: RedisConnection) => {
    const ok = await ui.confirm({
      title: t('Delete Redis connection', 'Eliminar conexión Redis'),
      message: t('Delete "{name}"?', '¿Eliminar "{name}"?', { name: connection.name }),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.redis.remove(connection.id);
      await load();
      ui.toast(t('Deleted "{name}"', 'Se eliminó "{name}"', { name: connection.name }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('Could not delete Redis connection', 'No se pudo eliminar la conexión Redis'),
      );
    }
  };


  const searchTerms = settingsSearch
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const matchesText = (text: string) =>
    searchTerms.length === 0 ||
    searchTerms.every((term) => text.toLowerCase().includes(term));
  const accountText = (account: IntegrationAccount) =>
    `${account.kind} ${account.name} ${JSON.stringify(account.config)}`;
  const showAppearance = matchesText(
    'appearance theme light dark browser language apariencia tema idioma idioma interfaz claro oscuro',
  );
  const showApplication = matchesText(
    'application terminal aws profile region kubernetes kubeconfig context opencode port server home jira orca prompt aplicación perfil región contexto servidor puerto',
  );
  const showOrca = matchesText(
    'orca host hosts environment environments project projects filter filters wildcard wildcards tool calls herramientas sesiones agentes',
  );
  const showExperimental = matchesText(
    'experimental tasks tareas habilitar enable features experimentales',
  );
  const showGitPrompts = matchesText(
    'git prompt prompts opencode review guided ai basic prompts revisión guiado básico ia',
  );
  const showGithub = matchesText(
    'git github account accounts token repositories repos api graphql cuenta cuentas token repositorios',
  );
  const showGit = showGitPrompts || showGithub;
  const showJira = matchesText(
    'jira account base url email token api version cuenta correo versión',
  );
  const showKubernetes = matchesText(
    'kubernetes kubeconfig cluster context kubernetes clúster contexto',
  );
  const showSql =
    matchesText(
      'sql connections postgres mysql sqlite host database password conexiones base datos contraseña',
    ) ||
    connections.some((connection) =>
      matchesText(
        `${connection.name} ${connection.driver} ${connection.host ?? ''} ${connection.database ?? ''}`,
      ),
    );
  const showRedis =
    matchesText('redis connections cache host port password tls conexiones caché puerto contraseña') ||
    redisConnections.some((connection) =>
      matchesText(`${connection.name} ${connection.host} ${connection.port}`),
    );
  const anySectionVisible =
    matchesText('active profiles switch create new perfiles activo cambiar crear nuevo') ||
    showAppearance ||
    showApplication ||
    showOrca ||
    showExperimental ||
    showGit ||
    showJira ||
    showKubernetes ||
    showSql ||
    showRedis ||
    accounts.some((account) => matchesText(accountText(account)));

  const visibleAccounts = (kind: IntegrationKind, sectionVisible: boolean) =>
    accounts.filter(
      (account) =>
        account.kind === kind &&
        (sectionVisible || searchTerms.length === 0 || matchesText(accountText(account))),
    );

  const renderAccountForm = (kind: IntegrationKind) => {
    if (!accountForm || accountForm.kind !== kind) return null;
    return (
      <form
        className="connection-form"
        onSubmit={(event) => {
          event.preventDefault();
          void saveAccount();
        }}
      >
        <div className="form-grid">
          <label className="field">
            <span>{t('Name', 'Nombre')}</span>
            <input
              required
              maxLength={80}
              value={accountForm.name}
              placeholder={
                kind === 'github'
                  ? t('Work GitHub', 'GitHub de trabajo')
                  : kind === 'jira'
                    ? t('Work Jira', 'Jira de trabajo')
                    : t('Production', 'Producción')
              }
              onChange={(event) =>
                setAccountForm({ ...accountForm, name: event.target.value })
              }
            />
          </label>

          {kind === 'github' && (
            <>
              <label className="field full">
                <span>{t('Token', 'Token')}</span>
                <input
                  required
                  value={accountForm.token}
                  placeholder="github_pat_..."
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, token: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>{t('Repositories (comma-separated)', 'Repositorios (separados por comas)')}</span>
                <input
                  value={accountForm.repos}
                  placeholder="owner/repo1, owner/repo2"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, repos: event.target.value })
                  }
                />
              </label>
            </>
          )}

          {kind === 'jira' && (
            <>
              <label className="field full">
                <span>{t('Base URL', 'URL base')}</span>
                <input
                  required
                  value={accountForm.baseUrl}
                  placeholder="https://yourcompany.atlassian.net"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, baseUrl: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('Email', 'Email')}</span>
                <input
                  value={accountForm.email}
                  placeholder="you@yourcompany.com"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, email: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('API token', 'Token de API')}</span>
                <input
                  required
                  value={accountForm.apiToken}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, apiToken: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('API version', 'Versión de API')}</span>
                <select
                  value={accountForm.apiVersion}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, apiVersion: event.target.value })
                  }
                >
                  <option value="3">3 ({t('Cloud', 'Cloud')})</option>
                  <option value="2">2 ({t('Server/DC', 'Server/DC')})</option>
                </select>
              </label>
              <label className="field">
                <span>{t('Auth', 'Autenticación')}</span>
                <select
                  value={accountForm.authMode}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, authMode: event.target.value })
                  }
                >
                  <option value="auto">{t('Auto', 'Automática')}</option>
                  <option value="basic">
                    {t('Basic (email + token/password)', 'Básica (email + token/contraseña)')}
                  </option>
                  <option value="bearer">
                    {t(
                      'Bearer (Server/DC personal access token)',
                      'Bearer (token de acceso personal de Server/DC)',
                    )}
                  </option>
                </select>
              </label>
              <label className="field full">
                <span>{t('Projects', 'Proyectos')}</span>
                <input
                  value={accountForm.projects}
                  placeholder="*"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, projects: event.target.value })
                  }
                />
                <span className="muted">
                  {t(
                    'Comma-separated project keys. * or empty = all projects.',
                    'Keys de proyecto separadas por comas. * o vacío = todos los proyectos.',
                  )}
                </span>
              </label>
            </>
          )}

          {kind === 'k8s' && (
            <>
              <label className="field full">
                <span>{t('Kubeconfig path', 'Ruta del kubeconfig')}</span>
                <input
                  value={accountForm.configPath}
                  placeholder="~/.kube/config"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, configPath: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>{t('Default context', 'Contexto por defecto')}</span>
                <input
                  value={accountForm.context}
                  placeholder={t('my-context (optional)', 'mi-contexto (opcional)')}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, context: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('Refresh', 'Actualización')}</span>
                <select
                  value={accountForm.refreshMode}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, refreshMode: event.target.value })
                  }
                >
                  <option value="aws-eks">AWS EKS (update-kubeconfig)</option>
                  <option value="custom">{t('Custom command', 'Comando personalizado')}</option>
                  <option value="none">{t('None', 'Ninguna')}</option>
                </select>
              </label>
              {accountForm.refreshMode === 'custom' && (
                <label className="field full">
                  <span>{t('Refresh command', 'Comando de actualización')}</span>
                  <input
                    value={accountForm.refreshCommand}
                    placeholder="aws eks update-kubeconfig --kubeconfig ... --name ..."
                    onChange={(event) =>
                      setAccountForm({ ...accountForm, refreshCommand: event.target.value })
                    }
                  />
                  <span className="muted">
                    {t('Runs with', 'Se ejecuta con')} <code>/bin/sh -c</code>{' '}
                    {t(
                      'when you press Update kubeconfig.',
                      'cuando presiones Actualizar kubeconfig.',
                    )}
                  </span>
                </label>
              )}
            </>
          )}
        </div>

        {accountError && <div className="alert mt">{accountError}</div>}

        <div className="form-actions">
          <button className="btn" type="button" onClick={() => setAccountForm(null)}>
            {t('Cancel', 'Cancelar')}
          </button>
          <button className="btn btn-primary" type="submit" disabled={savingAccount}>
            {savingAccount
              ? t('Saving…', 'Guardando…')
              : accountForm.id
                ? t('Save changes', 'Guardar cambios')
                : t('Create', 'Crear')}
          </button>
        </div>
      </form>
    );
  };

  const renderAccountSection = (
    kind: IntegrationKind,
    sectionId: string,
    title: string,
    description: string,
    addLabel: string,
    sectionVisible: boolean,
    nested = false,
  ) => {
    const list = visibleAccounts(kind, sectionVisible);
    const formOpen = accountForm?.kind === kind;
    const visible = sectionVisible || formOpen || list.length > 0;
    if (!visible) return null;
    const Wrapper = nested ? 'div' : 'section';
    const Heading = nested ? 'h3' : 'h2';
    return (
      <Wrapper id={sectionId} className={nested ? 'settings-subblock' : 'settings-block'}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <Heading>{title}</Heading>
            <p>{description}</p>
          </div>
          {!formOpen && (
            <button className="btn" type="button" onClick={() => openCreateAccount(kind)}>
              {addLabel}
            </button>
          )}
        </div>

        {loading ? (
          <Skeleton lines={2} height={18} />
        ) : list.length === 0 && !formOpen ? (
          <p className="connection-empty">{t('None configured yet.', 'Todavía no hay nada configurado.')}</p>
        ) : (
          <div className="connection-list">
            {list.map((account) => (
              <div className="connection-row" key={account.id}>
                <div className="connection-main">
                  <span>
                    <strong>{account.name}</strong>
                    <span className="badge badge-neutral connection-driver">
                      {account.kind === 'k8s' ? 'kubeconfig' : account.kind}
                    </span>
                  </span>
                  <span className="connection-meta">
                    {account.kind === 'github'
                      ? t(
                          '{count} repo(s)',
                          '{count} repo(s)',
                          {
                            count: Array.isArray(account.config.repos)
                              ? account.config.repos.length
                              : 0,
                          },
                        )
                      : account.kind === 'jira'
                        ? String(account.config.baseUrl ?? '—')
                        : [account.config.configPath, account.config.context]
                            .filter(Boolean)
                            .join(' · ') || '~/.kube/config'}
                  </span>
                </div>
                <div className="connection-actions">
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEditAccount(account)}
                  >
                    <Icon name="edit" width={14} height={14} />
                  </button>
                  <button
                    className="icon-btn connection-delete"
                    type="button"
                    title={t('Delete', 'Eliminar')}
                    aria-label={t('Delete', 'Eliminar')}
                    onClick={() => void removeAccount(account)}
                  >
                    <Icon name="x" width={14} height={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {formOpen && renderAccountForm(kind)}
      </Wrapper>
    );
  };

  const githubVisible =
    showGithub ||
    accountForm?.kind === 'github' ||
    visibleAccounts('github', showGithub).length > 0;
  const jiraVisible =
    showJira ||
    accountForm?.kind === 'jira' ||
    visibleAccounts('jira', showJira).length > 0;
  const k8sVisible =
    showKubernetes ||
    accountForm?.kind === 'k8s' ||
    visibleAccounts('k8s', showKubernetes).length > 0;

  const tocItems = useMemo(() => {
    const items: {
      id: string;
      label: string;
      children?: { id: string; label: string }[];
    }[] = [{ id: 'settings-profiles', label: t('Profiles', 'Perfiles') }];
    if (showAppearance) {
      items.push({ id: 'settings-appearance', label: t('Appearance', 'Apariencia') });
    }
    if (showApplication) {
      items.push({ id: 'settings-application', label: t('Application', 'Aplicación') });
    }
    if (showOrca) {
      items.push({ id: 'settings-orca', label: t('Agents', 'Agentes') });
    }
    if (showExperimental) {
      items.push({ id: 'settings-experimental', label: t('Experimental', 'Experimental') });
    }
    if (showSql) {
      items.push({ id: 'settings-sql', label: t('SQL connections', 'Conexiones SQL') });
    }
    if (showRedis) {
      items.push({ id: 'settings-redis', label: t('Redis connections', 'Conexiones Redis') });
    }
    if (showGit || githubVisible) {
      const children: { id: string; label: string }[] = [];
      if (showGitPrompts) {
        children.push({ id: 'settings-git-prompts', label: t('Review prompts', 'Prompts de revisión') });
      }
      if (githubVisible) {
        children.push({ id: 'settings-github', label: t('GitHub accounts', 'Cuentas de GitHub') });
      }
      items.push({
        id: 'settings-git',
        label: t('Git', 'Git'),
        children: children.length > 0 ? children : undefined,
      });
    }
    if (jiraVisible) {
      items.push({ id: 'settings-jira', label: t('Jira accounts', 'Cuentas de Jira') });
    }
    if (k8sVisible) {
      items.push({ id: 'settings-k8s', label: t('Kubernetes', 'Kubernetes') });
    }
    return items;
  }, [
    showAppearance,
    showApplication,
    showOrca,
    showExperimental,
    showSql,
    showRedis,
    showGit,
    showGitPrompts,
    githubVisible,
    jiraVisible,
    k8sVisible,
    t,
  ]);

  const flatTocIds = useMemo(
    () =>
      tocItems.flatMap((item) => [
        item.id,
        ...(item.children?.map((child) => child.id) ?? []),
      ]),
    [tocItems],
  );

  const [activeTocId, setActiveTocId] = useState<string>('settings-profiles');

  useEffect(() => {
    if (flatTocIds.length === 0) return;

    const updateActive = () => {
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 28;
      if (atBottom) {
        const last = flatTocIds[flatTocIds.length - 1];
        if (last) setActiveTocId(last);
        return;
      }

      let current = flatTocIds[0] ?? 'settings-profiles';
      for (const id of flatTocIds) {
        const el = document.getElementById(id);
        if (!el || el.hidden) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= 120) {
          current = id;
        }
      }
      setActiveTocId(current);
    };

    updateActive();
    window.addEventListener('scroll', updateActive, { passive: true });
    window.addEventListener('resize', updateActive);
    return () => {
      window.removeEventListener('scroll', updateActive);
      window.removeEventListener('resize', updateActive);
    };
  }, [flatTocIds]);

  const jumpToSection = (id: string) => {
    setActiveTocId(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="settings-page">

      <div className="settings-layout">
        <div className="settings-main">
          <ProfilePicker />

          {!anySectionVisible && (
            <p className="connection-empty">
              {t('No settings match “{query}”.', 'Ninguna configuración coincide con “{query}”.', {
                query: settingsSearch.trim(),
              })}
            </p>
          )}

          <section id="settings-appearance" className="settings-block" hidden={!showAppearance}>
            <div className="settings-block-head">
              <h2>{t('Appearance', 'Apariencia')}</h2>
              <p>
                {t(
                  'Choose how this profile looks in this browser.',
                  'Elegí cómo se ve este perfil en este navegador.',
                )}
              </p>
            </div>
            <ThemePicker />
            <div className="settings-subblock settings-language">
              <div className="settings-block-head">
                <h3>{t('Language', 'Idioma')}</h3>
                <p>
                  {t(
                    'Choose the language used across the interface.',
                    'Elegí el idioma que se usa en toda la interfaz.',
                  )}
                </p>
              </div>
              <LanguagePicker />
            </div>
          </section>

          <section id="settings-application" className="settings-block" hidden={!showApplication}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>{t('Application', 'Aplicación')}</h2>
            <p>
              {t(
                'Terminal, AWS, Kubernetes, OpenCode server settings, and the Home analysis prompt. The AWS page also lists the AWS profiles discovered in ~/.aws.',
                'Terminal, AWS, Kubernetes, configuración del servidor OpenCode y el prompt de análisis de Inicio. La página de AWS también lista los perfiles de AWS descubiertos en ~/.aws.',
              )}
            </p>
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            form="application-settings-form"
            disabled={savingApp || loading || !appForm}
          >
            {savingApp
              ? t('Saving…', 'Guardando…')
              : t('Save application settings', 'Guardar configuración de la aplicación')}
          </button>
        </div>

        {loading || !appForm ? (
          <Skeleton lines={4} height={18} />
        ) : (
          <form
            id="application-settings-form"
            className="connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveAppSettings();
            }}
          >
            <div className="form-grid">
              <label className="field">
                <span>{t('Terminal', 'Terminal')}</span>
                <select
                  value={appForm.terminalEnabled}
                  onChange={(event) =>
                    setAppForm({
                      ...appForm,
                      terminalEnabled: event.target.value as AppFormState['terminalEnabled'],
                    })
                  }
                >
                  <option value="auto">
                    {t('Auto (loopback only)', 'Automático (solo loopback)')}
                  </option>
                  <option value="true">{t('Enabled', 'Habilitado')}</option>
                  <option value="false">{t('Disabled', 'Deshabilitado')}</option>
                </select>
              </label>
              <label className="field">
                <span>{t('Default AWS region', 'Región de AWS por defecto')}</span>
                <input
                  value={appForm.awsRegion}
                  placeholder="us-east-1"
                  onChange={(event) =>
                    setAppForm({ ...appForm, awsRegion: event.target.value })
                  }
                />
              </label>
              <div className="field full settings-auth-keys">
                <div className="settings-auth-keys-head">
                  <span>{t('Authenticator keys', 'Keys del autenticador')}</span>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() =>
                      setAppForm({
                        ...appForm,
                        authenticatorKeys: [
                          ...appForm.authenticatorKeys,
                          { label: '', secret: '' },
                        ],
                      })
                    }
                  >
                    <Icon name="plus" width={12} height={12} />
                    {t('Add key', 'Agregar key')}
                  </button>
                </div>
                <span className="settings-field-hint">
                  {t(
                    'TOTP keys shown in DevUtils → Google Authenticator for this profile. Use the Base32 secret.',
                    'Keys TOTP que se muestran en DevUtils → Google Authenticator para este perfil. Usá el secret en Base32.',
                  )}
                </span>
                {appForm.authenticatorKeys.length === 0 ? (
                  <p className="settings-auth-empty">
                    {t('No authenticator keys yet.', 'Todavía no hay keys del autenticador.')}
                  </p>
                ) : (
                  <div className="settings-auth-key-list">
                    {appForm.authenticatorKeys.map((key, index) => (
                      <div className="settings-auth-key-row" key={index}>
                        <input
                          value={key.label}
                          placeholder={t('Service (GitHub, AWS…)', 'Servicio (GitHub, AWS…)')}
                          onChange={(event) =>
                            updateAuthenticatorKey(index, {
                              label: event.target.value,
                            })
                          }
                        />
                        <input
                          value={key.secret}
                          spellCheck={false}
                          placeholder={t('Base32 secret', 'Secret Base32')}
                          onChange={(event) =>
                            updateAuthenticatorKey(index, {
                              secret: event.target.value,
                            })
                          }
                        />
                        <button
                          className="icon-btn"
                          type="button"
                          onClick={() =>
                            setAppForm({
                              ...appForm,
                              authenticatorKeys: appForm.authenticatorKeys.filter(
                                (_, keyIndex) => keyIndex !== index,
                              ),
                            })
                          }
                          title={t('Remove key', 'Eliminar key')}
                          aria-label={t('Remove key', 'Eliminar key')}
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <label className="field full">
                <span>{t('Default kubeconfig path', 'Ruta de kubeconfig por defecto')}</span>
                <input
                  value={appForm.k8sConfigPath}
                  placeholder={t(
                    '~/.kube/config (accounts override this)',
                    '~/.kube/config (las cuentas pueden sobrescribirlo)',
                  )}
                  onChange={(event) =>
                    setAppForm({ ...appForm, k8sConfigPath: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('Default Kubernetes context', 'Contexto de Kubernetes por defecto')}</span>
                <input
                  value={appForm.k8sContext}
                  placeholder={t('optional', 'opcional')}
                  onChange={(event) =>
                    setAppForm({ ...appForm, k8sContext: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>{t('OpenCode server port', 'Puerto del servidor OpenCode')}</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={appForm.opencodePort}
                  placeholder="49374"
                  onChange={(event) =>
                    setAppForm({ ...appForm, opencodePort: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>{t('Default model', 'Modelo por defecto')}</span>
                {opencodeModelsError ? (
                  <input
                    value={appForm.opencodeModel}
                    placeholder="provider/model"
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeModel: event.target.value })
                    }
                  />
                ) : (
                  <select
                    value={appForm.opencodeModel}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeModel: event.target.value })
                    }
                  >
                    <option value="">{t('OpenCode default', 'Valor por defecto de OpenCode')}</option>
                    {appForm.opencodeModel &&
                      !opencodeModels.includes(appForm.opencodeModel) && (
                        <option value={appForm.opencodeModel}>
                          {appForm.opencodeModel}{' '}
                          {t('(not currently available)', '(no disponible actualmente)')}
                        </option>
                      )}
                    {opencodeModels.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>
                )}
                {opencodeModelsError && (
                  <span className="settings-field-hint">
                    {opencodeModelsError};{' '}
                    {t('enter provider/model manually.', 'ingresá provider/model manualmente.')}
                  </span>
                )}
              </label>
              <label className="field full">
                <span>{t('Home analysis prompt', 'Prompt de análisis de Inicio')}</span>
                <textarea
                  rows={10}
                  value={appForm.opencodeHomePrompt}
                  onChange={(event) =>
                    setAppForm({
                      ...appForm,
                      opencodeHomePrompt: event.target.value,
                    })
                  }
                />
                <span className="settings-field-hint">
                  {t(
                    'The Jira ticket, Orca worktrees and linked pull requests are appended automatically; PRs may not have a Jira link. Must return JSON with `state`, `todos`, `reason`, and `jiraUpdate`.',
                    'El ticket de Jira, los worktrees de Orca y los pull requests vinculados se agregan automáticamente; puede que los PRs no tengan un link de Jira. Debe devolver JSON con `state`, `todos`, `reason` y `jiraUpdate`.',
                  )}
                </span>
              </label>
            </div>

            <div className="settings-port-note">
              <div className="settings-port-note-head">
                <span>
                  {t('Pin the OpenCode service to this port', 'Fijar el servicio OpenCode a este puerto')}
                </span>
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => void copyOpenCodePortCommand()}
                >
                  {t('Copy commands', 'Copiar comandos')}
                </button>
              </div>
              <pre className="settings-port-command">
                <code>
                  {'opencode service set port '}
                  {appForm.opencodePort || '49374'}
                  {'\n'}
                  {'opencode service start'}
                </code>
              </pre>
            </div>

            {appError && <div className="alert mt">{appError}</div>}
          </form>
        )}
      </section>

      <section id="settings-orca" className="settings-block" hidden={!showOrca}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>{t('Agents', 'Agentes')}</h2>
            <p>
              {t(
                'Choose which Orca hosts and projects to show, and whether agent chats include tool calls.',
                'Elegí qué hosts y proyectos de Orca mostrar, y si los chats de agentes incluyen las llamadas a herramientas.',
              )}
            </p>
            <span className="settings-field-hint">
              {t(
                'Saved for the active profile.',
                'Se guarda por profile.',
              )}
            </span>
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            form="orca-settings-form"
            disabled={savingOrca || loading || !appForm}
          >
            {savingOrca
              ? t('Saving…', 'Guardando…')
              : t('Save agents settings', 'Guardar configuración de agentes')}
          </button>
        </div>

        {loading || !appForm ? (
          <Skeleton lines={3} height={18} />
        ) : (
          <form
            id="orca-settings-form"
            className="connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveOrcaSettings();
            }}
          >
            <div className="form-grid">
              <label className="field full">
                <span>{t('Host and project filters', 'Filtros de host y proyecto')}</span>
                <textarea
                  rows={5}
                  value={appForm.orcaProjectFilters}
                  placeholder={
                    'local:~/Dev/Hub/*\nLinux:/home/me/work/*'
                  }
                  onChange={(event) =>
                    setAppForm({
                      ...appForm,
                      orcaProjectFilters: event.target.value,
                    })
                  }
                />
                <span className="settings-field-hint">
                  {t(
                    'One pattern per line as host:path. Use * and ? as wildcards and ~ for the home folder. Match the host by its name (local, an environment name, or an SSH host). Leave empty to show every host and project.',
                    'Un patrón por línea con el formato host:ruta. Usá * y ? como wildcards y ~ para la carpeta home. El host se compara por su nombre (local, el nombre de un environment o un host SSH). Dejalo vacío para mostrar todos los hosts y proyectos.',
                  )}
                </span>
              </label>
              <div className="field full">
                <ToggleButton
                  checked={appForm.orcaShowToolCalls}
                  disabled={savingOrca}
                  label={t('Show tool calls', 'Mostrar llamadas a herramientas')}
                  onChange={(checked) =>
                    setAppForm({ ...appForm, orcaShowToolCalls: checked })
                  }
                />
                <span className="settings-field-hint">
                  {t(
                    'When disabled, agent conversations hide tool-call groups.',
                    'Cuando está desactivado, las conversaciones de agentes ocultan los grupos de llamadas a herramientas.',
                  )}
                </span>
              </div>
            </div>
            {orcaError && <div className="alert mt">{orcaError}</div>}
          </form>
        )}
      </section>

      <section id="settings-experimental" className="settings-block" hidden={!showExperimental}>
        <div className="settings-block-head">
          <h2>{t('Experimental', 'Experimental')}</h2>
          <p>
            {t(
              'Features that are still being tested.',
              'Funciones que todavía están en prueba.',
            )}
          </p>
        </div>
        {loading || !appForm ? (
          <Skeleton lines={1} height={18} />
        ) : (
          <div className="settings-experimental">
            <ToggleButton
              checked={appForm.tasksEnabled}
              disabled={savingExperimental}
              label={t('Enable Tasks', 'Habilitar Tareas')}
              onChange={(checked) => void updateTasksEnabled(checked)}
            />
            <p className="settings-field-hint">
              {t(
                'Shows the Tasks section in the sidebar and command palette. When disabled, Tasks is hidden from the app.',
                'Muestra la sección Tareas en la barra lateral y la paleta de comandos. Cuando está desactivada, Tareas se oculta de la app.',
              )}
            </p>
            {experimentalError && <div className="alert mt">{experimentalError}</div>}
          </div>
        )}
      </section>

      <section id="settings-sql" className="settings-block" hidden={!showSql}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>{t('SQL connections', 'Conexiones SQL')}</h2>
            <p>
              {t(
                'They are saved in the local configuration file. Passwords remain in that file.',
                'Se guardan en el archivo de configuración local. Las contraseñas permanecen en ese archivo.',
              )}
            </p>
          </div>
          {!form && (
            <button className="btn" type="button" onClick={openCreate}>
              {t('Add connection', 'Agregar conexión')}
            </button>
          )}
        </div>

        {error && <div className="alert">{error}</div>}

        {loading ? (
          <Skeleton lines={3} height={18} />
        ) : connections.length === 0 && !form ? (
          <p className="connection-empty">
            {t('No saved connections yet.', 'Todavía no hay conexiones guardadas.')}
          </p>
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
                    {summary(connection, t)}
                    {connection.username ? ` · ${connection.username}` : ''}
                    {connection.hasPassword ? ` · ${t('with password', 'con contraseña')}` : ''}
                  </span>
                </div>
                <div className="connection-actions">
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEdit(connection)}
                  >
                    <Icon name="edit" width={14} height={14} />
                  </button>
                  <button
                    className="icon-btn connection-delete"
                    type="button"
                    title={t('Delete', 'Eliminar')}
                    aria-label={t('Delete', 'Eliminar')}
                    onClick={() => void remove(connection)}
                  >
                    <Icon name="x" width={14} height={14} />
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
                <span>{t('Name', 'Nombre')}</span>
                <input
                  required
                  maxLength={80}
                  value={form.name}
                  placeholder={t('Production', 'Producción')}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                />
              </label>

              <label className="field">
                <span>{t('Driver', 'Driver')}</span>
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
                  <span>{t('File', 'Archivo')}</span>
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
                    <span>{t('Host', 'Host')}</span>
                    <input
                      required
                      value={form.host}
                      placeholder="localhost"
                      onChange={(event) => setForm({ ...form, host: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Port', 'Puerto')}</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={form.port}
                      onChange={(event) => setForm({ ...form, port: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Database', 'Base de datos')}</span>
                    <input
                      required
                      value={form.database}
                      placeholder="app"
                      onChange={(event) => setForm({ ...form, database: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Username', 'Usuario')}</span>
                    <input
                      value={form.username}
                      placeholder="postgres"
                      onChange={(event) => setForm({ ...form, username: event.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>{t('Password', 'Contraseña')}</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={form.password}
                      placeholder={
                        form.id ? t('Unchanged', 'Sin cambios') : t('Optional', 'Opcional')
                      }
                      onChange={(event) => setForm({ ...form, password: event.target.value })}
                    />
                  </label>

                  <ToggleButton
                    checked={form.ssl}
                    label={t('Use SSL', 'Usar SSL')}
                    onChange={(checked) => setForm({ ...form, ssl: checked })}
                  />
                </>
              )}
            </div>

            {formError && <div className="alert mt">{formError}</div>}

            <div className="form-actions">
              <button className="btn" type="button" onClick={() => setForm(null)}>
                {t('Cancel', 'Cancelar')}
              </button>
              <button className="btn btn-primary" type="submit" disabled={saving}>
                {saving
                  ? t('Saving…', 'Guardando…')
                  : form.id
                    ? t('Save changes', 'Guardar cambios')
                    : t('Create connection', 'Crear conexión')}
              </button>
            </div>
          </form>
        )}
      </section>

      <section id="settings-redis" className="settings-block" hidden={!showRedis}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>{t('Redis connections', 'Conexiones Redis')}</h2>
            <p>
              {t(
                'Browse keys and run Redis commands. Mark sensitive instances as read-only.',
                'Navegá claves y ejecutá comandos Redis. Marcá las instancias sensibles como solo lectura.',
              )}
            </p>
          </div>
          {!redisForm && (
            <button className="btn" type="button" onClick={openCreateRedis}>
              {t('Add Redis', 'Agregar Redis')}
            </button>
          )}
        </div>

        {loading ? (
          <Skeleton lines={2} height={18} />
        ) : redisConnections.length === 0 && !redisForm ? (
          <p className="connection-empty">
            {t('No saved Redis connections yet.', 'Todavía no hay conexiones Redis guardadas.')}
          </p>
        ) : (
          <div className="connection-list">
            {redisConnections.map((connection) => (
              <div className="connection-row" key={connection.id}>
                <div className="connection-main">
                  <span>
                    <strong>{connection.name}</strong>
                    <span className="badge badge-neutral connection-driver">
                      db{connection.db}
                    </span>
                    {connection.tls && (
                      <span className="badge badge-ok connection-driver">TLS</span>
                    )}
                    {connection.readOnly && (
                      <span className="badge badge-warn connection-driver">
                        {t('read-only', 'solo lectura')}
                      </span>
                    )}
                  </span>
                  <span className="connection-meta">
                    {connection.host}:{connection.port}
                    {connection.username ? ` · ${connection.username}` : ''}
                    {connection.hasPassword ? ` · ${t('with password', 'con contraseña')}` : ''}
                  </span>
                </div>
                <div className="connection-actions">
                  <Link className="btn btn-sm" to={`/redis?connection=${connection.id}`}>
                    {t('Open', 'Abrir')}
                  </Link>
                  <button
                    className="icon-btn"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEditRedis(connection)}
                  >
                    <Icon name="edit" width={14} height={14} />
                  </button>
                  <button
                    className="icon-btn connection-delete"
                    type="button"
                    title={t('Delete', 'Eliminar')}
                    aria-label={t('Delete', 'Eliminar')}
                    onClick={() => void removeRedis(connection)}
                  >
                    <Icon name="x" width={14} height={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {redisForm && (
          <form
            className="connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveRedis();
            }}
          >
            <div className="form-grid">
              <label className="field">
                <span>{t('Name', 'Nombre')}</span>
                <input
                  required
                  maxLength={80}
                  value={redisForm.name}
                  placeholder={t('Local Redis', 'Redis local')}
                  onChange={(event) => setRedisForm({ ...redisForm, name: event.target.value })}
                />
              </label>

              <label className="field">
                <span>{t('Host', 'Host')}</span>
                <input
                  required
                  value={redisForm.host}
                  placeholder="localhost"
                  onChange={(event) => setRedisForm({ ...redisForm, host: event.target.value })}
                />
              </label>

              <label className="field">
                <span>{t('Port', 'Puerto')}</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={redisForm.port}
                  onChange={(event) => setRedisForm({ ...redisForm, port: event.target.value })}
                />
              </label>

              <label className="field">
                <span>{t('Database index', 'Índice de base de datos')}</span>
                <input
                  type="number"
                  min={0}
                  max={128}
                  value={redisForm.db}
                  onChange={(event) => setRedisForm({ ...redisForm, db: event.target.value })}
                />
              </label>

              <label className="field">
                <span>{t('Username (ACL)', 'Usuario (ACL)')}</span>
                <input
                  value={redisForm.username}
                  placeholder={t('Optional', 'Opcional')}
                  onChange={(event) =>
                    setRedisForm({ ...redisForm, username: event.target.value })
                  }
                />
              </label>

              <label className="field">
                <span>{t('Password', 'Contraseña')}</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={redisForm.password}
                  placeholder={
                    redisForm.id ? t('Unchanged', 'Sin cambios') : t('Optional', 'Opcional')
                  }
                  onChange={(event) =>
                    setRedisForm({ ...redisForm, password: event.target.value })
                  }
                />
              </label>

              <ToggleButton
                checked={redisForm.tls}
                label={t('Use TLS', 'Usar TLS')}
                onChange={(checked) => setRedisForm({ ...redisForm, tls: checked })}
              />

              <ToggleButton
                checked={redisForm.readOnly}
                label={t(
                  'Read-only (block write commands)',
                  'Solo lectura (bloquear comandos de escritura)',
                )}
                onChange={(checked) =>
                  setRedisForm({ ...redisForm, readOnly: checked })
                }
              />
            </div>

            {redisFormError && <div className="alert mt">{redisFormError}</div>}

            <div className="form-actions">
              <button className="btn" type="button" onClick={() => setRedisForm(null)}>
                {t('Cancel', 'Cancelar')}
              </button>
              <button className="btn btn-primary" type="submit" disabled={savingRedis}>
                {savingRedis
                  ? t('Saving…', 'Guardando…')
                  : redisForm.id
                    ? t('Save changes', 'Guardar cambios')
                    : t('Create connection', 'Crear conexión')}
              </button>
            </div>
          </form>
        )}
      </section>

      <section id="settings-git" className="settings-block" hidden={!(showGit || githubVisible)}>
        <div className="settings-block-head">
          <h2>{t('Git', 'Git')}</h2>
          <p>
            {t(
              'Pull request review prompts and GitHub accounts used by the dashboard.',
              'Prompts de revisión de pull requests y cuentas de GitHub usadas por el dashboard.',
            )}
          </p>
        </div>

        <div id="settings-git-prompts" className="settings-subblock" hidden={!showGitPrompts}>
          <div className="settings-block-head settings-block-head-row">
            <div>
              <h3>{t('Review prompts', 'Prompts de revisión')}</h3>
              <p>
                {t(
                  'Prompts for the Basic, Guided, and AI review tabs. The PR title, description, and diff are appended automatically.',
                  'Prompts para las pestañas de revisión Básica, Guiada e IA. El título, la descripción y el diff del PR se agregan automáticamente.',
                )}
              </p>
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              form="git-prompts-form"
              disabled={savingGitPrompts || loading || !appForm}
            >
              {savingGitPrompts ? t('Saving…', 'Guardando…') : t('Save prompts', 'Guardar prompts')}
            </button>
          </div>

          {loading || !appForm ? (
            <Skeleton lines={4} height={18} />
          ) : (
            <form
              id="git-prompts-form"
              className="connection-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveGitPrompts();
              }}
            >
              <div className="form-grid">
                <label className="field full">
                  <span>{t('Basic prompt', 'Prompt básico')}</span>
                  <textarea
                    rows={6}
                    value={appForm.opencodeBasicPrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeBasicPrompt: event.target.value })
                    }
                  />
                  <span className="settings-field-hint">
                    {t(
                      'Must return JSON with `summary`, `hideFiles`, and `hideHunks`.',
                      'Debe devolver JSON con `summary`, `hideFiles` y `hideHunks`.',
                    )}
                  </span>
                </label>
                <label className="field full">
                  <span>{t('Guided prompt', 'Prompt guiado')}</span>
                  <textarea
                    rows={6}
                    value={appForm.opencodeGuidePrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeGuidePrompt: event.target.value })
                    }
                  />
                </label>
                <label className="field full">
                  <span>{t('AI prompt', 'Prompt de IA')}</span>
                  <textarea
                    rows={6}
                    value={appForm.opencodeAiPrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeAiPrompt: event.target.value })
                    }
                  />
                </label>
              </div>

              {gitPromptsError && <div className="alert mt">{gitPromptsError}</div>}
            </form>
          )}
        </div>

        {renderAccountSection(
          'github',
          'settings-github',
          t('GitHub accounts', 'Cuentas de GitHub'),
          t(
            'Tokens and repositories for GitHub. Each account has its own rate limit and permissions.',
            'Tokens y repositorios para GitHub. Cada cuenta tiene su propio límite de uso y permisos.',
          ),
          t('Add GitHub account', 'Agregar cuenta de GitHub'),
          showGithub,
          true,
        )}
      </section>

      {renderAccountSection(
        'jira',
        'settings-jira',
        t('Jira accounts', 'Cuentas de Jira'),
        t('Jira instances and credentials.', 'Instancias y credenciales de Jira.'),
        t('Add Jira account', 'Agregar cuenta de Jira'),
        showJira,
      )}

      {renderAccountSection(
        'k8s',
        'settings-k8s',
        t('Kubernetes', 'Kubernetes'),
        t(
          'Kubeconfig files and optional default contexts. This is not an account: it points at a local .yml file.',
          'Archivos kubeconfig y contextos por defecto opcionales. Esto no es una cuenta: apunta a un archivo .yml local.',
        ),
        t('Add kubeconfig', 'Agregar kubeconfig'),
        showKubernetes,
      )}
        </div>

        <aside
          className="settings-toc"
          aria-label={t('Settings search and sections', 'Búsqueda y secciones de configuración')}
        >
          <div className="tree-filter-wrap settings-search">
            <Icon name="search" width={13} height={13} className="tree-filter-icon" />
            <input
              className="tree-filter-input"
              value={settingsSearch}
              placeholder={t('Search settings…', 'Buscar en la configuración…')}
              onChange={(event) => setSettingsSearch(event.target.value)}
            />
          </div>
          {tocItems.length > 0 && (
            <>
              <strong className="settings-toc-title">
                {t('On this page', 'En esta página')}
              </strong>
              <hr className="settings-toc-divider" />
              <nav>
                <ul className="settings-toc-list">
                  {tocItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`settings-toc-link${
                          activeTocId === item.id ? ' is-active' : ''
                        }`}
                        onClick={() => jumpToSection(item.id)}
                      >
                        {item.label}
                      </button>
                      {item.children && item.children.length > 0 && (
                        <ul className="settings-toc-sublist">
                          {item.children.map((child) => (
                            <li key={child.id}>
                              <button
                                type="button"
                                className={`settings-toc-link is-sub${
                                  activeTocId === child.id ? ' is-active' : ''
                                }`}
                                onClick={() => jumpToSection(child.id)}
                              >
                                {child.label}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
