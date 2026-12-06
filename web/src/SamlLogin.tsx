import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type SamlStatus } from './lib/api';
import { TerminalSession } from './pages/Terminal';
import { useTheme } from './theme';
import { useI18n } from './lib/i18n';

type Phase = 'running' | 'mfa' | 'ok' | 'error' | 'terminal';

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
    if (phase !== 'mfa') return;
    inputRef.current?.focus();
  }, [phase]);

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
                <label className="field grow">
                  <span>{t('MFA code', 'Código MFA')}</span>
                  <input
                    ref={inputRef}
                    value={token}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={8}
                    placeholder="123456"
                    onChange={(event) => setToken(event.target.value.replace(/\D/g, ''))}
                  />
                </label>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={!/^\d{6,8}$/.test(token)}
                >
                  {t('Sign in', 'Iniciar sesión')}
                </button>
              </form>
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
  const drawer: ReactNode = account ? (
    <SamlLoginDrawer
      account={account}
      onClose={() => {
        setAccount(null);
        onClosed?.();
      }}
    />
  ) : null;
  return { openSamlLogin: setAccount, samlDrawer: drawer };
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
