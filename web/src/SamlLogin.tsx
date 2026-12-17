import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { api, type AuthenticatorKey, type SamlStatus } from './lib/api';
import { TerminalSession } from './pages/Terminal';
import { useTheme } from './theme';
import { useI18n } from './lib/i18n';
import { generateTotp, totpKeyLabel } from './lib/totp';

type Phase = 'running' | 'mfa' | 'ok' | 'error' | 'terminal';

const openSamlDrawers = new Set<symbol>();
const samlOpenListeners = new Set<() => void>();

function emitSamlOpenChange(): void {
  for (const listener of samlOpenListeners) listener();
}

function subscribeSamlOpen(listener: () => void): () => void {
  samlOpenListeners.add(listener);
  return () => {
    samlOpenListeners.delete(listener);
  };
}

function getSamlLoginOpen(): boolean {
  return openSamlDrawers.size > 0;
}

export function useSamlLoginOpen(): boolean {
  return useSyncExternalStore(subscribeSamlOpen, getSamlLoginOpen, getSamlLoginOpen);
}

function authenticatorStorageKey(account: string): string {
  return `xj-aws-authenticator-key:${account}`;
}

export function readSelectedAuthenticator(account: string): string {
  try {
    return localStorage.getItem(authenticatorStorageKey(account)) ?? '';
  } catch {
    return '';
  }
}

export function writeSelectedAuthenticator(account: string, keyId: string): void {
  try {
    if (keyId) localStorage.setItem(authenticatorStorageKey(account), keyId);
    else localStorage.removeItem(authenticatorStorageKey(account));
  } catch {
    // ignore storage failures
  }
}

/**
 * Signs in with saml2aws without prompting for the username or password:
 * both are already stored by saml2aws, so the login runs with --skip-prompt
 * and only the MFA code is requested, in a field instead of a terminal.
 */
