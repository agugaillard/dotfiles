import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type SamlStatus } from './lib/api';
import { useI18n } from './lib/i18n';
import { profileStorageKey } from './lib/profile';
import { generateTotp } from './lib/totp';
import { useUI } from './ui';

function authenticatorStorageKey(account: string): string {
  return profileStorageKey(`xj-aws-authenticator-key:${account}`);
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

function conciseError(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLine = lines.find((line) =>
    /error|failed|invalid|denied|rejected|expired|token/i.test(line),
  );
  const detail = errorLine ?? lines[lines.length - 1] ?? '';
  return detail.slice(0, 260);
}

export function useSamlLogin(onClosed?: () => void) {
  const { t } = useI18n();
  const { toast } = useUI();
  const inFlightRef = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  const openSamlLogin = useCallback(
    (account: string) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;

      toast(
        t('Signing in as {account}…', 'Iniciando sesión como {account}…', { account }),
        'default',
      );

      void (async () => {
        try {
          const first = await api.saml.login(account);
          if (first.ok) {
            toast(
              t('Signed in ({account}).', 'Sesión iniciada ({account}).', { account }),
              'ok',
            );
            return;
          }
          if (!first.mfaRequired) {
            const detail = conciseError(first.output);
            toast(
              detail
                ? t(
                    'Could not sign in as {account}: {detail}',
                    'No se pudo iniciar sesión como {account}: {detail}',
                    { account, detail },
                  )
                : t(
                    'Could not sign in as {account}.',
                    'No se pudo iniciar sesión como {account}.',
                    { account },
                  ),
              'danger',
            );
            return;
          }

          const stored = readSelectedAuthenticator(account);
          if (!stored || stored === 'manual') {
            toast(
              t(
                'No authenticator key configured for {account}. Choose one in Settings → AWS.',
                'No hay key del autenticador configurada para {account}. Elegí una en Configuración → AWS.',
                { account },
              ),
              'danger',
            );
            return;
          }
          const keys = await api.authenticator.keys.list();
          const key = keys.find((item) => String(item.id) === stored);
          if (!key) {
            toast(
              t(
                'The authenticator key for {account} no longer exists. Update it in Settings → AWS.',
                'La key del autenticador de {account} ya no existe. Actualizala en Configuración → AWS.',
                { account },
              ),
              'danger',
            );
            return;
          }

          const code = await generateTotp(key);
          const result = await api.saml.login(account, code);
          if (result.ok) {
            toast(
              t('Signed in ({account}).', 'Sesión iniciada ({account}).', { account }),
              'ok',
            );
            return;
          }
          const detail = conciseError(result.output);
          toast(
            detail
              ? t(
                  'Could not sign in as {account}: {detail}',
                  'No se pudo iniciar sesión como {account}: {detail}',
                  { account, detail },
                )
              : t(
                  'Could not sign in as {account}.',
                  'No se pudo iniciar sesión como {account}.',
                  { account },
                ),
            'danger',
          );
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          toast(
            t(
              'Could not sign in as {account}: {detail}',
              'No se pudo iniciar sesión como {account}: {detail}',
              { account, detail },
            ),
            'danger',
          );
        } finally {
          inFlightRef.current = false;
          onClosedRef.current?.();
        }
      })();
    },
    [t, toast],
  );

  return { openSamlLogin };
}

/** SAML accounts from ~/.saml2aws, fetched once and cached for the session. */
const SAML_ACCOUNTS_UPDATED_EVENT = 'xj-saml-accounts-updated';
let cache: SamlStatus | null = null;

export function refreshSamlAccounts(): void {
  cache = null;
  try {
    window.dispatchEvent(new Event(SAML_ACCOUNTS_UPDATED_EVENT));
  } catch {
    // ignore event failures
  }
}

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

  useEffect(() => {
    const onUpdated = () => {
      cache = null;
      void load();
    };
    window.addEventListener(SAML_ACCOUNTS_UPDATED_EVENT, onUpdated);
    return () =>
      window.removeEventListener(SAML_ACCOUNTS_UPDATED_EVENT, onUpdated);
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
