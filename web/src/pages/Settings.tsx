import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Skeleton, ToggleButton } from '../components';
import { Icon } from '../icons';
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
  type XjCliStatus,
} from '../lib/api';
import { useAppSettings } from '../lib/appSettings';
import { AgentsRailPositionPicker } from '../lib/agentsRail';
import { SidebarEntriesPicker } from '../SidebarEntriesPicker';
import { LanguagePicker, useI18n, type I18nContextValue } from '../lib/i18n';
import { activateProfile, activeProfileId } from '../lib/profile';
import { totpKeyLabel } from '../lib/totp';
import { useSetViewContext } from '../lib/viewContext';
import { QrImportModal } from '../QrImportModal';
import {
  refreshSamlAccounts,
  readSelectedAuthenticator,
  useSamlAccounts,
  writeSelectedAuthenticator,
} from '../SamlLogin';
import { ThemePicker } from '../theme';
import { useUI } from '../ui';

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
  tableEnabled: boolean;
  awsRegion: string;
  awsProfileFilters: string;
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
  orcaRecentChatsLimit: string;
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

function driverShortLabel(driver: DbDriver): string {
  if (driver === 'postgres') return 'PG';
  if (driver === 'mysql') return 'MySQL';
  return 'SQLite';
}

/* ========================================================================= */
/* Profiles Section                                                          */
/* ========================================================================= */