export function SamlLoginDrawer({
  account,
  onClose,
}: {
  account: string;
  onClose: () => void;
}) {
  const { resolved } = useTheme();
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('running');
  const [token, setToken] = useState('');
  const [authKeys, setAuthKeys] = useState<AuthenticatorKey[]>([]);
  const [selectedKeyId, setSelectedKeyId] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const run = useCallback(
    async (code?: string) => {
      setPhase('running');
      setError(null);
      try {
        const result = await api.saml.login(account, code);
        setOutput(result.output);
        if (result.ok) {
          setPhase('ok');
        } else if (result.mfaRequired) {
          setPhase('mfa');
        } else if (code) {
          // The code was sent but the IdP rejected it: ask for a fresh one.
          setError(
            t(
              'The MFA code was rejected. Try a new one.',
              'El código MFA fue rechazado. Probá con uno nuevo.',
            ),
          );
          setPhase('mfa');
        } else {
          setError(t('Could not sign in.', 'No se pudo iniciar sesión.'));
          setPhase('error');
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : t('Could not sign in.', 'No se pudo iniciar sesión.'),
        );
        setPhase('error');
      }
    },
    [account, t],
  );

  const started = useRef(false);
  useEffect(() => {
    // React StrictMode mounts twice in development; never fire two logins.
    if (started.current) return;
    started.current = true;
    void run();
  }, [run]);

  useEffect(() => {
    let alive = true;
    api.authenticator.keys
      .list()
      .then((keys) => {
        if (!alive) return;
        setAuthKeys(keys);
        const stored = readSelectedAuthenticator(account);
        if (stored === 'manual') {
          setSelectedKeyId('');
        } else {
          const selected =
            keys.find((key) => String(key.id) === stored) ?? keys[0] ?? null;
          setSelectedKeyId(selected ? String(selected.id) : '');
        }
      })
      .catch(() => {
        if (alive) setAuthKeys([]);
      });
    return () => {
      alive = false;
    };
  }, [account]);

  const selectedKey =
    authKeys.find((key) => String(key.id) === selectedKeyId) ?? null;

  useEffect(() => {
    if (phase !== 'mfa' || !selectedKey) return;
    let alive = true;
    let timer: number | undefined;
    const period = selectedKey.period || 30;
    const tick = async () => {
      const seconds = Math.floor(Date.now() / 1000);
      if (alive) setSecondsLeft(period - (seconds % period));
      try {
        const code = await generateTotp(selectedKey);
        if (alive) setToken(code);
      } catch {
        // Keep the manual input usable if generation fails.
      }
      if (alive) timer = window.setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [phase, selectedKey]);

  useEffect(() => {
    if (phase !== 'mfa') return;
    if (selectedKey) return;
    inputRef.current?.focus();
  }, [phase, selectedKey]);

  useEffect(() => {
    if (phase !== 'ok') return;
    const timer = window.setTimeout(onClose, 1400);
    return () => window.clearTimeout(timer);
  }, [phase, onClose]);

  const submit = () => {
    const code = token.trim();
    if (!/^\d{6,8}$/.test(code)) return;
    setToken('');
    void run(code);
  };

  const statusLine = (() => {
    if (phase === 'running')
      return t('Signing in as {account}…', 'Iniciando sesión como {account}…', { account });
    if (phase === 'ok')
      return t('Signed in ({account}).', 'Sesión iniciada ({account}).', { account });
    if (phase === 'mfa')
      return (
        error ??
        t('Enter the MFA code for {account}.', 'Ingresá el código MFA de {account}.', { account })
      );
    if (phase === 'error') return error ?? t('Could not sign in.', 'No se pudo iniciar sesión.');
    return '';
  })();

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer saml-login-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={t('SAML login for {account}', 'Inicio de sesión SAML para {account}', {
          account,
        })}
      >
        <header className="drawer-head">
          <div>
            <h2>{t('Sign in with SAML', 'Iniciar sesión con SAML')}</h2>
            <p className="muted mono">{account}</p>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'Cerrar')}
          >
            ✕
          </button>
        </header>

        {phase === 'terminal' ? (
          <>
            <div className="saml-login-body">
              <TerminalSession
                resolved={resolved}
                samlAccount={account}
                sessionKey={`saml-login-${account}`}
              />
            </div>
            <footer className="saml-login-foot">
              <span className="muted">
                {t(
                  'Interactive login: type the MFA code in the terminal. When you are done, close this panel.',
                  'Login interactivo: escribí el código MFA en la terminal. Al terminar, cerrá este panel.',
                )}
              </span>
            </footer>
          </>
        ) : (
          <div className="saml-login-form">
            <p className={error ? 'saml-login-status is-error' : 'saml-login-status'}>
              {phase === 'ok' && <span aria-hidden="true">✓ </span>}
              {statusLine}
            </p>

            {phase === 'mfa' && (
              <form
                className="saml-mfa"
                onSubmit={(event) => {
                  event.preventDefault();
                  submit();
                }}
              >
                <div className="saml-mfa-fields">
                  <label className="field grow">
                    <span>{t('Authenticator key', 'Key del autenticador')}</span>
                    <select
                      value={selectedKeyId}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSelectedKeyId(value);
                        writeSelectedAuthenticator(account, value || 'manual');
                        if (!value) setToken('');
                      }}
                    >
                      <option value="">{t('Manual code', 'Código manual')}</option>
                      {authKeys.map((key) => (
                        <option key={key.id} value={key.id}>
                          {totpKeyLabel(key)}
                        </option>
                      ))}
                    </select>
                    {selectedKey && (
                      <span className="settings-field-hint">
                        {t(
                          'Code refreshes in {seconds}s',
                          'El código se renueva en {seconds}s',
                          { seconds: secondsLeft },
                        )}
                      </span>
                    )}
                  </label>
                  <label className="field grow">
                    <span>{t('MFA code', 'Código MFA')}</span>
                    <input
                      ref={inputRef}
                      value={token}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      readOnly={Boolean(selectedKey)}
                      placeholder="123456"
                      onChange={(event) => setToken(event.target.value.replace(/\D/g, ''))}
                    />
                  </label>
                </div>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={!/^\d{6,8}$/.test(token)}
                >
                  {t('Sign in', 'Iniciar sesión')}
                </button>
              </form>
            )}

            {phase === 'mfa' && authKeys.length === 0 && (
              <p className="saml-login-hint">
                {t(
                  'No authenticator keys imported. Import one in',
                  'No hay keys del autenticador importadas. Importá una en',
                )}{' '}
                <a href="/settings#settings-application">Settings → Application</a>.
              </p>
            )}

            {phase === 'error' && (
              <div className="saml-login-actions">
                <button className="btn" type="button" onClick={() => void run()}>
                  {t('Retry', 'Reintentar')}
                </button>
              </div>
            )}

            {output && (phase === 'error' || phase === 'ok') && (
              <details className="saml-login-details">
                <summary>{t('Details', 'Detalle')}</summary>
                <pre className="saml-log-output">{output}</pre>
              </details>
            )}

            <footer className="saml-login-foot saml-login-foot-inline">
              <button
                className="link-btn"
                type="button"
                onClick={() => setPhase('terminal')}
              >
                {t('Use the interactive terminal', 'Usar terminal interactiva')}
              </button>
              <span className="muted">
                {t(
                  'The username and password are read by saml2aws; they are not requested here.',
                  'El usuario y el password los toma saml2aws; no se piden acá.',
                )}
              </span>
            </footer>
          </div>
        )}
      </aside>
    </div>
  );
}

