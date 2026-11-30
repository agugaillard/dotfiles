import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type SamlStatus } from './lib/api';
import { TerminalSession } from './pages/Terminal';
import { useTheme } from './theme';

/**
 * Runs `saml2aws login -a <account>` inside the app terminal so the SAML
 * provider can prompt for the password and MFA without the dashboard ever
 * touching the credentials.
 */
export function SamlLoginDrawer({
  account,
  onClose,
}: {
  account: string;
  onClose: () => void;
}) {
  const { resolved } = useTheme();

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer saml-login-drawer"
        onClick={(event) => event.stopPropagation()}
        aria-label={`SAML login for ${account}`}
      >
        <header className="drawer-head">
          <div>
            <h2>Sign in with SAML</h2>
            <p className="muted mono">saml2aws login -a {account}</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="saml-login-body">
          <TerminalSession
            resolved={resolved}
            samlAccount={account}
            sessionKey={`saml-login-${account}`}
          />
        </div>
        <footer className="saml-login-foot">
          <span className="muted">
            Escribí tu password y el código MFA acá. Al terminar, cerrá este panel.
          </span>
        </footer>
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

/** SAML accounts from ~/.saml2aws, fetched once per mount and cached for the session. */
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