function ProfileSection({
  profiles,
  setProfiles,
  hidden,
}: {
  profiles: SettingsProfile[];
  setProfiles: React.Dispatch<React.SetStateAction<SettingsProfile[]>>;
  hidden: boolean;
}) {
  const { t } = useI18n();
  const ui = useUI();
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
    if (!currentProfile || savingName || !name || name === currentProfile.name) return;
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
      link.download = `xj-profile-${currentProfile.name
        .replace(/[^a-z0-9]+/gi, '-')
        .toLowerCase()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      ui.toast(t('Profile exported', 'Perfil exportado'), 'ok');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not export the profile', 'No se pudo exportar el perfil'),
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
        err instanceof Error
          ? err.message
          : t('Could not import the profile', 'No se pudo importar el perfil'),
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
        err instanceof Error
          ? err.message
          : t('Could not delete the profile', 'No se pudo eliminar el perfil'),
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
      void api.settings.profiles.update(activeProfileId, { color }).then(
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
      (updated) => {
        setProfiles((list) =>
          list.map((profile) => (profile.id === updated.id ? updated : profile)),
        );
        window.dispatchEvent(new Event('xj-profiles-changed'));
      },
      (err: Error) => setError(err.message),
    );
  };

  const select = (id: number) => {
    if (id === activeProfileId) return;
    try {
      activateProfile(id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not select the profile', 'No se pudo seleccionar el perfil'),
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
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('Could not create the profile', 'No se pudo crear el perfil'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section id="settings-profiles" className="sv-section" hidden={hidden}>
      <div className="sv-section-head">
        <div>
          <h2>{t('Profiles', 'Perfiles')}</h2>
          <p>
            {t(
              'Isolated workspaces with their own queries, HTTP requests, connections, accounts, and accent color.',
              'Espacios aislados con sus propias consultas, solicitudes HTTP, conexiones, cuentas y color de acento.',
            )}
          </p>
        </div>
        <div className="sv-head-actions">
          <button
            className="btn btn-sm sv-btn"
            type="button"
            disabled={!currentProfile || transferBusy}
            title={t(
              'Download this profile as JSON, including credentials',
              'Descargar este perfil como JSON, incluidas las credenciales',
            )}
            onClick={() => void exportProfile()}
          >
            <Icon name="download" width={12} height={12} />
            <span>{transferBusy ? '…' : t('Export', 'Exportar')}</span>
          </button>
          <button
            className="btn btn-sm sv-btn"
            type="button"
            disabled={transferBusy}
            title={t(
              'Create a new profile from an exported JSON file',
              'Crear un nuevo perfil a partir de un archivo JSON exportado',
            )}
            onClick={() => importInput.current?.click()}
          >
            <span>{t('Import', 'Importar')}</span>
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
            className="btn btn-sm btn-primary sv-btn"
            type="button"
            disabled={profiles.length === 0 || newName !== null}
            onClick={() => {
              setError(null);
              setNewName('');
              setNewIsWork(false);
            }}
          >
            <Icon name="plus" width={12} height={12} />
            <span>{t('New profile', 'Nuevo perfil')}</span>
          </button>
        </div>
      </div>

      <div className="sv-surface">
        <div className="sv-row sv-row-stack">
          <div className="sv-row-info">
            <strong>{t('Active profile', 'Perfil activo')}</strong>
            <span>
              {t('Select a profile to switch immediately.', 'Selecciona un perfil para cambiar al instante.')}
            </span>
          </div>
          {profiles.length === 0 ? (
            <Skeleton lines={1} height={36} />
          ) : (
            <div className="sv-profile-pills">
              {profiles.map((profile) => {
                const isActive = profile.id === activeProfileId;
                const dotColor = normalizeProfileColor(profile.color) ?? DEFAULT_ACCENT;
                const isMono = dotColor === MONO_ACCENT;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    className={`sv-profile-pill${isActive ? ' is-active' : ''}`}
                    onClick={() => select(profile.id)}
                  >
                    <span
                      className={`sv-profile-dot${isMono ? ' is-mono' : ''}`}
                      style={!isMono ? { background: dotColor } : undefined}
                    />
                    <span className="sv-profile-pill-name">{profile.name}</span>
                    <span className="sv-profile-pill-kind">
                      {profile.isWork ? t('Work', 'Trabajo') : t('Personal', 'Personal')}
                    </span>
                    {isActive && <Icon name="check" width={12} height={12} className="sv-check-ic" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {newName !== null && (
          <form
            className="sv-inline-drawer"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <div className="sv-inline-drawer-head">
              <strong>{t('Create new profile', 'Crear nuevo perfil')}</strong>
            </div>
            <div className="form-grid">
              <label className="field">
                <span>{t('Profile name', 'Nombre del perfil')}</span>
                <input
                  required
                  autoFocus
                  maxLength={80}
                  value={newName}
                  placeholder={t('Work / Personal / Client', 'Trabajo / Personal / Cliente')}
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
            </div>
            <div className="form-actions">
              <button
                className="btn btn-sm"
                type="button"
                disabled={saving}
                onClick={() => setNewName(null)}
              >
                {t('Cancel', 'Cancelar')}
              </button>
              <button
                className="btn btn-sm btn-primary"
                type="submit"
                disabled={saving || !newName.trim()}
              >
                {t('Create profile', 'Crear perfil')}
              </button>
            </div>
          </form>
        )}

        {currentProfile && (
          <>
            <form
              className="sv-row"
              onSubmit={(event) => {
                event.preventDefault();
                void renameProfile();
              }}
            >
              <div className="sv-row-info">
                <strong>{t('Profile name', 'Nombre del perfil')}</strong>
                <span>{t('Displayed in the sidebar switcher.', 'Se muestra en el selector de la barra lateral.')}</span>
              </div>
              <div className="sv-row-control sv-inline-input">
                <input
                  value={profileName}
                  maxLength={80}
                  disabled={savingName}
                  onChange={(event) => setProfileName(event.target.value)}
                />
                <button
                  className="btn btn-sm"
                  type="submit"
                  disabled={
                    savingName ||
                    !profileName.trim() ||
                    profileName.trim() === currentProfile.name
                  }
                >
                  {savingName ? t('Saving…', 'Guardando…') : t('Rename', 'Renombrar')}
                </button>
              </div>
            </form>

            <div className="sv-row">
              <div className="sv-row-info">
                <strong>{t('Profile type', 'Tipo de perfil')}</strong>
                <span>
                  {t(
                    'Categorize this profile as Personal or Work.',
                    'Clasifica este perfil como Personal o Trabajo.',
                  )}
                </span>
              </div>
              <div className="sv-row-control">
                <div className="sv-segmented">
                  <button
                    type="button"
                    className={!currentProfile.isWork ? 'is-active' : undefined}
                    onClick={() => saveIsWork(false)}
                  >
                    {t('Personal', 'Personal')}
                  </button>
                  <button
                    type="button"
                    className={currentProfile.isWork ? 'is-active' : undefined}
                    onClick={() => saveIsWork(true)}
                  >
                    {t('Work', 'Trabajo')}
                  </button>
                </div>
              </div>
            </div>

            <div className="sv-row sv-row-stack">
              <div className="sv-row-info">
                <strong>{t('Accent color', 'Color de acento')}</strong>
                <span>
                  {t(
                    'Used to distinguish this profile across controls and active states.',
                    'Se usa para distinguir este perfil en controles y estados activos.',
                  )}
                </span>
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

            <div className="sv-surface-foot is-danger">
              <span>
                {activeProfileId === 1
                  ? t(
                      'The main profile cannot be deleted.',
                      'El perfil principal no se puede eliminar.',
                    )
                  : t(
                      'Deleting removes all queries, requests, connections, and accounts in this profile.',
                      'Eliminar borra todas las consultas, solicitudes, conexiones y cuentas de este perfil.',
                    )}
              </span>
              <button
                className="btn btn-sm btn-danger sv-btn"
                type="button"
                disabled={activeProfileId === 1 || profiles.length === 0 || newName !== null}
                onClick={() => {
                  setError(null);
                  setDeleteName('');
                  setDeleteOpen(true);
                }}
              >
                <Icon name="trash" width={12} height={12} />
                <span>{t('Delete profile', 'Eliminar perfil')}</span>
              </button>
            </div>
          </>
        )}
      </div>

      {error && <p className="alert mt" role="alert">{error}</p>}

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
                <Icon name="x" width={14} height={14} />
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
                {t('Type', 'Escribe')} <code>{currentProfile.name}</code>{' '}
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

/* ========================================================================= */
/* Settings Page (Vercel / Editorial Continuous Scroll + Floating Right TOC) */
/* ========================================================================= */

export default function Settings() {
  const ui = useUI();
  const { t } = useI18n();
  const { setTasksEnabled, setTableEnabled, setOrcaSettings, setOpencodeModel } =
    useAppSettings();
  const tRef = useRef(t);
  tRef.current = t;

  const [profiles, setProfiles] = useState<SettingsProfile[]>([]);
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [redisConnections, setRedisConnections] = useState<RedisConnection[]>([]);
  const [accounts, setAccounts] = useState<IntegrationAccount[]>([]);
  const [settingsSearch, setSettingsSearch] = useState('');
  const [appForm, setAppForm] = useState<AppFormState | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [savingApp, setSavingApp] = useState(false);
  const [authenticatorKeys, setAuthenticatorKeys] = useState<AuthenticatorKey[]>([]);
  const samlAccounts = useSamlAccounts();
  const [awsAuthKeys, setAwsAuthKeys] = useState<Record<string, string>>({});
  const [xjCliStatus, setXjCliStatus] = useState<XjCliStatus | null>(null);
  const [xjCliBusy, setXjCliBusy] = useState(false);
  const [xjCliError, setXjCliError] = useState<string | null>(null);
  const [qrImportOpen, setQrImportOpen] = useState(false);
  const [savingExperimental, setSavingExperimental] = useState(false);
  const [experimentalError, setExperimentalError] = useState<string | null>(null);
  const [savingOrca, setSavingOrca] = useState(false);
  const [orcaError, setOrcaError] = useState<string | null>(null);
  const [savingAws, setSavingAws] = useState(false);
  const [awsError, setAwsError] = useState<string | null>(null);
  const [savingGitPrompts, setSavingGitPrompts] = useState(false);
  const [gitPromptsError, setGitPromptsError] = useState<string | null>(null);
  const [promptTab, setPromptTab] = useState<'basic' | 'guided' | 'ai'>('basic');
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

  useSetViewContext({
    page: 'Settings',
    route: '/settings',
    summary: 'Settings',
  });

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
      const [profileList, list, redisList, accountList, app, authKeys, cliStatus] =
        await Promise.all([
          api.settings.profiles.list().catch(() => []),
          api.settings.connections.list(),
          api.settings.redis.list(),
          api.settings.accounts.list(),
          api.settings.app.get(),
          api.authenticator.keys.list().catch(() => []),
          api.settings.xjCli.status().catch(() => null),
        ]);
      setProfiles(profileList);
      setConnections(list);
      setRedisConnections(redisList);
      setAccounts(accountList);
      setAuthenticatorKeys(authKeys);
      setXjCliStatus(cliStatus);
      setAppForm({
        terminalEnabled: app.terminalEnabled,
        tasksEnabled: app.tasksEnabled,
        tableEnabled: app.tableEnabled,
        awsRegion: app.awsRegion,
        awsProfileFilters: app.awsProfileFilters,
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
        orcaRecentChatsLimit: String(app.orcaRecentChatsLimit),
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

  useEffect(() => {
    if (!samlAccounts) return;
    const next: Record<string, string> = {};
    for (const account of samlAccounts.accounts) {
      next[account] = readSelectedAuthenticator(account);
    }
    setAwsAuthKeys(next);
  }, [samlAccounts]);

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
        err instanceof Error
          ? err.message
          : t('Could not save the connection', 'No se pudo guardar la conexión'),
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
        err instanceof Error
          ? err.message
          : t('Could not delete the connection', 'No se pudo eliminar la conexión'),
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
        err instanceof Error
          ? err.message
          : t('Could not save Redis connection', 'No se pudo guardar la conexión Redis'),
      );
    } finally {
      setSavingRedis(false);
    }
  };

  const removeAuthenticatorKey = async (key: AuthenticatorKey) => {
    const label = totpKeyLabel(key);
    const confirmed = await ui.confirm({
      title: t('Delete authenticator key', 'Eliminar key del autenticador'),
      message: t(
        'Delete the authenticator key "{name}" from this profile?',
        '¿Eliminar la key del autenticador "{name}" de este perfil?',
        { name: label },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.authenticator.keys.remove(key.id);
      setAuthenticatorKeys((current) => current.filter((item) => item.id !== key.id));
      ui.toast(t('Authenticator key deleted', 'Key del autenticador eliminada'), 'ok');
    } catch (err) {
      ui.toast(
        err instanceof Error
          ? err.message
          : t('Could not delete the key', 'No se pudo eliminar la key'),
        'danger',
      );
    }
  };

  const installXjCli = async () => {
    if (xjCliBusy) return;
    setXjCliBusy(true);
    setXjCliError(null);
    try {
      const next = await api.settings.xjCli.install();
      setXjCliStatus(next);
      ui.toast(t('xj-cli installed', 'xj-cli instalado'), 'ok');
    } catch (err) {
      setXjCliError(
        err instanceof Error
          ? err.message
          : t('Could not install xj-cli', 'No se pudo instalar xj-cli'),
      );
    } finally {
      setXjCliBusy(false);
    }
  };

  const uninstallXjCli = async () => {
    if (xjCliBusy) return;
    const confirmed = await ui.confirm({
      title: t('Uninstall xj-cli', 'Desinstalar xj-cli'),
      message: t(
        'Remove the xj-cli binary from your PATH? You can install it again later.',
        '¿Eliminar el binario xj-cli del PATH? Lo podés volver a instalar después.',
      ),
      confirmLabel: t('Uninstall', 'Desinstalar'),
      cancelLabel: t('Cancel', 'Cancelar'),
      danger: true,
    });
    if (!confirmed) return;
    setXjCliBusy(true);
    setXjCliError(null);
    try {
      const next = await api.settings.xjCli.uninstall();
      setXjCliStatus(next);
      ui.toast(t('xj-cli uninstalled', 'xj-cli desinstalado'), 'ok');
    } catch (err) {
      setXjCliError(
        err instanceof Error
          ? err.message
          : t('Could not uninstall xj-cli', 'No se pudo desinstalar xj-cli'),
      );
    } finally {
      setXjCliBusy(false);
    }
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
        tableEnabled: appForm.tableEnabled,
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
              tableEnabled: updated.tableEnabled,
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
      setTableEnabled(updated.tableEnabled);
      setOpencodeModel(updated.opencodeModel);
      ui.toast(t('Application settings saved', 'Configuración de la aplicación guardada'), 'ok');
    } catch (err) {
      setAppError(
        err instanceof Error
          ? err.message
          : t(
              'Could not save application settings',
              'No se pudo guardar la configuración de la aplicación',
            ),
      );
    } finally {
      setSavingApp(false);
    }
  };

  const saveAwsSettings = async () => {
    if (!appForm) return;
    setSavingAws(true);
    setAwsError(null);
    try {
      const updated = await api.settings.app.update({
        awsRegion: appForm.awsRegion,
        awsProfileFilters: appForm.awsProfileFilters,
      } satisfies Partial<AppSettings>);
      setAppForm((current) =>
        current
          ? {
              ...current,
              awsRegion: updated.awsRegion,
              awsProfileFilters: updated.awsProfileFilters,
            }
          : current,
      );
      refreshSamlAccounts();
      ui.toast(t('AWS settings saved', 'Configuración de AWS guardada'), 'ok');
    } catch (err) {
      setAwsError(
        err instanceof Error
          ? err.message
          : t('Could not save AWS settings', 'No se pudo guardar la configuración de AWS'),
      );
    } finally {
      setSavingAws(false);
    }
  };

  const saveOrcaSettings = async () => {
    if (!appForm) return;
    const recentChatsLimit = Number(appForm.orcaRecentChatsLimit);
    if (
      !Number.isInteger(recentChatsLimit) ||
      recentChatsLimit < 1 ||
      recentChatsLimit > 100
    ) {
      setOrcaError(
        t(
          'Recent chats limit must be an integer between 1 and 100.',
          'El límite de chats recientes debe ser un entero entre 1 y 100.',
        ),
      );
      return;
    }
    setSavingOrca(true);
    setOrcaError(null);
    try {
      const updated = await api.settings.app.update({
        orcaProjectFilters: appForm.orcaProjectFilters,
        orcaShowToolCalls: appForm.orcaShowToolCalls,
        orcaRecentChatsLimit: recentChatsLimit,
      } satisfies Partial<AppSettings>);
      setAppForm((current) =>
        current
          ? {
              ...current,
              orcaProjectFilters: updated.orcaProjectFilters,
              orcaShowToolCalls: updated.orcaShowToolCalls,
              orcaRecentChatsLimit: String(updated.orcaRecentChatsLimit),
            }
          : current,
      );
      setOrcaSettings({
        projectFilters: updated.orcaProjectFilters,
        showToolCalls: updated.orcaShowToolCalls,
        recentChatsLimit: updated.orcaRecentChatsLimit,
      });
      ui.toast(t('Agents settings saved', 'Configuración de agentes guardada'), 'ok');
    } catch (err) {
      setOrcaError(
        err instanceof Error
          ? err.message
          : t(
              'Could not save agents settings',
              'No se pudo guardar la configuración de agentes',
            ),
      );
    } finally {
      setSavingOrca(false);
    }
  };

  const updateExperimentalSetting = async (
    key: 'tasksEnabled' | 'tableEnabled',
    enabled: boolean,
  ) => {
    if (!appForm || savingExperimental) return;
    const previous = appForm[key];
    setAppForm({ ...appForm, [key]: enabled });
    setSavingExperimental(true);
    setExperimentalError(null);
    try {
      const updated = await api.settings.app.update(
        key === 'tasksEnabled'
          ? { tasksEnabled: enabled }
          : { tableEnabled: enabled },
      );
      setAppForm((current) =>
        current ? { ...current, [key]: updated[key] } : current,
      );
      if (key === 'tasksEnabled') setTasksEnabled(updated.tasksEnabled);
      else setTableEnabled(updated.tableEnabled);
      ui.toast(t('Experimental settings saved', 'Configuración experimental guardada'), 'ok');
    } catch (err) {
      setAppForm((current) =>
        current ? { ...current, [key]: previous } : current,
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
          : t(
              'Could not save the review prompts',
              'No se pudieron guardar los prompts de revisión',
            ),
      );
    } finally {
      setSavingGitPrompts(false);
    }
  };

  const copyOpenCodePortCommand = async () => {
    if (!appForm) return;
    const port = Number(appForm.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      ui.toast(
        t('Enter a valid OpenCode port first', 'Primero ingresa un puerto de OpenCode válido'),
        'danger',
      );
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
            repos: accountForm.repos
              .split(',')
              .map((repo) => repo.trim())
              .filter(Boolean),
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
        err instanceof Error
          ? err.message
          : t('Could not save the account', 'No se pudo guardar la cuenta'),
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
        err instanceof Error
          ? err.message
          : t('Could not delete the account', 'No se pudo eliminar la cuenta'),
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
        err instanceof Error
          ? err.message
          : t('Could not delete Redis connection', 'No se pudo eliminar la conexión Redis'),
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

  const showProfiles =
    matchesText('active profiles switch create new export import color work personal perfiles activo cambiar crear nuevo') ||
    profiles.some((p) => matchesText(p.name));
  const showAppearance = matchesText(
    'appearance theme light dark browser language panel rail agents notifications position left right sidebar entries hide kubernetes apariencia tema idioma interfaz claro oscuro panel agentes notificaciones posicion posición izquierda derecha sidebar entradas ocultar kubernetes',
  );
  const showApplication = matchesText(
    'application terminal kubernetes kubeconfig context opencode port server model home prompt authenticator totp qr xj-cli xjcli cli install uninstall path binary aplicación perfil región contexto servidor puerto modelo autenticador instalar desinstalar',
  );
  const showAws = matchesText(
    'aws region región default profile perfil filtro filtros filter filters wildcard comodines saml login authenticator key clave autenticador sso saml2aws',
  );
  const showOrca = matchesText(
    'orca host hosts environment environments project projects filter filters wildcard wildcards tool calls herramientas sesiones agentes',
  );
  const showExperimental = matchesText(
    'experimental tasks tareas table tabla habilitar enable features experimentales',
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
    matchesText(
      'redis connections cache host port password tls conexiones caché puerto contraseña',
    ) ||
    redisConnections.some((connection) =>
      matchesText(`${connection.name} ${connection.host} ${connection.port}`),
    );

  const visibleAccounts = (kind: IntegrationKind, sectionVisible: boolean) =>
    accounts.filter(
      (account) =>
        account.kind === kind &&
        (sectionVisible || searchTerms.length === 0 || matchesText(accountText(account))),
    );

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

  const anySectionVisible =
    showProfiles ||
    showAppearance ||
    showApplication ||
    showAws ||
    showOrca ||
    showExperimental ||
    showGit ||
    githubVisible ||
    jiraVisible ||
    k8sVisible ||
    showSql ||
    showRedis;

  const tocItems = useMemo(() => {
    const items: {
      id: string;
      label: string;
      count?: number;
      children?: { id: string; label: string; count?: number }[];
    }[] = [];
    if (showProfiles) {
      items.push({
        id: 'settings-profiles',
        label: t('Profiles', 'Perfiles'),
        count: profiles.length || undefined,
      });
    }
    if (showAppearance) {
      items.push({ id: 'settings-appearance', label: t('Appearance', 'Apariencia') });
    }
    if (showApplication) {
      items.push({
        id: 'settings-application',
        label: t('Application', 'Aplicación'),
        children: [
          {
            id: 'settings-xj-cli',
            label: 'xj-cli',
          },
          {
            id: 'settings-authenticator',
            label: t('Authenticator', 'Autenticador'),
            count: authenticatorKeys.length || undefined,
          },
        ],
      });
    }
    if (showAws) {
      items.push({
        id: 'settings-aws',
        label: 'AWS',
        count: samlAccounts?.accounts.length || undefined,
      });
    }
    if (showOrca) {
      items.push({ id: 'settings-orca', label: t('Agents', 'Agentes') });
    }
    if (showExperimental) {
      items.push({ id: 'settings-experimental', label: t('Experimental', 'Experimental') });
    }
    if (showSql) {
      items.push({
        id: 'settings-sql',
        label: t('SQL connections', 'Conexiones SQL'),
        count: connections.length || undefined,
      });
    }
    if (showRedis) {
      items.push({
        id: 'settings-redis',
        label: t('Redis connections', 'Conexiones Redis'),
        count: redisConnections.length || undefined,
      });
    }
    if (showGit || githubVisible) {
      const children: { id: string; label: string; count?: number }[] = [];
      if (showGitPrompts) {
        children.push({
          id: 'settings-git-prompts',
          label: t('Review prompts', 'Prompts de revisión'),
        });
      }
      if (githubVisible) {
        const ghCount = accounts.filter((a) => a.kind === 'github').length;
        children.push({
          id: 'settings-github',
          label: t('GitHub accounts', 'Cuentas de GitHub'),
          count: ghCount || undefined,
        });
      }
      items.push({
        id: 'settings-git',
        label: t('Git', 'Git'),
        children: children.length > 0 ? children : undefined,
      });
    }
    if (jiraVisible) {
      const jiraCount = accounts.filter((a) => a.kind === 'jira').length;
      items.push({
        id: 'settings-jira',
        label: t('Jira accounts', 'Cuentas de Jira'),
        count: jiraCount || undefined,
      });
    }
    if (k8sVisible) {
      const k8sCount = accounts.filter((a) => a.kind === 'k8s').length;
      items.push({
        id: 'settings-k8s',
        label: t('Kubernetes', 'Kubernetes'),
        count: k8sCount || undefined,
      });
    }
    return items;
  }, [
    showProfiles,
    profiles.length,
    showAppearance,
    showApplication,
    showAws,
    samlAccounts?.accounts.length,
    authenticatorKeys.length,
    showOrca,
    showExperimental,
    showSql,
    connections.length,
    showRedis,
    redisConnections.length,
    showGit,
    showGitPrompts,
    githubVisible,
    jiraVisible,
    k8sVisible,
    accounts,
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

  const renderAccountForm = (kind: IntegrationKind) => {
    if (!accountForm || accountForm.kind !== kind) return null;
    return (
      <form
        className="sv-inline-drawer"
        onSubmit={(event) => {
          event.preventDefault();
          void saveAccount();
        }}
      >
        <div className="sv-inline-drawer-head">
          <strong>
            {accountForm.id
              ? t('Edit "{name}"', 'Editar "{name}"', { name: accountForm.name })
              : kind === 'github'
                ? t('New GitHub account', 'Nueva cuenta de GitHub')
                : kind === 'jira'
                  ? t('New Jira account', 'Nueva cuenta de Jira')
                  : t('New kubeconfig', 'Nuevo kubeconfig')}
          </strong>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>{t('Name', 'Nombre')}</span>
            <input
              required
              autoFocus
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
                <span>
                  {t('Repositories (comma-separated)', 'Repositorios (separados por comas)')}
                </span>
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
                <span className="settings-field-hint">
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
                  <span className="settings-field-hint">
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
          <button className="btn btn-sm" type="button" onClick={() => setAccountForm(null)}>
            {t('Cancel', 'Cancelar')}
          </button>
          <button className="btn btn-sm btn-primary" type="submit" disabled={savingAccount}>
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
      <Wrapper id={sectionId} className={nested ? 'sv-subsection' : 'sv-section'}>
        <div className="sv-section-head">
          <div>
            <Heading>{title}</Heading>
            <p>{description}</p>
          </div>
          {!formOpen && (
            <button
              className="btn btn-sm sv-btn"
              type="button"
              onClick={() => openCreateAccount(kind)}
            >
              <Icon name="plus" width={12} height={12} />
              <span>{addLabel}</span>
            </button>
          )}
        </div>

        <div className="sv-surface">
          {loading ? (
            <div className="sv-pad">
              <Skeleton lines={2} height={18} />
            </div>
          ) : list.length === 0 && !formOpen ? (
            <p className="sv-empty">{t('None configured yet.', 'Todavía no hay nada configurado.')}</p>
          ) : (
            list.map((account) => (
              <div className="sv-list-row" key={account.id}>
                <div className="sv-list-main">
                  <div className="sv-list-title">
                    <strong>{account.name}</strong>
                    <span className="sv-pill mono">
                      {account.kind === 'k8s' ? 'kubeconfig' : account.kind}
                    </span>
                  </div>
                  <span className="sv-list-meta mono">
                    {account.kind === 'github'
                      ? t('{count} repo(s)', '{count} repo(s)', {
                          count: Array.isArray(account.config.repos)
                            ? account.config.repos.length
                            : 0,
                        })
                      : account.kind === 'jira'
                        ? String(account.config.baseUrl ?? '—')
                        : [account.config.configPath, account.config.context]
                            .filter(Boolean)
                            .join(' · ') || '~/.kube/config'}
                  </span>
                </div>
                <div className="sv-list-actions">
                  <button
                    className="sv-icon-action"
                    type="button"
                    title={t('Edit', 'Editar')}
                    aria-label={t('Edit', 'Editar')}
                    onClick={() => openEditAccount(account)}
                  >
                    <Icon name="edit" width={13} height={13} />
                  </button>
                  <button
                    className="sv-icon-action is-danger"
                    type="button"
                    title={t('Delete', 'Eliminar')}
                    aria-label={t('Delete', 'Eliminar')}
                    onClick={() => void removeAccount(account)}
                  >
                    <Icon name="trash" width={13} height={13} />
                  </button>
                </div>
              </div>
            ))
          )}

          {formOpen && renderAccountForm(kind)}
        </div>
      </Wrapper>
    );
  };

  return (
    <div className="sv-page">
      <div className="sv-layout">
        <div className="sv-main">
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}

          {!anySectionVisible && (
            <div className="sv-surface">
              <p className="sv-empty">
                {t('No settings match "{query}".', 'Ninguna configuración coincide con "{query}".', {
                  query: settingsSearch.trim(),
                })}
              </p>
            </div>
          )}

          <ProfileSection
            profiles={profiles}
            setProfiles={setProfiles}
            hidden={!showProfiles}
          />

          <section id="settings-appearance" className="sv-section" hidden={!showAppearance}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Appearance', 'Apariencia')}</h2>
                <p>
                  {t(
                    'Customize theme, interface language, panel position, and main sidebar entries.',
                    'Personaliza el tema, el idioma, la posición del panel y las entradas del sidebar principal.',
                  )}
                </p>
              </div>
            </div>

            <div className="sv-surface">
              <div className="sv-row sv-row-stack">
                <div className="sv-row-info">
                  <strong>{t('Theme', 'Tema')}</strong>
                  <span>
                    {t(
                      'Choose how this profile looks in this browser.',
                      'Elige cómo se ve este perfil en este navegador.',
                    )}
                  </span>
                </div>
                <ThemePicker />
              </div>

              <div className="sv-row sv-row-stack">
                <div className="sv-row-info">
                  <strong>{t('Language', 'Idioma')}</strong>
                  <span>
                    {t(
                      'Choose the language used across the interface.',
                      'Elige el idioma que se usa en toda la interfaz.',
                    )}
                  </span>
                </div>
                <LanguagePicker />
              </div>

              <div className="sv-row sv-row-stack">
                <div className="sv-row-info">
                  <strong>{t('Agents & Notifications panel', 'Panel de Agentes y Notificaciones')}</strong>
                  <span>
                    {t(
                      'Choose whether the panel sits next to the main sidebar or on the right edge.',
                      'Elige si el panel va al lado de la sidebar principal o en el borde derecho.',
                    )}
                  </span>
                </div>
                <AgentsRailPositionPicker />
              </div>

              <div className="sv-row sv-row-stack">
                <div className="sv-row-info">
                  <strong>{t('Main sidebar entries', 'Entradas del sidebar principal')}</strong>
                  <span>
                    {t(
                      'Choose which navigation entries appear in the main sidebar. Changes apply immediately.',
                      'Elegí qué entradas de navegación se muestran en el sidebar principal. Los cambios se aplican al instante.',
                    )}
                  </span>
                </div>
                <SidebarEntriesPicker />
              </div>
            </div>
          </section>

          <section id="settings-application" className="sv-section" hidden={!showApplication}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Application', 'Aplicación')}</h2>
                <p>
                  {t(
                    'Terminal, Kubernetes defaults, OpenCode server, and the Home analysis prompt.',
                    'Terminal, valores por defecto de Kubernetes, servidor OpenCode y prompt de análisis de Inicio.',
                  )}
                </p>
              </div>
            </div>

            {loading || !appForm ? (
              <div className="sv-surface sv-pad">
                <Skeleton lines={5} height={18} />
              </div>
            ) : (
              <form
                id="application-settings-form"
                className="sv-surface"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveAppSettings();
                }}
              >
                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Terminal', 'Terminal')}</strong>
                    <span>
                      {t(
                        'Control when the integrated terminal is available.',
                        'Controla cuándo está disponible la terminal integrada.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control">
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
                  </div>
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Default kubeconfig path', 'Ruta de kubeconfig por defecto')}</strong>
                    <span>
                      {t(
                        'Used when no Kubernetes account overrides it.',
                        'Se usa cuando ninguna cuenta de Kubernetes la sobrescribe.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control">
                    <input
                      className="mono"
                      value={appForm.k8sConfigPath}
                      placeholder="~/.kube/config"
                      onChange={(event) =>
                        setAppForm({ ...appForm, k8sConfigPath: event.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>
                      {t('Default Kubernetes context', 'Contexto de Kubernetes por defecto')}
                    </strong>
                    <span>{t('Optional fallback context name.', 'Nombre de contexto opcional.')}</span>
                  </div>
                  <div className="sv-row-control">
                    <input
                      className="mono"
                      value={appForm.k8sContext}
                      placeholder={t('optional', 'opcional')}
                      onChange={(event) =>
                        setAppForm({ ...appForm, k8sContext: event.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('OpenCode server port', 'Puerto del servidor OpenCode')}</strong>
                    <span>
                      {t(
                        'Local port where the OpenCode service listens.',
                        'Puerto local donde escucha el servicio OpenCode.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control sv-inline-input">
                    <input
                      className="mono sv-port-input"
                      type="number"
                      min={1}
                      max={65535}
                      value={appForm.opencodePort}
                      placeholder="49374"
                      onChange={(event) =>
                        setAppForm({ ...appForm, opencodePort: event.target.value })
                      }
                    />
                    <button
                      className="btn btn-sm sv-btn"
                      type="button"
                      title={t(
                        'Copy opencode service commands to pin this port',
                        'Copiar comandos de opencode service para fijar este puerto',
                      )}
                      onClick={() => void copyOpenCodePortCommand()}
                    >
                      <Icon name="copy" width={12} height={12} />
                      <span>{t('Pin cmd', 'Cmd')}</span>
                    </button>
                  </div>
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Default model', 'Modelo por defecto')}</strong>
                    <span>
                      {opencodeModelsError
                        ? `${opencodeModelsError} · ${t('enter provider/model manually.', 'ingresa provider/model manualmente.')}`
                        : t(
                            'Model used for Home analysis and automated reviews.',
                            'Modelo usado para el análisis de Inicio y revisiones automáticas.',
                          )}
                    </span>
                  </div>
                  <div className="sv-row-control">
                    {opencodeModelsError ? (
                      <input
                        className="mono"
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
                        <option value="">
                          {t('OpenCode default', 'Valor por defecto de OpenCode')}
                        </option>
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
                  </div>
                </div>

                <div className="sv-row sv-row-stack">
                  <div className="sv-row-info">
                    <strong>{t('Home analysis prompt', 'Prompt de análisis de Inicio')}</strong>
                    <span>
                      {t(
                        'Jira ticket, Orca worktrees, and linked PRs are appended automatically. Must return JSON with `state`, `todos`, `reason`, and `jiraUpdate`.',
                        'El ticket de Jira, los worktrees de Orca y los PRs vinculados se agregan automáticamente. Debe devolver JSON con `state`, `todos`, `reason` y `jiraUpdate`.',
                      )}
                    </span>
                  </div>
                  <textarea
                    className="sv-textarea mono"
                    rows={8}
                    value={appForm.opencodeHomePrompt}
                    onChange={(event) =>
                      setAppForm({ ...appForm, opencodeHomePrompt: event.target.value })
                    }
                  />
                </div>

                {appError && (
                  <div className="sv-pad">
                    <div className="alert">{appError}</div>
                  </div>
                )}

                <div className="sv-surface-foot">
                  <span>
                    {t(
                      'Changes apply to the active configuration.',
                      'Los cambios se aplican a la configuración activa.',
                    )}
                  </span>
                  <button
                    className="btn btn-sm btn-primary sv-btn"
                    type="submit"
                    disabled={savingApp}
                  >
                    {savingApp ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios')}
                  </button>
                </div>
              </form>
            )}

            <div id="settings-xj-cli" className="sv-subsection">
              <div className="sv-section-head">
                <div>
                  <h3>xj-cli</h3>
                  <p>
                    {t(
                      'Install the xj-cli command on your PATH so terminals and agents can use it. You can uninstall it at any time.',
                      'Instalá el comando xj-cli en el PATH para que terminales y agentes puedan usarlo. Lo podés desinstalar cuando quieras.',
                    )}
                  </p>
                </div>
                <div className="sv-head-actions">
                  {xjCliStatus?.installed ? (
                    <button
                      className="btn btn-sm btn-danger sv-btn"
                      type="button"
                      disabled={xjCliBusy}
                      onClick={() => void uninstallXjCli()}
                    >
                      <Icon
                        name={xjCliBusy ? 'refresh' : 'trash'}
                        width={12}
                        height={12}
                        className={xjCliBusy ? 'sql-spin' : undefined}
                      />
                      <span>
                        {xjCliBusy
                          ? t('Uninstalling…', 'Desinstalando…')
                          : t('Uninstall', 'Desinstalar')}
                      </span>
                    </button>
                  ) : (
                    <button
                      className="btn btn-sm btn-primary sv-btn"
                      type="button"
                      disabled={
                        xjCliBusy || !xjCliStatus || !xjCliStatus.sourceAvailable
                      }
                      title={
                        xjCliStatus && !xjCliStatus.sourceAvailable
                          ? t(
                              'xj-cli source is not available in this installation.',
                              'El código de xj-cli no está disponible en esta instalación.',
                            )
                          : undefined
                      }
                      onClick={() => void installXjCli()}
                    >
                      <Icon
                        name={xjCliBusy ? 'refresh' : 'download'}
                        width={12}
                        height={12}
                        className={xjCliBusy ? 'sql-spin' : undefined}
                      />
                      <span>
                        {xjCliBusy
                          ? t('Installing…', 'Instalando…')
                          : t('Install xj-cli', 'Instalar xj-cli')}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <div className="sv-surface">
                {!xjCliStatus ? (
                  <div className="sv-pad">
                    <Skeleton lines={2} height={16} />
                  </div>
                ) : xjCliStatus.installed ? (
                  <div className="sv-list-row">
                    <div className="sv-list-main">
                      <div className="sv-list-title">
                        <strong className="mono">xj-cli</strong>
                      </div>
                      <span className="sv-list-meta mono">{xjCliStatus.path}</span>
                    </div>
                    <div className="sv-list-actions">
                      <span className="sv-pill is-ok">
                        {t('Installed', 'Instalado')}
                      </span>
                      {!xjCliStatus.inPath && (
                        <span className="sv-pill is-warn">
                          {t('Directory not in PATH', 'Directorio fuera del PATH')}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="sv-list-row">
                    <div className="sv-list-main">
                      <div className="sv-list-title">
                        <strong className="mono">xj-cli</strong>
                      </div>
                      <span className="sv-list-meta mono">{xjCliStatus.path}</span>
                      <span className="sv-list-meta">
                        {xjCliStatus.inPath
                          ? t(
                              'The install directory {dir} is already in your PATH; install it to use the command.',
                              'El directorio de instalación {dir} ya está en el PATH; instalalo para usar el comando.',
                              { dir: xjCliStatus.directory },
                            )
                          : t(
                              'The install directory {dir} is not in your PATH.',
                              'El directorio de instalación {dir} no está en el PATH.',
                              { dir: xjCliStatus.directory },
                            )}
                      </span>
                    </div>
                    <div className="sv-list-actions">
                      <span className="sv-pill is-warn">
                        {t('Not installed', 'No instalado')}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              {xjCliError && <div className="alert alert-tight">{xjCliError}</div>}
            </div>

            <div id="settings-authenticator" className="sv-subsection">
              <div className="sv-section-head">
                <div>
                  <h3>{t('Authenticator keys (2FA)', 'Keys del autenticador (2FA)')}</h3>
                  <p>
                    {t(
                      'Keys belong to the active profile. Live codes are displayed in DevUtils → Authenticator.',
                      'Las keys pertenecen al perfil activo. Los códigos en vivo se muestran en DevUtils → Autenticador.',
                    )}
                  </p>
                </div>
                <div className="sv-head-actions">
                  <Link className="btn btn-sm sv-btn" to="/devutils">
                    <Icon name="external" width={12} height={12} />
                    <span>DevUtils</span>
                  </Link>
                  <button
                    className="btn btn-sm sv-btn"
                    type="button"
                    onClick={() => setQrImportOpen(true)}
                  >
                    <Icon name="plus" width={12} height={12} />
                    <span>{t('Import QR', 'Importar QR')}</span>
                  </button>
                </div>
              </div>

              <div className="sv-surface">
                {authenticatorKeys.length === 0 ? (
                  <p className="sv-empty">
                    {t(
                      'No authenticator keys imported yet.',
                      'Todavía no hay keys del autenticador importadas.',
                    )}
                  </p>
                ) : (
                  authenticatorKeys.map((key) => (
                    <div className="sv-list-row" key={key.id}>
                      <div className="sv-list-main">
                        <div className="sv-list-title">
                          <strong className="mono">{totpKeyLabel(key)}</strong>
                          <span className="sv-pill mono">
                            {key.digits} {t('digits', 'dígitos')}
                          </span>
                          <span className="sv-pill mono">{key.algorithm}</span>
                        </div>
                      </div>
                      <div className="sv-list-actions">
                        <button
                          className="sv-icon-action is-danger"
                          type="button"
                          onClick={() => void removeAuthenticatorKey(key)}
                          title={t('Delete key', 'Eliminar key')}
                          aria-label={t('Delete key', 'Eliminar key')}
                        >
                          <Icon name="trash" width={13} height={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          <section id="settings-aws" className="sv-section" hidden={!showAws}>
            <div className="sv-section-head">
              <div>
                <h2>AWS</h2>
                <p>
                  {t(
                    'Default AWS region, AWS profile filters, and the authenticator key SAML login uses for each AWS / SAML account. By default no key is used and the MFA code is requested manually.',
                    'Región de AWS por defecto, filtros de perfiles de AWS y la key del autenticador que usa el login SAML para cada cuenta de AWS / SAML. Por defecto no se usa ninguna key y el código MFA se pide manualmente.',
                  )}
                </p>
              </div>
            </div>

            {loading || !appForm ? (
              <div className="sv-surface sv-pad">
                <Skeleton lines={4} height={18} />
              </div>
            ) : (
              <form
                id="aws-settings-form"
                className="sv-surface"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveAwsSettings();
                }}
              >
                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Default AWS region', 'Región de AWS por defecto')}</strong>
                    <span>
                      {t(
                        'Fallback region used alongside profiles discovered in ~/.aws.',
                        'Región base usada junto con los perfiles descubiertos en ~/.aws.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control">
                    <input
                      className="mono"
                      value={appForm.awsRegion}
                      placeholder="us-east-1"
                      onChange={(event) =>
                        setAppForm({ ...appForm, awsRegion: event.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="sv-row sv-row-stack">
                  <div className="sv-row-info">
                    <strong>
                      {t('AWS profile filters', 'Filtros de perfiles de AWS')}
                    </strong>
                    <span>
                      {t(
                        'AWS profiles are global on this machine. One pattern per line limits which AWS profiles and SAML accounts this settings profile sees. Use * and ? as wildcards. Leave empty to show all.',
                        'Los perfiles de AWS son globales en esta máquina. Un patrón por línea limita qué perfiles de AWS y cuentas SAML ve este perfil de configuración. Usá * y ? como comodines. Dejalo vacío para mostrar todos.',
                      )}
                    </span>
                  </div>
                  <textarea
                    className="sv-textarea mono"
                    rows={3}
                    value={appForm.awsProfileFilters}
                    placeholder={'saml-ia\nsaml-ia-*'}
                    onChange={(event) =>
                      setAppForm({
                        ...appForm,
                        awsProfileFilters: event.target.value,
                      })
                    }
                  />
                </div>

                {!samlAccounts ? (
                  <div className="sv-pad">
                    <Skeleton lines={3} height={18} />
                  </div>
                ) : !samlAccounts.available || samlAccounts.accounts.length === 0 ? (
                  <p className="sv-empty">
                    {t(
                      'No SAML accounts found in ~/.saml2aws.',
                      'No se encontraron cuentas SAML en ~/.saml2aws.',
                    )}
                  </p>
                ) : (
                  samlAccounts.accounts.map((account) => {
                  const stored = awsAuthKeys[account] ?? readSelectedAuthenticator(account);
                  const selectValue =
                    stored &&
                    stored !== 'manual' &&
                    authenticatorKeys.some((key) => String(key.id) === stored)
                      ? stored
                      : '';
                  return (
                    <div className="sv-list-row" key={account}>
                      <div className="sv-list-main">
                        <div className="sv-list-title">
                          <strong className="mono">{account}</strong>
                          <span className="sv-pill mono">SAML</span>
                        </div>
                        <span className="sv-list-meta">
                          {t(
                            'Authenticator key used on SAML login for this account.',
                            'Key del autenticador usada en el login SAML de esta cuenta.',
                          )}
                        </span>
                      </div>
                      <div className="sv-row-control">
                        <select
                          value={selectValue}
                          aria-label={t(
                            'Authenticator key for {account}',
                            'Key del autenticador para {account}',
                            { account },
                          )}
                          onChange={(event) => {
                            const value = event.target.value;
                            writeSelectedAuthenticator(account, value);
                            setAwsAuthKeys((current) => ({ ...current, [account]: value }));
                            ui.toast(
                              t(
                                'Authenticator key updated for {account}',
                                'Key del autenticador actualizada para {account}',
                                { account },
                              ),
                              'ok',
                            );
                          }}
                        >
                          <option value="">
                            {t('Default (no key)', 'Por defecto (sin key)')}
                          </option>
                          {authenticatorKeys.map((key) => (
                            <option key={key.id} value={String(key.id)}>
                              {totpKeyLabel(key)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  );
                  })
                )}

                {awsError && (
                  <div className="sv-pad">
                    <div className="alert">{awsError}</div>
                  </div>
                )}

                <div className="sv-surface-foot">
                  <span>
                    {t('Saved for the active profile.', 'Se guarda por perfil activo.')}
                  </span>
                  <button
                    className="btn btn-sm btn-primary sv-btn"
                    type="submit"
                    disabled={savingAws}
                  >
                    {savingAws
                      ? t('Saving…', 'Guardando…')
                      : t('Save changes', 'Guardar cambios')}
                  </button>
                </div>
              </form>
            )}
            {authenticatorKeys.length === 0 && samlAccounts?.available && (
              <p className="sv-empty">
                {t(
                  'No authenticator keys imported yet. Import one in Settings → Application.',
                  'Todavía no hay keys del autenticador importadas. Importá una en Configuración → Aplicación.',
                )}
              </p>
            )}
          </section>

          <section id="settings-orca" className="sv-section" hidden={!showOrca}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Agents', 'Agentes')}</h2>
                <p>
                  {t(
                    'Choose which Orca hosts and projects to show, how many recent chats the panel lists, and whether agent chats include tool calls.',
                    'Elige qué hosts y proyectos de Orca mostrar, cuántos chats recientes lista el panel y si los chats de agentes incluyen las llamadas a herramientas.',
                  )}
                </p>
              </div>
            </div>

            {loading || !appForm ? (
              <div className="sv-surface sv-pad">
                <Skeleton lines={3} height={18} />
              </div>
            ) : (
              <form
                id="orca-settings-form"
                className="sv-surface"
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveOrcaSettings();
                }}
              >
                <div className="sv-row sv-row-stack">
                  <div className="sv-row-info">
                    <strong>{t('Host and project filters', 'Filtros de host y proyecto')}</strong>
                    <span>
                      {t(
                        'One pattern per line as host:path. Use * and ? as wildcards and ~ for home. Leave empty to show everything.',
                        'Un patrón por línea con formato host:ruta. Usa * y ? como comodines y ~ para home. Déjalo vacío para mostrar todo.',
                      )}
                    </span>
                  </div>
                  <textarea
                    className="sv-textarea mono"
                    rows={4}
                    value={appForm.orcaProjectFilters}
                    placeholder={'local:~/Dev/Hub/*\nLinux:/home/me/work/*'}
                    onChange={(event) =>
                      setAppForm({ ...appForm, orcaProjectFilters: event.target.value })
                    }
                  />
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Recent chats in the panel', 'Chats recientes en el panel')}</strong>
                    <span>
                      {t(
                        'Maximum number of recent agent sessions and side chats shown in the Agents & Notifications panel. Search still checks all chats.',
                        'Cantidad máxima de sesiones de agentes y side chats recientes que se muestran en el panel de Agentes y Notificaciones. La búsqueda sigue revisando todos los chats.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control sv-inline-input">
                    <input
                      className="mono sv-port-input"
                      type="number"
                      min={1}
                      max={100}
                      value={appForm.orcaRecentChatsLimit}
                      onChange={(event) =>
                        setAppForm({
                          ...appForm,
                          orcaRecentChatsLimit: event.target.value,
                        })
                      }
                    />
                  </div>
                </div>

                <div className="sv-row">
                  <div className="sv-row-info">
                    <strong>{t('Show tool calls', 'Mostrar llamadas a herramientas')}</strong>
                    <span>
                      {t(
                        'When disabled, agent conversations hide tool-call groups.',
                        'Cuando está desactivado, las conversaciones de agentes ocultan los grupos de llamadas a herramientas.',
                      )}
                    </span>
                  </div>
                  <div className="sv-row-control">
                    <ToggleButton
                      checked={appForm.orcaShowToolCalls}
                      disabled={savingOrca}
                      label=""
                      onChange={(checked) =>
                        setAppForm({ ...appForm, orcaShowToolCalls: checked })
                      }
                    />
                  </div>
                </div>

                {orcaError && (
                  <div className="sv-pad">
                    <div className="alert">{orcaError}</div>
                  </div>
                )}

                <div className="sv-surface-foot">
                  <span>{t('Saved for the active profile.', 'Se guarda por perfil activo.')}</span>
                  <button
                    className="btn btn-sm btn-primary sv-btn"
                    type="submit"
                    disabled={savingOrca}
                  >
                    {savingOrca ? t('Saving…', 'Guardando…') : t('Save changes', 'Guardar cambios')}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section id="settings-experimental" className="sv-section" hidden={!showExperimental}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Experimental', 'Experimental')}</h2>
                <p>
                  {t(
                    'Features that are still being tested. Toggles apply immediately.',
                    'Funciones que todavía están en prueba. Los cambios se aplican al instante.',
                  )}
                </p>
              </div>
            </div>

            <div className="sv-surface">
              {loading || !appForm ? (
                <div className="sv-pad">
                  <Skeleton lines={1} height={18} />
                </div>
              ) : (
                <>
                  <div className="sv-row">
                    <div className="sv-row-info">
                      <div className="sv-list-title">
                        <strong>{t('Enable Tasks', 'Habilitar Tareas')}</strong>
                        <span className="sv-pill is-warn">Beta</span>
                      </div>
                      <span>
                        {t(
                          'Shows the Tasks section in the sidebar and command palette.',
                          'Muestra la sección Tareas en la barra lateral y la paleta de comandos.',
                        )}
                      </span>
                    </div>
                    <div className="sv-row-control">
                      <ToggleButton
                        checked={appForm.tasksEnabled}
                        disabled={savingExperimental}
                        label=""
                        onChange={(checked) =>
                          void updateExperimentalSetting('tasksEnabled', checked)
                        }
                      />
                    </div>
                  </div>
                  <div className="sv-row">
                    <div className="sv-row-info">
                      <div className="sv-list-title">
                        <strong>{t('Enable Table', 'Habilitar Table')}</strong>
                        <span className="sv-pill is-warn">Beta</span>
                      </div>
                      <span>
                        {t(
                          'Shows the experimental Table section in the sidebar and command palette.',
                          'Muestra la sección experimental Table en la barra lateral y la paleta de comandos.',
                        )}
                      </span>
                    </div>
                    <div className="sv-row-control">
                      <ToggleButton
                        checked={appForm.tableEnabled}
                        disabled={savingExperimental}
                        label=""
                        onChange={(checked) =>
                          void updateExperimentalSetting('tableEnabled', checked)
                        }
                      />
                    </div>
                  </div>
                  {experimentalError && (
                    <div className="sv-pad">
                      <div className="alert">{experimentalError}</div>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>

          <section id="settings-sql" className="sv-section" hidden={!showSql}>
            <div className="sv-section-head">
              <div>
                <h2>{t('SQL connections', 'Conexiones SQL')}</h2>
                <p>
                  {t(
                    'Saved in the local configuration database. Passwords stay in that file.',
                    'Guardadas en el archivo de configuración local. Las contraseñas permanecen ahí.',
                  )}
                </p>
              </div>
              {!form && (
                <button className="btn btn-sm sv-btn" type="button" onClick={openCreate}>
                  <Icon name="plus" width={12} height={12} />
                  <span>{t('Add connection', 'Agregar conexión')}</span>
                </button>
              )}
            </div>

            <div className="sv-surface">
              {loading ? (
                <div className="sv-pad">
                  <Skeleton lines={3} height={18} />
                </div>
              ) : connections.length === 0 && !form ? (
                <p className="sv-empty">
                  {t('No saved connections yet.', 'Todavía no hay conexiones guardadas.')}
                </p>
              ) : (
                connections.map((connection) => (
                  <div className="sv-list-row" key={connection.id}>
                    <div className="sv-list-main">
                      <div className="sv-list-title">
                        <strong>{connection.name}</strong>
                        <span className={`sql-driver-pill is-${connection.driver}`}>
                          {driverShortLabel(connection.driver)}
                        </span>
                        {connection.ssl && <span className="sv-pill is-ok">SSL</span>}
                      </div>
                      <span className="sv-list-meta mono">
                        {summary(connection, t)}
                        {connection.username ? ` · ${connection.username}` : ''}
                        {connection.hasPassword ? ` · ${t('with password', 'con contraseña')}` : ''}
                      </span>
                    </div>
                    <div className="sv-list-actions">
                      <Link
                        className="btn btn-sm sv-btn"
                        to={`/sql?connection=${connection.id}`}
                      >
                        {t('Open', 'Abrir')}
                      </Link>
                      <button
                        className="sv-icon-action"
                        type="button"
                        title={t('Edit', 'Editar')}
                        aria-label={t('Edit', 'Editar')}
                        onClick={() => openEdit(connection)}
                      >
                        <Icon name="edit" width={13} height={13} />
                      </button>
                      <button
                        className="sv-icon-action is-danger"
                        type="button"
                        title={t('Delete', 'Eliminar')}
                        aria-label={t('Delete', 'Eliminar')}
                        onClick={() => void remove(connection)}
                      >
                        <Icon name="trash" width={13} height={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}

              {form && (
                <form
                  className="sv-inline-drawer"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <div className="sv-inline-drawer-head">
                    <strong>
                      {form.id
                        ? t('Edit "{name}"', 'Editar "{name}"', { name: form.name })
                        : t('New SQL connection', 'Nueva conexión SQL')}
                    </strong>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>{t('Name', 'Nombre')}</span>
                      <input
                        required
                        autoFocus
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

                        <div className="field sv-toggle-align">
                          <ToggleButton
                            checked={form.ssl}
                            label={t('Use SSL', 'Usar SSL')}
                            onChange={(checked) => setForm({ ...form, ssl: checked })}
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {formError && <div className="alert mt">{formError}</div>}

                  <div className="form-actions">
                    <button className="btn btn-sm" type="button" onClick={() => setForm(null)}>
                      {t('Cancel', 'Cancelar')}
                    </button>
                    <button className="btn btn-sm btn-primary" type="submit" disabled={saving}>
                      {saving
                        ? t('Saving…', 'Guardando…')
                        : form.id
                          ? t('Save changes', 'Guardar cambios')
                          : t('Create connection', 'Crear conexión')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>

          <section id="settings-redis" className="sv-section" hidden={!showRedis}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Redis connections', 'Conexiones Redis')}</h2>
                <p>
                  {t(
                    'Browse keys and run Redis commands. Mark sensitive instances as read-only.',
                    'Navega claves y ejecuta comandos Redis. Marca las instancias sensibles como solo lectura.',
                  )}
                </p>
              </div>
              {!redisForm && (
                <button className="btn btn-sm sv-btn" type="button" onClick={openCreateRedis}>
                  <Icon name="plus" width={12} height={12} />
                  <span>{t('Add Redis', 'Agregar Redis')}</span>
                </button>
              )}
            </div>

            <div className="sv-surface">
              {loading ? (
                <div className="sv-pad">
                  <Skeleton lines={2} height={18} />
                </div>
              ) : redisConnections.length === 0 && !redisForm ? (
                <p className="sv-empty">
                  {t(
                    'No saved Redis connections yet.',
                    'Todavía no hay conexiones Redis guardadas.',
                  )}
                </p>
              ) : (
                redisConnections.map((connection) => (
                  <div className="sv-list-row" key={connection.id}>
                    <div className="sv-list-main">
                      <div className="sv-list-title">
                        <strong>{connection.name}</strong>
                        <span className="redis-db-pill">db{connection.db}</span>
                        {connection.tls && <span className="sv-pill is-ok">TLS</span>}
                        {connection.readOnly && (
                          <span className="sv-pill is-warn">{t('read-only', 'solo lectura')}</span>
                        )}
                      </div>
                      <span className="sv-list-meta mono">
                        {connection.host}:{connection.port}
                        {connection.username ? ` · ${connection.username}` : ''}
                        {connection.hasPassword ? ` · ${t('with password', 'con contraseña')}` : ''}
                      </span>
                    </div>
                    <div className="sv-list-actions">
                      <Link
                        className="btn btn-sm sv-btn"
                        to={`/redis?connection=${connection.id}`}
                      >
                        {t('Open', 'Abrir')}
                      </Link>
                      <button
                        className="sv-icon-action"
                        type="button"
                        title={t('Edit', 'Editar')}
                        aria-label={t('Edit', 'Editar')}
                        onClick={() => openEditRedis(connection)}
                      >
                        <Icon name="edit" width={13} height={13} />
                      </button>
                      <button
                        className="sv-icon-action is-danger"
                        type="button"
                        title={t('Delete', 'Eliminar')}
                        aria-label={t('Delete', 'Eliminar')}
                        onClick={() => void removeRedis(connection)}
                      >
                        <Icon name="trash" width={13} height={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}

              {redisForm && (
                <form
                  className="sv-inline-drawer"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveRedis();
                  }}
                >
                  <div className="sv-inline-drawer-head">
                    <strong>
                      {redisForm.id
                        ? t('Edit "{name}"', 'Editar "{name}"', { name: redisForm.name })
                        : t('New Redis connection', 'Nueva conexión Redis')}
                    </strong>
                  </div>
                  <div className="form-grid">
                    <label className="field">
                      <span>{t('Name', 'Nombre')}</span>
                      <input
                        required
                        autoFocus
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

                    <div className="field sv-toggle-align">
                      <ToggleButton
                        checked={redisForm.tls}
                        label={t('Use TLS', 'Usar TLS')}
                        onChange={(checked) => setRedisForm({ ...redisForm, tls: checked })}
                      />
                    </div>

                    <div className="field sv-toggle-align">
                      <ToggleButton
                        checked={redisForm.readOnly}
                        label={t(
                          'Read-only (block write commands)',
                          'Solo lectura (bloquear escritura)',
                        )}
                        onChange={(checked) => setRedisForm({ ...redisForm, readOnly: checked })}
                      />
                    </div>
                  </div>

                  {redisFormError && <div className="alert mt">{redisFormError}</div>}

                  <div className="form-actions">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => setRedisForm(null)}
                    >
                      {t('Cancel', 'Cancelar')}
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      type="submit"
                      disabled={savingRedis}
                    >
                      {savingRedis
                        ? t('Saving…', 'Guardando…')
                        : redisForm.id
                          ? t('Save changes', 'Guardar cambios')
                          : t('Create connection', 'Crear conexión')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>

          <section id="settings-git" className="sv-section" hidden={!(showGit || githubVisible)}>
            <div className="sv-section-head">
              <div>
                <h2>{t('Git', 'Git')}</h2>
                <p>
                  {t(
                    'Pull request review prompts and GitHub accounts used by the dashboard.',
                    'Prompts de revisión de pull requests y cuentas de GitHub usadas por el dashboard.',
                  )}
                </p>
              </div>
            </div>

            <div id="settings-git-prompts" className="sv-subsection" hidden={!showGitPrompts}>
              <div className="sv-section-head">
                <div>
                  <h3>{t('Review prompts', 'Prompts de revisión')}</h3>
                  <p>
                    {t(
                      'PR title, description, and diff are appended automatically.',
                      'El título, descripción y diff del PR se agregan automáticamente.',
                    )}
                  </p>
                </div>
                <div className="sv-segmented">
                  <button
                    type="button"
                    className={promptTab === 'basic' ? 'is-active' : undefined}
                    onClick={() => setPromptTab('basic')}
                  >
                    {t('Basic', 'Básico')}
                  </button>
                  <button
                    type="button"
                    className={promptTab === 'guided' ? 'is-active' : undefined}
                    onClick={() => setPromptTab('guided')}
                  >
                    {t('Guided', 'Guiado')}
                  </button>
                  <button
                    type="button"
                    className={promptTab === 'ai' ? 'is-active' : undefined}
                    onClick={() => setPromptTab('ai')}
                  >
                    {t('AI', 'IA')}
                  </button>
                </div>
              </div>

              {loading || !appForm ? (
                <div className="sv-surface sv-pad">
                  <Skeleton lines={4} height={18} />
                </div>
              ) : (
                <form
                  id="git-prompts-form"
                  className="sv-surface"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveGitPrompts();
                  }}
                >
                  <div className="sv-row sv-row-stack">
                    {promptTab === 'basic' && (
                      <>
                        <div className="sv-row-info">
                          <strong>{t('Basic review prompt', 'Prompt de revisión básica')}</strong>
                          <span>
                            {t(
                              'Must return JSON with `summary`, `hideFiles`, and `hideHunks`.',
                              'Debe devolver JSON con `summary`, `hideFiles` y `hideHunks`.',
                            )}
                          </span>
                        </div>
                        <textarea
                          className="sv-textarea mono"
                          rows={7}
                          value={appForm.opencodeBasicPrompt}
                          onChange={(event) =>
                            setAppForm({ ...appForm, opencodeBasicPrompt: event.target.value })
                          }
                        />
                      </>
                    )}

                    {promptTab === 'guided' && (
                      <>
                        <div className="sv-row-info">
                          <strong>{t('Guided review prompt', 'Prompt de revisión guiada')}</strong>
                          <span>
                            {t(
                              'Guides step-by-step walkthroughs across pull request changes.',
                              'Guía recorridos paso a paso sobre los cambios del pull request.',
                            )}
                          </span>
                        </div>
                        <textarea
                          className="sv-textarea mono"
                          rows={7}
                          value={appForm.opencodeGuidePrompt}
                          onChange={(event) =>
                            setAppForm({ ...appForm, opencodeGuidePrompt: event.target.value })
                          }
                        />
                      </>
                    )}

                    {promptTab === 'ai' && (
                      <>
                        <div className="sv-row-info">
                          <strong>{t('AI review prompt', 'Prompt de revisión IA')}</strong>
                          <span>
                            {t(
                              'Used for deep automated code review comments.',
                              'Se usa para comentarios profundos de revisión automática.',
                            )}
                          </span>
                        </div>
                        <textarea
                          className="sv-textarea mono"
                          rows={7}
                          value={appForm.opencodeAiPrompt}
                          onChange={(event) =>
                            setAppForm({ ...appForm, opencodeAiPrompt: event.target.value })
                          }
                        />
                      </>
                    )}
                  </div>

                  {gitPromptsError && (
                    <div className="sv-pad">
                      <div className="alert">{gitPromptsError}</div>
                    </div>
                  )}

                  <div className="sv-surface-foot">
                    <span>
                      {t(
                        'Saves Basic, Guided, and AI prompts together.',
                        'Guarda los prompts Básico, Guiado e IA juntos.',
                      )}
                    </span>
                    <button
                      className="btn btn-sm btn-primary sv-btn"
                      type="submit"
                      disabled={savingGitPrompts}
                    >
                      {savingGitPrompts
                        ? t('Saving…', 'Guardando…')
                        : t('Save prompts', 'Guardar prompts')}
                    </button>
                  </div>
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
              t('Add GitHub account', 'Agregar cuenta'),
              showGithub,
              true,
            )}
          </section>

          {renderAccountSection(
            'jira',
            'settings-jira',
            t('Jira accounts', 'Cuentas de Jira'),
            t('Jira instances and credentials.', 'Instancias y credenciales de Jira.'),
            t('Add Jira account', 'Agregar cuenta'),
            showJira,
          )}

          {renderAccountSection(
            'k8s',
            'settings-k8s',
            t('Kubernetes', 'Kubernetes'),
            t(
              'Kubeconfig files and optional default contexts. Points at a local .yml file.',
              'Archivos kubeconfig y contextos por defecto opcionales. Apunta a un archivo .yml local.',
            ),
            t('Add kubeconfig', 'Agregar kubeconfig'),
            showKubernetes,
          )}
        </div>

        <aside
          className="sv-toc"
          aria-label={t('Settings search and sections', 'Búsqueda y secciones de configuración')}
        >
          <div className="sv-toc-search">
            <Icon name="search" width={13} height={13} />
            <input
              value={settingsSearch}
              placeholder={t('Search settings…', 'Buscar…')}
              onChange={(event) => setSettingsSearch(event.target.value)}
            />
            {settingsSearch && (
              <button
                type="button"
                className="sv-toc-clear"
                onClick={() => setSettingsSearch('')}
                aria-label={t('Clear search', 'Limpiar búsqueda')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>

          {tocItems.length > 0 && (
            <div className="sv-toc-nav-wrap">
              <strong className="sv-toc-title">{t('On this page', 'En esta página')}</strong>
              <nav>
                <ul className="sv-toc-list">
                  {tocItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`sv-toc-link${activeTocId === item.id ? ' is-active' : ''}`}
                        onClick={() => jumpToSection(item.id)}
                      >
                        <span>{item.label}</span>
                        {item.count !== undefined && (
                          <span className="sv-toc-count mono">{item.count}</span>
                        )}
                      </button>
                      {item.children && item.children.length > 0 && (
                        <ul className="sv-toc-sublist">
                          {item.children.map((child) => (
                            <li key={child.id}>
                              <button
                                type="button"
                                className={`sv-toc-link is-sub${
                                  activeTocId === child.id ? ' is-active' : ''
                                }`}
                                onClick={() => jumpToSection(child.id)}
                              >
                                <span>{child.label}</span>
                                {child.count !== undefined && (
                                  <span className="sv-toc-count mono">{child.count}</span>
                                )}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          )}
        </aside>
      </div>

      <QrImportModal
        open={qrImportOpen}
        onClose={() => setQrImportOpen(false)}
        onImported={(keys) => setAuthenticatorKeys(keys)}
      />
    </div>
  );
}