export function useSamlLogin(onClosed?: () => void) {
  const [account, setAccount] = useState<string | null>(null);
  const tokenRef = useRef<symbol | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  const clearToken = useCallback(() => {
    if (!tokenRef.current) return;
    openSamlDrawers.delete(tokenRef.current);
    tokenRef.current = null;
    emitSamlOpenChange();
  }, []);

  const openSamlLogin = useCallback((nextAccount: string) => {
    if (!tokenRef.current) {
      tokenRef.current = Symbol('saml-login');
      openSamlDrawers.add(tokenRef.current);
      emitSamlOpenChange();
    }
    setAccount(nextAccount);
  }, []);

  const closeSamlLogin = useCallback(() => {
    clearToken();
    setAccount(null);
    onClosedRef.current?.();
  }, [clearToken]);

  useEffect(() => clearToken, [clearToken]);

  const drawer: ReactNode = account ? (
    <SamlLoginDrawer account={account} onClose={closeSamlLogin} />
  ) : null;
  return { openSamlLogin, samlDrawer: drawer };
}

/** SAML accounts from ~/.saml2aws, fetched once and cached for the session. */
let cache: SamlStatus | null = null;

export function useSamlAccounts() {
  const [status, setStatus] = useState<SamlStatus | null>(cache);

  const load = useCallback(async () => {
    try {
      const data = await api.saml.accounts();
      cache = data;
      setStatus(data);
    } catch {
      setStatus({ available: false, accounts: [] });
    }
  }, []);

  useEffect(() => {
    if (!cache) void load();
  }, [load]);

  return status;
}

/**
 * Picks the account to sign in with: the AWS profile requested by the caller
 * (for example the one a kubeconfig uses) when it is a SAML account,
 * otherwise the first configured one.
 */
export function pickSamlAccount(
  status: SamlStatus | null,
  preferred?: string | null,
): string | null {
  if (!status?.available || status.accounts.length === 0) return null;
  if (preferred && status.accounts.includes(preferred)) return preferred;
  // "default" is the saml2aws fallback profile; prefer a named account.
  return status.accounts.find((account) => account !== 'default') ?? status.accounts[0] ?? null;
}
