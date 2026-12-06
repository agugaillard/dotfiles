import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MOD_SYMBOL } from './App';
import { NotificationBell } from './Notifications';
import { Icon } from './icons';
import { api, type AppStatusPayload } from './lib/api';
import { useI18n } from './lib/i18n';
import { useSamlLogin } from './SamlLogin';

type PopoverKey = 'github' | 'jira' | 'k8s' | 'aws' | 'saml' | null;

function summarizeList(items: string[], emptyLabel: string, maxInline = 2): string {
  if (items.length === 0) return emptyLabel;
  if (items.length <= maxInline) return items.join(', ');
  return `${items.slice(0, maxInline).join(', ')} +${items.length - maxInline}`;
}

export default function StatusBar({
  onOpenPalette,
  onToggleChat,
  chatOpen = false,
  onOpenShortcuts,
}: {
  onOpenPalette?: () => void;
  onToggleChat?: () => void;
  chatOpen?: boolean;
  onOpenShortcuts?: () => void;
}) {
  const location = useLocation();
  const { t } = useI18n();
  const [status, setStatus] = useState<AppStatusPayload | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openPopover, setOpenPopover] = useState<PopoverKey>(null);
  const barRef = useRef<HTMLElement>(null);
  const prevPath = useRef(location.pathname);

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    try {
      const data = await api.appStatus(force);
      setStatus(data);
      setOffline(false);
    } catch {
      setOffline(true);
    } finally {
      if (force) setRefreshing(false);
    }
  }, []);

  const { openSamlLogin, samlDrawer } = useSamlLogin(() => void load(true));

  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(false);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Refresh when leaving Settings so newly added/edited accounts show immediately.
  useEffect(() => {
    if (prevPath.current === '/settings' && location.pathname !== '/settings') {
      void load(true);
    }
    prevPath.current = location.pathname;
    setOpenPopover(null);
  }, [location.pathname, load]);

  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (event: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenPopover(null);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  const toggle = (key: Exclude<PopoverKey, null>) => {
    setOpenPopover((current) => (current === key ? null : key));
  };

  // GitHub summary
  const ghItems = status?.github ?? [];
  const ghLabels = ghItems.map((acc) => (acc.login ? `@${acc.login}` : acc.name));
  const ghTone =
    ghItems.length === 0
      ? 'muted'
      : ghItems.every((acc) => acc.reachable)
        ? 'ok'
        : ghItems.some((acc) => acc.reachable)
          ? 'warn'
          : 'bad';

  // Jira summary
  const jiraItems = status?.jira ?? [];
  const jiraLabels = jiraItems.map((acc) => acc.user || acc.email || acc.name);
  const jiraTone =
    jiraItems.length === 0
      ? 'muted'
      : jiraItems.every((acc) => acc.reachable)
        ? 'ok'
        : jiraItems.some((acc) => acc.reachable)
          ? 'warn'
          : 'bad';

  // Kubernetes (.kube) summary
  const kubeAccounts = status?.k8s.accounts ?? [];
  const kubeDirFiles = status?.k8s.kubeDirFiles ?? [];
  const kubeFileNames = kubeDirFiles.map((file) => file.name);
  const kubeLoadedCount = kubeAccounts.filter((acc) => acc.loaded).length;
  const kubeTone =
    kubeLoadedCount > 0 || kubeDirFiles.length > 0
      ? kubeAccounts.some((acc) => !acc.loaded)
        ? 'warn'
        : 'ok'
      : 'muted';
  const noKube = t('no .kube', 'sin .kube');
  const kubeLabel =
    kubeFileNames.length > 0
      ? summarizeList(kubeFileNames, noKube, 2)
      : kubeAccounts.length > 0
        ? summarizeList(kubeAccounts.map((acc) => acc.name), noKube, 2)
        : noKube;

  // AWS profiles summary
  const awsProfiles = status?.aws.profiles ?? [];
  const awsActive = status?.aws.activeProfile;
  const awsTone =
    awsActive || awsProfiles.length > 0 || status?.aws.hasEnvCredentials ? 'ok' : 'muted';
  const awsLabel =
    awsProfiles.length > 0
      ? awsActive
        ? awsProfiles.length > 1
          ? `${awsActive} (+${awsProfiles.length - 1})`
          : awsActive
        : summarizeList(
            awsProfiles.map((p) => p.name),
            t('no profiles', 'sin perfiles'),
            2,
          )
      : status?.aws.hasEnvCredentials
        ? t('env creds', 'credenciales de entorno')
        : t('no profiles', 'sin perfiles');

  const samlAccounts = status?.saml.accounts ?? [];
  const samlAvailable = status?.saml.available ?? false;
  const samlTone = samlAvailable ? (samlAccounts.length > 0 ? 'ok' : 'muted') : 'muted';
  const samlLabel = samlAvailable
    ? summarizeList(samlAccounts, t('no accounts', 'sin cuentas'), 2)
    : t('not installed', 'no instalado');

  const tunnelsCount = status?.k8s.activeTunnels ?? 0;

  return (
    <>
      <footer
        className="status-bar"
        ref={barRef}
        aria-label={t('Application status', 'Estado de la aplicación')}
      >
        <div className="status-bar-group">
          <Link
            to="/"
            className="status-item status-item-api"
            title={
              offline
                ? t('Backend unreachable', 'No se puede contactar al backend')
                : t('Backend connected', 'Backend conectado')
            }
          >
            <span className={`status-dot status-dot-${offline ? 'bad' : 'ok'}`} />
            <span>{offline ? t('Offline', 'Sin conexión') : t('API', 'API')}</span>
          </Link>

          <span className="status-sep" aria-hidden="true" />

          {/* GitHub */}
          <div className="status-slot">
            <button
              type="button"
              className={`status-item${openPopover === 'github' ? ' is-open' : ''}`}
              onClick={() => toggle('github')}
              title={t('GitHub accounts', 'Cuentas de GitHub')}
            >
              <span className={`status-dot status-dot-${ghTone}`} />
              <Icon name="git" width={12} height={12} />
              <span className="status-item-value">
                {summarizeList(ghLabels, t('GitHub: none', 'GitHub: ninguna'))}
              </span>
            </button>

            {openPopover === 'github' && (
              <div
                className="status-popover"
                role="dialog"
                aria-label={t('GitHub status', 'Estado de GitHub')}
              >
                <div className="status-popover-head">
                  <strong>{t('GitHub accounts', 'Cuentas de GitHub')}</strong>
                  <Link to="/github" className="inline-link" onClick={() => setOpenPopover(null)}>
                    {t('Open', 'Abrir')}
                  </Link>
                </div>
                {ghItems.length === 0 ? (
                  <p className="status-popover-empty">
                    {t('No GitHub accounts configured.', 'No hay cuentas de GitHub configuradas.')}{' '}
                    <Link
                      to="/settings"
                      className="inline-link"
                      onClick={() => setOpenPopover(null)}
                    >
                      {t('Add in Settings', 'Agregar en Configuración')}
                    </Link>
                  </p>
                ) : (
                  <ul className="status-popover-list">
                    {ghItems.map((acc) => (
                      <li key={acc.id}>
                        <span
                          className={`status-dot status-dot-${acc.reachable ? 'ok' : 'bad'}`}
                        />
                        <span className="status-popover-main">
                          <strong>{acc.login ? `@${acc.login}` : acc.name}</strong>
                          <small>{acc.error ? acc.error : acc.name}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Jira */}
          <div className="status-slot">
            <button
              type="button"
              className={`status-item${openPopover === 'jira' ? ' is-open' : ''}`}
              onClick={() => toggle('jira')}
              title={t('Jira accounts', 'Cuentas de Jira')}
            >
              <span className={`status-dot status-dot-${jiraTone}`} />
              <Icon name="jira" width={12} height={12} />
              <span className="status-item-value">
                {summarizeList(jiraLabels, t('Jira: none', 'Jira: ninguna'))}
              </span>
            </button>

            {openPopover === 'jira' && (
              <div
                className="status-popover"
                role="dialog"
                aria-label={t('Jira status', 'Estado de Jira')}
              >
                <div className="status-popover-head">
                  <strong>{t('Jira accounts', 'Cuentas de Jira')}</strong>
                  <Link to="/jira" className="inline-link" onClick={() => setOpenPopover(null)}>
                    {t('Open', 'Abrir')}
                  </Link>
                </div>
                {jiraItems.length === 0 ? (
                  <p className="status-popover-empty">
                    {t('No Jira accounts configured.', 'No hay cuentas de Jira configuradas.')}{' '}
                    <Link
                      to="/settings"
                      className="inline-link"
                      onClick={() => setOpenPopover(null)}
                    >
                      {t('Add in Settings', 'Agregar en Configuración')}
                    </Link>
                  </p>
                ) : (
                  <ul className="status-popover-list">
                    {jiraItems.map((acc) => (
                      <li key={acc.id}>
                        <span
                          className={`status-dot status-dot-${acc.reachable ? 'ok' : 'bad'}`}
                        />
                        <span className="status-popover-main">
                          <strong>{acc.user || acc.email || acc.name}</strong>
                          <small>
                            {acc.error
                              ? acc.error
                              : acc.email && acc.user
                                ? `${acc.name} · ${acc.email}`
                                : acc.baseUrl || acc.name}
                          </small>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Kubernetes (.kube) */}
          <div className="status-slot">
            <button
              type="button"
              className={`status-item${openPopover === 'k8s' ? ' is-open' : ''}`}
              onClick={() => toggle('k8s')}
              title={t('Loaded .kube configs', 'Configuraciones .kube cargadas')}
            >
              <span className={`status-dot status-dot-${kubeTone}`} />
              <Icon name="kubernetes" width={12} height={12} />
              <span className="status-item-value">.kube: {kubeLabel}</span>
            </button>

            {openPopover === 'k8s' && (
              <div
                className="status-popover status-popover-wide"
                role="dialog"
                aria-label={t('Kubernetes configs', 'Configuraciones de Kubernetes')}
              >
                <div className="status-popover-head">
                  <strong>{t('Kubernetes (.kube)', 'Kubernetes (.kube)')}</strong>
                  <Link
                    to="/kubernetes"
                    className="inline-link"
                    onClick={() => setOpenPopover(null)}
                  >
                    {t('Open', 'Abrir')}
                  </Link>
                </div>

                {kubeAccounts.length > 0 && (
                  <>
                    <div className="status-popover-section">
                      {t('Configured accounts', 'Cuentas configuradas')}
                    </div>
                    <ul className="status-popover-list">
                      {kubeAccounts.map((acc) => (
                        <li key={`${acc.id ?? 'default'}-${acc.name}`}>
                          <span
                            className={`status-dot status-dot-${acc.loaded ? 'ok' : 'bad'}`}
                          />
                          <span className="status-popover-main">
                            <strong>{acc.name}</strong>
                            <small className="mono">
                              {acc.error
                                ? acc.error
                                : `${acc.configPath} · ${acc.contexts.length} ctx${
                                    acc.currentContext ? ` (${acc.currentContext})` : ''
                                  }`}
                            </small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                <div className="status-popover-section">
                  {t('Files in ~/.kube', 'Archivos en ~/.kube')}
                </div>
                {kubeDirFiles.length === 0 ? (
                  <p className="status-popover-empty">
                    {t(
                      'No kubeconfig files found in ~/.kube.',
                      'No se encontraron archivos kubeconfig en ~/.kube.',
                    )}
                  </p>
                ) : (
                  <ul className="status-popover-list">
                    {kubeDirFiles.map((file) => (
                      <li key={file.name}>
                        <span
                          className={`status-dot status-dot-${file.valid ? 'ok' : 'warn'}`}
                        />
                        <span className="status-popover-main">
                          <strong className="mono">{file.name}</strong>
                          <small>
                            {file.contexts.length} ctx
                            {file.currentContext ? ` · ${file.currentContext}` : ''}
                          </small>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* SAML sessions */}
          {samlAvailable && (
            <div className="status-slot">
              <button
                type="button"
                className={`status-item${openPopover === 'saml' ? ' is-open' : ''}`}
                onClick={() => toggle('saml')}
                title={t('SAML logins', 'Inicios de sesión SAML')}
              >
                <span className={`status-dot status-dot-${samlTone}`} />
                <span className="status-item-value">saml: {samlLabel}</span>
              </button>

              {openPopover === 'saml' && (
                <div
                  className="status-popover"
                  role="dialog"
                  aria-label={t('SAML logins', 'Inicios de sesión SAML')}
                >
                  <div className="status-popover-head">
                    <strong>{t('SAML logins', 'Inicios de sesión SAML')}</strong>
                  </div>
                  {samlAccounts.length === 0 ? (
                    <p className="status-popover-empty">
                      {t('No accounts in', 'No hay cuentas en')} <code>~/.saml2aws</code>.
                    </p>
                  ) : (
                    <ul className="status-popover-list">
                      {samlAccounts.map((account) => (
                        <li key={account}>
                          <button
                            type="button"
                            className="status-popover-row"
                            onClick={() => {
                              setOpenPopover(null);
                              openSamlLogin(account);
                            }}
                            title={`saml2aws login -a ${account}`}
                          >
                            <span className="status-dot status-dot-muted" />
                            <span className="status-popover-main">
                              <strong className="mono">{account}</strong>
                              <small>{t('click to sign in', 'clic para iniciar sesión')}</small>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* AWS Profiles */}
          <div className="status-slot">
            <button
              type="button"
              className={`status-item${openPopover === 'aws' ? ' is-open' : ''}`}
              onClick={() => toggle('aws')}
              title={t('AWS profiles', 'Perfiles de AWS')}
            >
              <span className={`status-dot status-dot-${awsTone}`} />
              <Icon name="aws" width={13} height={13} />
              <span className="status-item-value">{awsLabel}</span>
            </button>

            {openPopover === 'aws' && (
              <div
                className="status-popover"
                role="dialog"
                aria-label={t('AWS profiles', 'Perfiles de AWS')}
              >
                <div className="status-popover-head">
                  <strong>{t('AWS profiles', 'Perfiles de AWS')}</strong>
                  <Link to="/aws" className="inline-link" onClick={() => setOpenPopover(null)}>
                    {t('Open', 'Abrir')}
                  </Link>
                </div>
                {awsProfiles.length === 0 ? (
                  <p className="status-popover-empty">
                    {status?.aws.hasEnvCredentials
                      ? t(
                          'Using environment credentials ({region}).',
                          'Usando credenciales de entorno ({region}).',
                          { region: status.aws.activeRegion },
                        )
                      : t(
                          'No profiles found in ~/.aws/config or ~/.aws/credentials.',
                          'No se encontraron perfiles en ~/.aws/config ni ~/.aws/credentials.',
                        )}
                  </p>
                ) : (
                  <ul className="status-popover-list">
                    {awsProfiles.map((profile) => {
                      const isActive = profile.name === awsActive;
                      const canSignIn = samlAccounts.includes(profile.name);
                      const body = (
                        <>
                          <span
                            className={`status-dot status-dot-${isActive ? 'ok' : 'muted'}`}
                          />
                          <span className="status-popover-main">
                            <strong className="mono">
                              {profile.name}
                              {isActive ? t(' (active)', ' (activo)') : ''}
                            </strong>
                            <small>
                              {profile.region ?? status?.aws.activeRegion ?? '—'}
                              {canSignIn ? ` · ${t('click to sign in', 'clic para iniciar sesión')}` : ''}
                            </small>
                          </span>
                        </>
                      );
                      return (
                        <li key={profile.name}>
                          {canSignIn ? (
                            <button
                              type="button"
                              className="status-popover-row"
                              onClick={() => {
                                setOpenPopover(null);
                                openSamlLogin(profile.name);
                              }}
                              title={`saml2aws login -a ${profile.name}`}
                            >
                              {body}
                            </button>
                          ) : (
                            body
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="status-bar-group status-bar-right">
          {tunnelsCount > 0 && (
            <Link
              to="/kubernetes"
              className="status-item status-item-tunnel"
              title={t('Active Kubernetes port-forward tunnels', 'Túneles activos de Kubernetes')}
            >
              <span className="status-dot status-dot-ok" />
              <span>
                {tunnelsCount === 1
                  ? t('{count} tunnel', '{count} túnel', { count: tunnelsCount })
                  : t('{count} tunnels', '{count} túneles', { count: tunnelsCount })}
              </span>
            </Link>
          )}
          <NotificationBell variant="status" />
          {onOpenPalette && (
            <button
              type="button"
              className="status-item"
              onClick={onOpenPalette}
              title={t('Command palette ({shortcut})', 'Paleta de comandos ({shortcut})', {
                shortcut: `${MOD_SYMBOL}K`,
              })}
            >
              <Icon name="search" width={11} height={11} />
              <span>{MOD_SYMBOL}K</span>
            </button>
          )}
          {onToggleChat && (
            <button
              type="button"
              className={`status-item${chatOpen ? ' is-open' : ''}`}
              onClick={onToggleChat}
              title={t('Toggle OpenCode AI ({shortcut})', 'Mostrar u ocultar OpenCode AI ({shortcut})', {
                shortcut: `${MOD_SYMBOL}I`,
              })}
            >
              <Icon name="sparkles" width={11} height={11} />
              <span>AI</span>
            </button>
          )}
          {onOpenShortcuts && (
            <button
              type="button"
              className="status-item"
              onClick={onOpenShortcuts}
              title={t('Keyboard shortcuts (?)', 'Atajos de teclado (?)')}
              aria-label={t('Keyboard shortcuts', 'Atajos de teclado')}
            >
              <span>?</span>
            </button>
          )}
          <button
            type="button"
            className="status-item"
            disabled={refreshing}
            onClick={() => void load(true)}
            title={t('Refresh app status', 'Actualizar estado de la aplicación')}
            aria-label={t('Refresh app status', 'Actualizar estado de la aplicación')}
          >
            <Icon
              name="refresh"
              width={11}
              height={11}
              className={refreshing ? 'is-spinning' : undefined}
            />
          </button>
        </div>
      </footer>
      {samlDrawer}
    </>
  );
}
