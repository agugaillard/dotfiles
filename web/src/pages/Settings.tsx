import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Skeleton } from '../components';
import { Icon } from '../icons';
import { ThemePicker } from '../theme';
import { useUI } from '../ui';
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

type AppFormState = {
  dashboardName: string;
  host: string;
  port: string;
  terminalEnabled: 'auto' | 'true' | 'false';
  terminalMaxSessions: string;
  terminalIdleMinutes: string;
  terminalAllowedOrigins: string;
  dockerBin: string;
  awsProfile: string;
  awsRegion: string;
  awsEndpoint: string;
  k8sConfigPath: string;
  k8sContext: string;
};

type AccountFormState = {
  id: number | null;
  kind: IntegrationKind;
  name: string;
  token: string;
  repos: string;
  apiUrl: string;
  graphqlUrl: string;
  baseUrl: string;
  email: string;
  apiToken: string;
  apiVersion: string;
  projects: string;
  jqlFilter: string;
  estimateField: string;
  sprintField: string;
  configPath: string;
  context: string;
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
  apiUrl: '',
  graphqlUrl: '',
  baseUrl: '',
  email: '',
  apiToken: '',
  apiVersion: '3',
  projects: '',
  jqlFilter: '',
  estimateField: '',
  sprintField: '',
  configPath: '',
  context: '',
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

export default function Settings() {
  const ui = useUI();
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [redisConnections, setRedisConnections] = useState<RedisConnection[]>([]);
  const [accounts, setAccounts] = useState<IntegrationAccount[]>([]);
  const [settingsSearch, setSettingsSearch] = useState('');
  const [appForm, setAppForm] = useState<AppFormState | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  const [savingApp, setSavingApp] = useState(false);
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
    try {
      const [info, list, redisList, accountList, app] = await Promise.all([
        api.settings.storage(),
        api.settings.connections.list(),
        api.settings.redis.list(),
        api.settings.accounts.list(),
        api.settings.app.get(),
      ]);
      setStorage(info);
      setConnections(list);
      setRedisConnections(redisList);
      setAccounts(accountList);
      setAppForm({
        dashboardName: app.dashboardName,
        host: app.host,
        port: String(app.port),
        terminalEnabled: app.terminalEnabled,
        terminalMaxSessions: String(app.terminalMaxSessions),
        terminalIdleMinutes: String(app.terminalIdleMinutes),
        terminalAllowedOrigins: app.terminalAllowedOrigins,
        dockerBin: app.dockerBin,
        awsProfile: app.awsProfile,
        awsRegion: app.awsRegion,
        awsEndpoint: app.awsEndpoint,
        k8sConfigPath: app.k8sConfigPath,
        k8sContext: app.k8sContext,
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
    setSavingApp(true);
    setAppError(null);
    try {
      const updated = await api.settings.app.update({
        dashboardName: appForm.dashboardName,
        host: appForm.host,
        port: Number(appForm.port),
        terminalEnabled: appForm.terminalEnabled,
        terminalMaxSessions: Number(appForm.terminalMaxSessions),
        terminalIdleMinutes: Number(appForm.terminalIdleMinutes),
        terminalAllowedOrigins: appForm.terminalAllowedOrigins,
        dockerBin: appForm.dockerBin,
        awsProfile: appForm.awsProfile,
        awsRegion: appForm.awsRegion,
        awsEndpoint: appForm.awsEndpoint,
        k8sConfigPath: appForm.k8sConfigPath,
        k8sContext: appForm.k8sContext,
      } satisfies Partial<AppSettings>);
      setAppForm({
        dashboardName: updated.dashboardName,
        host: updated.host,
        port: String(updated.port),
        terminalEnabled: updated.terminalEnabled,
        terminalMaxSessions: String(updated.terminalMaxSessions),
        terminalIdleMinutes: String(updated.terminalIdleMinutes),
        terminalAllowedOrigins: updated.terminalAllowedOrigins,
        dockerBin: updated.dockerBin,
        awsProfile: updated.awsProfile,
        awsRegion: updated.awsRegion,
        awsEndpoint: updated.awsEndpoint,
        k8sConfigPath: updated.k8sConfigPath,
        k8sContext: updated.k8sContext,
      });
      ui.toast('Application settings saved', 'ok');
    } catch (err) {
      setAppError(err instanceof Error ? err.message : 'Could not save application settings');
    } finally {
      setSavingApp(false);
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
      apiUrl: String(config.apiUrl ?? ''),
      graphqlUrl: String(config.graphqlUrl ?? ''),
      baseUrl: String(config.baseUrl ?? ''),
      email: String(config.email ?? ''),
      apiToken: String(config.apiToken ?? ''),
      apiVersion: String(config.apiVersion ?? '3'),
      projects: Array.isArray(config.projects) ? config.projects.join(', ') : '',
      jqlFilter: String(config.jqlFilter ?? ''),
      estimateField: String(config.estimateField ?? ''),
      sprintField: String(config.sprintField ?? ''),
      configPath: String(config.configPath ?? ''),
      context: String(config.context ?? ''),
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
            ...(accountForm.apiUrl.trim() ? { apiUrl: accountForm.apiUrl.trim() } : {}),
            ...(accountForm.graphqlUrl.trim()
              ? { graphqlUrl: accountForm.graphqlUrl.trim() }
              : {}),
          }
        : accountForm.kind === 'jira'
          ? {
              baseUrl: accountForm.baseUrl,
              email: accountForm.email,
              apiToken: accountForm.apiToken,
              apiVersion: accountForm.apiVersion,
              projects: accountForm.projects.split(',').map((p) => p.trim()).filter(Boolean),
              ...(accountForm.jqlFilter.trim() ? { jqlFilter: accountForm.jqlFilter.trim() } : {}),
              ...(accountForm.estimateField.trim()
                ? { estimateField: accountForm.estimateField.trim() }
                : {}),
              ...(accountForm.sprintField.trim()
                ? { sprintField: accountForm.sprintField.trim() }
                : {}),
            }
          : {
              ...(accountForm.configPath.trim()
                ? { configPath: accountForm.configPath.trim() }
                : {}),
              ...(accountForm.context.trim() ? { context: accountForm.context.trim() } : {}),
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
    'application server host port dashboard name terminal sessions idle origins docker binary aws profile region endpoint kubernetes kubeconfig context',
  );
  const showGithub = matchesText('github account token repositories repos api graphql');
  const showJira = matchesText(
    'jira account base url email token api version projects jql estimate sprint field',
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
  const showStorage = matchesText('storage database sqlite file path');
  const anySectionVisible =
    showAppearance ||
    showApplication ||
    showGithub ||
    showJira ||
    showKubernetes ||
    showSql ||
    showRedis ||
    showStorage ||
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
              <label className="field">
                <span>API URL</span>
                <input
                  value={accountForm.apiUrl}
                  placeholder="https://api.github.com"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, apiUrl: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>GraphQL URL</span>
                <input
                  value={accountForm.graphqlUrl}
                  placeholder="https://api.github.com/graphql"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, graphqlUrl: event.target.value })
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
              <label className="field full">
                <span>Projects (comma-separated)</span>
                <input
                  value={accountForm.projects}
                  placeholder="ABC, DEF"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, projects: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Estimate field ID</span>
                <input
                  value={accountForm.estimateField}
                  placeholder="customfield_10016 (optional)"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, estimateField: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Sprint field ID</span>
                <input
                  value={accountForm.sprintField}
                  placeholder="customfield_10020 (optional)"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, sprintField: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>Extra JQL</span>
                <input
                  value={accountForm.jqlFilter}
                  placeholder="labels = team-x"
                  onChange={(event) =>
                    setAccountForm({ ...accountForm, jqlFilter: event.target.value })
                  }
                />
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
    title: string,
    description: string,
    addLabel: string,
    sectionVisible: boolean,
  ) => {
    const list = visibleAccounts(kind, sectionVisible);
    const formOpen = accountForm?.kind === kind;
    const visible = sectionVisible || formOpen || list.length > 0;
    if (!visible) return null;
    return (
      <section className="settings-block">
        <div className="settings-block-head settings-block-head-row">
          <div>
            <h2>{title}</h2>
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
      </section>
    );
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

      {!anySectionVisible && (
        <p className="connection-empty">No settings match “{settingsSearch.trim()}”.</p>
      )}

      <section className="settings-block" hidden={!showAppearance}>
        <div className="settings-block-head">
          <h2>Appearance</h2>
          <p>Choose how the dashboard looks. The preference is saved in this browser.</p>
        </div>
        <ThemePicker />
      </section>

      <section className="settings-block" hidden={!showApplication}>
        <div className="settings-block-head">
          <h2>Application</h2>
          <p>
            Server, terminal, Docker, AWS, and default Kubernetes settings. Host, port, and
            terminal changes require restarting the backend.
          </p>
        </div>

        {loading || !appForm ? (
          <Skeleton lines={4} height={18} />
        ) : (
          <form
            className="connection-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveAppSettings();
            }}
          >
            <div className="form-grid">
              <label className="field">
                <span>Dashboard name</span>
                <input
                  required
                  value={appForm.dashboardName}
                  onChange={(event) =>
                    setAppForm({ ...appForm, dashboardName: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Host</span>
                <input
                  required
                  value={appForm.host}
                  placeholder="127.0.0.1"
                  onChange={(event) => setAppForm({ ...appForm, host: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Port</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={appForm.port}
                  onChange={(event) => setAppForm({ ...appForm, port: event.target.value })}
                />
              </label>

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
                <span>Max terminal sessions</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={appForm.terminalMaxSessions}
                  onChange={(event) =>
                    setAppForm({ ...appForm, terminalMaxSessions: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Terminal idle minutes</span>
                <input
                  type="number"
                  min={0}
                  max={480}
                  value={appForm.terminalIdleMinutes}
                  onChange={(event) =>
                    setAppForm({ ...appForm, terminalIdleMinutes: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>Terminal allowed origins</span>
                <input
                  value={appForm.terminalAllowedOrigins}
                  placeholder="http://localhost:5173, https://..."
                  onChange={(event) =>
                    setAppForm({ ...appForm, terminalAllowedOrigins: event.target.value })
                  }
                />
              </label>

              <label className="field">
                <span>Docker binary</span>
                <input
                  value={appForm.dockerBin}
                  placeholder="docker"
                  onChange={(event) =>
                    setAppForm({ ...appForm, dockerBin: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>AWS profile</span>
                <input
                  value={appForm.awsProfile}
                  placeholder="default"
                  onChange={(event) =>
                    setAppForm({ ...appForm, awsProfile: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>AWS region</span>
                <input
                  value={appForm.awsRegion}
                  placeholder="us-east-1"
                  onChange={(event) =>
                    setAppForm({ ...appForm, awsRegion: event.target.value })
                  }
                />
              </label>
              <label className="field full">
                <span>AWS endpoint URL</span>
                <input
                  value={appForm.awsEndpoint}
                  placeholder="http://localhost:4566"
                  onChange={(event) =>
                    setAppForm({ ...appForm, awsEndpoint: event.target.value })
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
            </div>

            {appError && <div className="alert mt">{appError}</div>}

            <div className="form-actions">
              <button className="btn btn-primary" type="submit" disabled={savingApp}>
                {savingApp ? 'Saving…' : 'Save application settings'}
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="settings-block" hidden={!showSql}>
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

      <section className="settings-block" hidden={!showRedis}>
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

      {renderAccountSection(
        'github',
        'GitHub accounts',
        'Tokens and repositories for GitHub. Each account has its own rate limit and permissions.',
        'Add GitHub account',
        showGithub,
      )}

      {renderAccountSection(
        'jira',
        'Jira accounts',
        'Jira instances, credentials, projects, and custom field mappings.',
        'Add Jira account',
        showJira,
      )}

      {renderAccountSection(
        'k8s',
        'Kubernetes kubeconfigs',
        'Kubeconfig files and optional default contexts. This is not an account: it points at a local .yml file.',
        'Add kubeconfig',
        showKubernetes,
      )}

      <section className="settings-block" hidden={!showStorage}>
        <div className="settings-block-head">
          <h2>Storage</h2>
          <p>App configuration lives in a local SQLite file.</p>
        </div>
        <p className="settings-note">
          File: <code>{storage?.databasePath ?? 'loading…'}</code>
          <br />
          Contains {storage?.connections ?? 0} SQL connection(s),{' '}
          {storage?.redisConnections ?? 0} Redis connection(s), {storage?.services ?? 0} service(s),
          and {storage?.httpEnvironments ?? 0} HTTP environment(s). It is protected by filesystem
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
