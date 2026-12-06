import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import { ThemePicker } from '../theme';
import { useUI } from '../ui';
import { activateProfile, activeProfileId } from '../lib/profile';
import {
  applyAccent,
  cacheAccent,
  currentAccent,
  normalizeAccent,
  PASTEL_COLORS,
} from '../lib/accent';
import {
  api,
  type AppSettings,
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
  awsRegion: string;
  k8sConfigPath: string;
  k8sContext: string;
  opencodePort: string;
  opencodeModel: string;
  opencodeGuidePrompt: string;
  opencodeAiPrompt: string;
  opencodeBasicPrompt: string;
  opencodeHomePrompt: string;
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

function summary(connection: DbConnection): string {
  if (connection.driver === 'sqlite') return connection.filePath ?? 'no file';
  return `${connection.host ?? '—'}:${connection.port ?? '—'}/${connection.database ?? '—'}`;
}

function ProfilePicker() {
  const [profiles, setProfiles] = useState<SettingsProfile[]>([]);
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
  const profileColor = normalizeAccent(currentProfile?.color ?? null);
  const customColor = Boolean(
    profileColor && !PASTEL_COLORS.some((color) => color.hex === profileColor),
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
      setError(err instanceof Error ? err.message : 'Could not export the profile');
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
      setError(err instanceof Error ? err.message : 'Could not import the profile');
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
      setError(err instanceof Error ? err.message : 'Could not delete the profile');
    } finally {
      setSaving(false);
    }
  };

  const saveColor = (value: string | null) => {
    const color = normalizeAccent(value);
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
      setError(error instanceof Error ? error.message : 'Could not select the profile');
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
      setError(error instanceof Error ? error.message : 'Could not create the profile');
    } finally {
      setSaving(false);
    }
  };

  const available = profiles.some(({ id }) => id === activeProfileId);

  return (
    <section id="settings-profiles" className="settings-block">
      <div className="settings-block-head settings-block-head-row">
        <h2>Profiles</h2>
        <div className="profile-head-actions">
          <button
            className="btn"
            type="button"
            disabled={!currentProfile || transferBusy}
            title="Download this profile as JSON, including credentials"
            onClick={() => void exportProfile()}
          >
            {transferBusy ? '…' : 'Export'}
          </button>
          <button
            className="btn"
            type="button"
            disabled={transferBusy}
            title="Create a new profile from an exported JSON file"
            onClick={() => importInput.current?.click()}
          >
            Import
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
                ? 'The main profile cannot be deleted'
                : 'Delete the active profile'
            }
            onClick={() => {
              setError(null);
              setDeleteName('');
              setDeleteOpen(true);
            }}
          >
            Delete profile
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
            <Icon name="plus" /> New profile
          </button>
        </div>
      </div>
      <label className="field">
        <span>Active profile</span>
        <select
          value={available ? String(activeProfileId) : ''}
          disabled={profiles.length === 0 || saving}
          onChange={(event) => select(Number(event.target.value))}
        >
          {!available && (
            <option value="" disabled>
              {profiles.length ? 'Select a profile' : error ? 'Profiles unavailable' : 'Loading profiles…'}
            </option>
          )}
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name} · {profile.isWork ? 'Trabajo' : 'Personal'}
            </option>
          ))}
        </select>
      </label>
      <div className="profile-color">
        <div className="profile-color-head">
          <span className="profile-color-title">Color</span>
        </div>
        <div className="profile-swatches">
          {PASTEL_COLORS.map((color) => (
            <button
              key={color.hex}
              className={`profile-swatch${profileColor === color.hex ? ' is-active' : ''}`}
              type="button"
              title={color.name}
              aria-label={color.name}
              style={{ background: color.hex }}
              onClick={() => saveColor(color.hex)}
            />
          ))}
          <label
            className={`profile-swatch-custom${customColor ? ' is-active' : ''}`}
            title="Custom color"
            style={
              customColor && profileColor
                ? { background: profileColor, borderStyle: 'solid' }
                : undefined
            }
          >
            <input
              type="color"
              value={profileColor ?? currentAccent()}
              onChange={(event) => saveColor(event.target.value)}
            />
            {!customColor && <span aria-hidden="true">+</span>}
          </label>
        </div>
      </div>
      <label className="field profile-kind">
        <span>Tipo de perfil</span>
        <select
          value={currentProfile?.isWork ? 'work' : 'personal'}
          disabled={!currentProfile || saving}
          onChange={(event) => saveIsWork(event.target.value === 'work')}
        >
          <option value="personal">Personal</option>
          <option value="work">Trabajo</option>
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
            <span>Profile name</span>
            <input
              required
              maxLength={80}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select
              value={newIsWork ? 'work' : 'personal'}
              onChange={(event) => setNewIsWork(event.target.value === 'work')}
            >
              <option value="personal">Personal</option>
              <option value="work">Trabajo</option>
            </select>
          </label>
          <div className="form-actions">
            <button className="btn" type="button" disabled={saving} onClick={() => setNewName(null)}>
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={saving || !newName.trim()}>
              Create profile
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
            aria-label="Delete profile"
          >
            <header className="drawer-head">
              <div>
                <h2>Delete profile</h2>
                <p className="muted mono">{currentProfile.name}</p>
              </div>
              <button
                className="icon-btn"
                type="button"
                onClick={() => setDeleteOpen(false)}
                disabled={saving}
                aria-label="Close"
              >
                ✕
              </button>
            </header>

            <div className="confirm-body">
              <p>
                This removes the profile and everything it owns: queries, folders, notes, HTTP
                requests, connections, and accounts.
              </p>
              <p>
                Type <code>{currentProfile.name}</code> to confirm:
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
                Cancel
              </button>
              <button
                className="btn btn-danger-solid"
                type="button"
                disabled={saving || deleteName.trim() !== currentProfile.name}
                onClick={() => void removeProfile()}
              >
                {saving ? 'Deleting…' : 'Delete profile'}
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
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [redisConnections, setRedisConnections] = useState<RedisConnection[]>([]);
  const [accounts, setAccounts] = useState<IntegrationAccount[]>([]);
  const [settingsSearch, setSettingsSearch] = useState('');
  const [appForm, setAppForm] = useState<AppFormState | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [savingApp, setSavingApp] = useState(false);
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
          err instanceof Error ? err.message : 'Could not list OpenCode models',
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
        awsRegion: app.awsRegion,
        k8sConfigPath: app.k8sConfigPath,
        k8sContext: app.k8sContext,
        opencodePort: String(app.opencodePort),
        opencodeModel: app.opencodeModel,
        opencodeGuidePrompt: app.opencodeGuidePrompt,
        opencodeAiPrompt: app.opencodeAiPrompt,
        opencodeBasicPrompt: app.opencodeBasicPrompt,
        opencodeHomePrompt: app.opencodeHomePrompt,
      });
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
        ui.toast('SQL connection updated', 'ok');
      } else {
        await api.settings.connections.create(input);
        ui.toast('SQL connection created', 'ok');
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
    const ok = await ui.confirm({
      title: 'Delete SQL connection',
      message: `Delete "${connection.name}"?`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.connections.remove(connection.id);
      await load();
      ui.toast(`Deleted "${connection.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the connection');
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
        ui.toast('Redis connection updated', 'ok');
      } else {
        await api.settings.redis.create(input);
        ui.toast('Redis connection created', 'ok');
      }
      setRedisForm(null);
      await load();
    } catch (err) {
      setRedisFormError(err instanceof Error ? err.message : 'Could not save Redis connection');
    } finally {
      setSavingRedis(false);
    }
  };

  const saveAppSettings = async () => {
    if (!appForm) return;
    const port = Number(appForm.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setAppError('OpenCode port must be an integer between 1 and 65535.');
      return;
    }
    setSavingApp(true);
    setAppError(null);
    try {
      const updated = await api.settings.app.update({
        terminalEnabled: appForm.terminalEnabled,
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
              awsRegion: updated.awsRegion,
              k8sConfigPath: updated.k8sConfigPath,
              k8sContext: updated.k8sContext,
              opencodePort: String(updated.opencodePort),
              opencodeModel: updated.opencodeModel,
              opencodeHomePrompt: updated.opencodeHomePrompt,
            }
          : current,
      );
      ui.toast('Application settings saved', 'ok');
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Could not save application settings');
    } finally {
      setSavingApp(false);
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
      ui.toast('Review prompts saved', 'ok');
    } catch (err) {
      setGitPromptsError(
        err instanceof Error ? err.message : 'Could not save the review prompts',
      );
    } finally {
      setSavingGitPrompts(false);
    }
  };

  const copyOpenCodePortCommand = async () => {
    if (!appForm) return;
    const port = Number(appForm.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      ui.toast('Enter a valid OpenCode port first', 'danger');
      return;
    }
    const command = `opencode service set port ${port}\nopencode service start`;
    try {
      await navigator.clipboard.writeText(command);
      ui.toast('OpenCode commands copied', 'ok');
    } catch {
      ui.toast('Could not copy the commands', 'danger');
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
        ui.toast('Account updated', 'ok');
      } else {
        await api.settings.accounts.create({
          kind: accountForm.kind,
          name: accountForm.name,
          config,
        });
        ui.toast('Account created', 'ok');
      }
      setAccountForm(null);
      await load();
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Could not save the account');
    } finally {
      setSavingAccount(false);
    }
  };

  const removeAccount = async (account: IntegrationAccount) => {
    const ok = await ui.confirm({
      title: 'Delete integration account',
      message: `Delete "${account.name}"? This does not delete any remote data.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.accounts.remove(account.id);
      await load();
      ui.toast(`Deleted "${account.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the account');
    }
  };

  const removeRedis = async (connection: RedisConnection) => {
    const ok = await ui.confirm({
      title: 'Delete Redis connection',
      message: `Delete "${connection.name}"?`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.settings.redis.remove(connection.id);
      await load();
      ui.toast(`Deleted "${connection.name}"`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete Redis connection');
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
  const showAppearance = matchesText('appearance theme system light dark browser');
  const showApplication = matchesText(
    'application terminal aws profile region kubernetes kubeconfig context opencode port server home jira orca prompt',
  );
  const showGitPrompts = matchesText(
    'git prompt prompts opencode review guided ai basic',
  );
  const showGithub = matchesText(
    'git github account accounts token repositories repos api graphql',
  );
  const showGit = showGitPrompts || showGithub;
  const showJira = matchesText(
    'jira account base url email token api version',
  );
  const showKubernetes = matchesText('kubernetes kubeconfig cluster context');
  const showSql =
    matchesText('sql connections postgres mysql sqlite host database password') ||
    connections.some((connection) =>
      matchesText(
        `${connection.name} ${connection.driver} ${connection.host ?? ''} ${connection.database ?? ''}`,
      ),
    );
  const showRedis =
    matchesText('redis connections cache host port password tls') ||
    redisConnections.some((connection) =>
      matchesText(`${connection.name} ${connection.host} ${connection.port}`),
    );
  const anySectionVisible =
    matchesText('active profiles switch create new') ||
    showAppearance ||
    showApplication ||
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
            <span>Name</span>
            <input
              required
              maxLength={80}
              value={accountForm.name}
              placeholder={kind === 'github' ? 'Work GitHub' : kind === 'jira' ? 'Work Jira' : 'Production'}
              onChange={(event) =>
                setAccountForm({ ...accountForm, name: event.target.value })
              }
            />
          </label>

          {kind === 'github' && (
            <>
              <label className="field full">
                <span>Token</span>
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
                <span>Repositories (comma-separated)</span>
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
                <span>Base URL</span>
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
                <span>Email</span>
                <input
                  value={accountForm.email}
                  placeholder="you@yourcompany.com"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, email: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>API token</span>
                <input
                  required
                  value={accountForm.apiToken}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, apiToken: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>API version</span>
                <select
                  value={accountForm.apiVersion}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, apiVersion: event.target.value })
                  }
                >
                  <option value="3">3 (Cloud)</option>
                  <option value="2">2 (Server/DC)</option>
                </select>
              </label>
              <label className="field">
                <span>Auth</span>
                <select
                  value={accountForm.authMode}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, authMode: event.target.value })
                  }
                >
                  <option value="auto">Auto</option>
                  <option value="basic">Basic (email + token/password)</option>
                  <option value="bearer">Bearer (Server/DC personal access token)</option>
                </select>
              </label>
              <label className="field full">
                <span>Projects</span>
                <input
                  value={accountForm.projects}
                  placeholder="*"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, projects: event.target.value })
                  }
                />
                <span className="muted">Comma-separated project keys. * or empty = all projects.</span>
              </label>
            </>
          )}

          {kind === 'k8s' && (
            <>
              <label className="field full">
                <span>Kubeconfig path</span>
                <input
                  value={accountForm.configPath}
                  placeholder="~/.kube/config"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, configPath: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>Default context</span>
                <input
                  value={accountForm.context}
                  placeholder="my-context (optional)"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, context: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Refresh</span>
                <select
                  value={accountForm.refreshMode}
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, refreshMode: event.target.value })
                  }
                >
                  <option value="aws-eks">AWS EKS (update-kubeconfig)</option>
                  <option value="custom">Custom command</option>
                  <option value="none">None</option>
                </select>
              </label>
              {accountForm.refreshMode === 'custom' && (
                <label className="field full">
                  <span>Refresh command</span>
                  <input
                    value={accountForm.refreshCommand}
                    placeholder="aws eks update-kubeconfig --kubeconfig ... --name ..."
                    onChange={(event) =>
                      setAccountForm({ ...accountForm, refreshCommand: event.target.value })
                    }
                  />
                  <span className="muted">
                    Runs with <code>/bin/sh -c</code> when you press Update kubeconfig.
                  </span>
                </label>
              )}
            </>
          )}
        </div>

        {accountError && <div className="alert mt">{accountError}</div>}

        <div className="form-actions">
          <button className="btn" type="button" onClick={() => setAccountForm(null)}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={savingAccount}>
            {savingAccount ? 'Saving…' : accountForm.id ? 'Save changes' : 'Create'}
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
          <p className="connection-empty">None configured yet.</p>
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
                      ? `${Array.isArray(account.config.repos) ? account.config.repos.length : 0} repo(s)`
                      : account.kind === 'jira'
                        ? String(account.config.baseUrl ?? '—')
                        : [account.config.configPath, account.config.context]
                            .filter(Boolean)
                            .join(' · ') || '~/.kube/config'}
                  </span>
                </div>
                <div className="connection-actions">
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => openEditAccount(account)}
                  >
                    Edit
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    type="button"
                    onClick={() => void removeAccount(account)}
                  >
                    Delete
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
    }[] = [{ id: 'settings-profiles', label: 'Profiles' }];
    if (showAppearance) items.push({ id: 'settings-appearance', label: 'Appearance' });
    if (showApplication) items.push({ id: 'settings-application', label: 'Application' });
    if (showSql) items.push({ id: 'settings-sql', label: 'SQL connections' });
    if (showRedis) items.push({ id: 'settings-redis', label: 'Redis connections' });
    if (showGit || githubVisible) {
      const children: { id: string; label: string }[] = [];
      if (showGitPrompts) {
        children.push({ id: 'settings-git-prompts', label: 'Review prompts' });
      }
      if (githubVisible) {
        children.push({ id: 'settings-github', label: 'GitHub accounts' });
      }
      items.push({
        id: 'settings-git',
        label: 'Git',
        children: children.length > 0 ? children : undefined,
      });
    }
    if (jiraVisible) items.push({ id: 'settings-jira', label: 'Jira accounts' });
    if (k8sVisible) items.push({ id: 'settings-k8s', label: 'Kubernetes kubeconfigs' });
    return items;
  }, [
    showAppearance,
    showApplication,
    showSql,
    showRedis,
    showGit,
    showGitPrompts,
    githubVisible,
    jiraVisible,
    k8sVisible,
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
      <PageHeader
        icon="settings"
        title="Settings"
        subtitle="Preferences and dashboard connections."
        actions={
          <div className="tree-filter-wrap settings-search">
            <Icon name="search" width={13} height={13} className="tree-filter-icon" />
            <input
              className="tree-filter-input"
              value={settingsSearch}
              placeholder="Search settings…"
              onChange={(event) => setSettingsSearch(event.target.value)}
            />
          </div>
        }
      />

      <div className="settings-layout">
        <div className="settings-main">
          <ProfilePicker />

          {!anySectionVisible && (
            <p className="connection-empty">No settings match “{settingsSearch.trim()}”.</p>
          )}

          <section id="settings-appearance" className="settings-block" hidden={!showAppearance}>
            <div className="settings-block-head">
              <h2>Appearance</h2>
              <p>Choose how this profile looks in this browser.</p>
            </div>
            <ThemePicker />
          </section>

          <section id="settings-application" className="settings-block" hidden={!showApplication}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>Application</h2>
            <p>
              Terminal, AWS, Kubernetes, OpenCode server settings, and the Home
              analysis prompt. The AWS page also lists the AWS profiles
              discovered in ~/.aws.
            </p>
          </div>
          <button
            className="btn btn-primary"
            type="submit"
            form="application-settings-form"
            disabled={savingApp || loading || !appForm}
          >
            {savingApp ? 'Saving…' : 'Save application settings'}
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
                <span>Terminal</span>
                <select
                  value={appForm.terminalEnabled}
                  onChange={(event) =>
                    setAppForm({
                      ...appForm,
                      terminalEnabled: event.target.value as AppFormState['terminalEnabled'],
                    })
                  }
                >
                  <option value="auto">Auto (loopback only)</option>
                  <option value="true">Enabled</option>
                  <option value="false">Disabled</option>
                </select>
              </label>
              <label className="field">
                <span>Default AWS region</span>
                <input
                  value={appForm.awsRegion}
                  placeholder="us-east-1"
                  onChange={(event) =>
                    setAppForm({ ...appForm, awsRegion: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>Default kubeconfig path</span>
                <input
                  value={appForm.k8sConfigPath}
                  placeholder="~/.kube/config (accounts override this)"
                  onChange={(event) =>
                    setAppForm({ ...appForm, k8sConfigPath: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Default Kubernetes context</span>
                <input
                  value={appForm.k8sContext}
                  placeholder="optional"
                  onChange={(event) =>
                    setAppForm({ ...appForm, k8sContext: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>OpenCode server port</span>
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
                <span>Default model</span>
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
                    <option value="">OpenCode default</option>
                    {appForm.opencodeModel &&
                      !opencodeModels.includes(appForm.opencodeModel) && (
                        <option value={appForm.opencodeModel}>
                          {appForm.opencodeModel} (not currently available)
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
                    {opencodeModelsError}; enter provider/model manually.
                  </span>
                )}
              </label>
              <label className="field full">
                <span>Home analysis prompt</span>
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
                  The Jira ticket, Orca worktrees and linked pull requests are
                  appended automatically; PRs may not have a Jira link. Must
                  return JSON with `state`, `todos`, `reason`, and `jiraUpdate`.
                </span>
              </label>
            </div>

            <div className="settings-port-note">
              <div className="settings-port-note-head">
                <span>Pin the OpenCode service to this port</span>
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => void copyOpenCodePortCommand()}
                >
                  Copy commands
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

      <section id="settings-sql" className="settings-block" hidden={!showSql}>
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
          <Skeleton lines={3} height={18} />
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

      <section id="settings-redis" className="settings-block" hidden={!showRedis}>
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>Redis connections</h2>
            <p>Browse keys and run Redis commands. Mark sensitive instances as read-only.</p>
          </div>
          {!redisForm && (
            <button className="btn" type="button" onClick={openCreateRedis}>
              Add Redis
            </button>
          )}
        </div>

        {loading ? (
          <Skeleton lines={2} height={18} />
        ) : redisConnections.length === 0 && !redisForm ? (
          <p className="connection-empty">No saved Redis connections yet.</p>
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
                      <span className="badge badge-warn connection-driver">read-only</span>
                    )}
                  </span>
                  <span className="connection-meta">
                    {connection.host}:{connection.port}
                    {connection.username ? ` · ${connection.username}` : ''}
                    {connection.hasPassword ? ' · with password' : ''}
                  </span>
                </div>
                <div className="connection-actions">
                  <Link className="btn btn-sm" to={`/redis?connection=${connection.id}`}>
                    Open
                  </Link>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => openEditRedis(connection)}
                  >
                    Edit
                  </button>
                  <button
                    className="btn btn-sm btn-danger"
                    type="button"
                    onClick={() => void removeRedis(connection)}
                  >
                    Delete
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
                <span>Name</span>
                <input
                  required
                  maxLength={80}
                  value={redisForm.name}
                  placeholder="Local Redis"
                  onChange={(event) => setRedisForm({ ...redisForm, name: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Host</span>
                <input
                  required
                  value={redisForm.host}
                  placeholder="localhost"
                  onChange={(event) => setRedisForm({ ...redisForm, host: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Port</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={redisForm.port}
                  onChange={(event) => setRedisForm({ ...redisForm, port: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Database index</span>
                <input
                  type="number"
                  min={0}
                  max={128}
                  value={redisForm.db}
                  onChange={(event) => setRedisForm({ ...redisForm, db: event.target.value })}
                />
              </label>

              <label className="field">
                <span>Username (ACL)</span>
                <input
                  value={redisForm.username}
                  placeholder="Optional"
                  onChange={(event) =>
                    setRedisForm({ ...redisForm, username: event.target.value })
                  }
                />
              </label>

              <label className="field">
                <span>Password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={redisForm.password}
                  placeholder={redisForm.id ? 'Unchanged' : 'Optional'}
                  onChange={(event) =>
                    setRedisForm({ ...redisForm, password: event.target.value })
                  }
                />
              </label>

              <label className="check">
                <input
                  type="checkbox"
                  checked={redisForm.tls}
                  onChange={(event) => setRedisForm({ ...redisForm, tls: event.target.checked })}
                />
                Use TLS
              </label>

              <label className="check">
                <input
                  type="checkbox"
                  checked={redisForm.readOnly}
                  onChange={(event) =>
                    setRedisForm({ ...redisForm, readOnly: event.target.checked })
                  }
                />
                Read-only (block write commands)
              </label>
            </div>

            {redisFormError && <div className="alert mt">{redisFormError}</div>}

            <div className="form-actions">
              <button className="btn" type="button" onClick={() => setRedisForm(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" type="submit" disabled={savingRedis}>
                {savingRedis ? 'Saving…' : redisForm.id ? 'Save changes' : 'Create connection'}
              </button>
            </div>
          </form>
        )}
      </section>

      <section id="settings-git" className="settings-block" hidden={!(showGit || githubVisible)}>
        <div className="settings-block-head">
          <h2>Git</h2>
          <p>Pull request review prompts and GitHub accounts used by the dashboard.</p>
        </div>

        <div id="settings-git-prompts" className="settings-subblock" hidden={!showGitPrompts}>
          <div className="settings-block-head settings-block-head-row">
            <div>
              <h3>Review prompts</h3>
              <p>
                Prompts for the Basic, Guided, and AI review tabs. The PR title,
                description, and diff are appended automatically.
              </p>
            </div>
            <button
              className="btn btn-primary"
              type="submit"
              form="git-prompts-form"
              disabled={savingGitPrompts || loading || !appForm}
            >
              {savingGitPrompts ? 'Saving…' : 'Save prompts'}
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
                  <span>Basic prompt</span>
                  <textarea
                    rows={6}
                    value={appForm.opencodeBasicPrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeBasicPrompt: event.target.value })
                    }
                  />
                  <span className="settings-field-hint">
                    Must return JSON with `summary`, `hideFiles`, and `hideHunks`.
                  </span>
                </label>
                <label className="field full">
                  <span>Guided prompt</span>
                  <textarea
                    rows={6}
                    value={appForm.opencodeGuidePrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeGuidePrompt: event.target.value })
                    }
                  />
                </label>
                <label className="field full">
                  <span>AI prompt</span>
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
          'GitHub accounts',
          'Tokens and repositories for GitHub. Each account has its own rate limit and permissions.',
          'Add GitHub account',
          showGithub,
          true,
        )}
      </section>

      {renderAccountSection(
        'jira',
        'settings-jira',
        'Jira accounts',
        'Jira instances and credentials.',
        'Add Jira account',
        showJira,
      )}

      {renderAccountSection(
        'k8s',
        'settings-k8s',
        'Kubernetes kubeconfigs',
        'Kubeconfig files and optional default contexts. This is not an account: it points at a local .yml file.',
        'Add kubeconfig',
        showKubernetes,
      )}
        </div>

        {tocItems.length > 0 && (
          <aside className="settings-toc" aria-label="On this page">
            <strong className="settings-toc-title">On this page</strong>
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
          </aside>
        )}
      </div>
    </div>
  );
}
