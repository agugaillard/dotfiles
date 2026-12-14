import { useEffect, useState } from 'react';
import {
  api,
  type IntegrationAccount,
  type IntegrationKind,
} from './lib/api';
import { profileStorageKey } from './lib/profile';
import { useI18n } from './lib/i18n';

export const INTEGRATION_ACCOUNT_EVENT = 'xj-integration-account-changed';

function readAccountId(storageKey: string): number | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function useIntegrationAccounts(kind: IntegrationKind, storageKey: string) {
  const key = profileStorageKey(storageKey);
  const [accounts, setAccounts] = useState<IntegrationAccount[]>([]);
  const [accountId, setAccountIdState] = useState<number | null>(() =>
    readAccountId(key),
  );

  useEffect(() => {
    let alive = true;
    api.settings.accounts
      .list(kind)
      .then((list) => {
        if (!alive) return;
        setAccounts(list);
        setAccountIdState((current) =>
          current && list.some((account) => account.id === current)
            ? current
            : list[0]?.id ?? null,
        );
      })
      .catch(() => {
        if (alive) setAccounts([]);
      });
    return () => {
      alive = false;
    };
  }, [kind]);

  useEffect(() => {
    const onChanged = () => setAccountIdState(readAccountId(key));
    window.addEventListener(INTEGRATION_ACCOUNT_EVENT, onChanged);
    window.addEventListener('storage', onChanged);
    return () => {
      window.removeEventListener(INTEGRATION_ACCOUNT_EVENT, onChanged);
      window.removeEventListener('storage', onChanged);
    };
  }, [key]);

  const setAccountId = (id: number | null) => {
    setAccountIdState(id);
    try {
      if (id) localStorage.setItem(key, String(id));
      else localStorage.removeItem(key);
    } catch {
      // no localStorage
    }
    try {
      window.dispatchEvent(new Event(INTEGRATION_ACCOUNT_EVENT));
    } catch {
      // ignore event failures
    }
  };

  return { accounts, accountId, setAccountId };
}

export function AccountSelect({
  accounts,
  value,
  onChange,
  label,
}: {
  accounts: IntegrationAccount[];
  value: number | null;
  onChange: (id: number | null) => void;
  label?: string;
}) {
  const { t } = useI18n();
  const labelText = label ?? t('Account', 'Cuenta');
  return (
    <select
      className="http-env-select"
      aria-label={labelText}
      title={labelText}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
    >
      {accounts.length === 0 && (
        <option value="">{t('No accounts configured', 'No hay cuentas configuradas')}</option>
      )}
      {accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {account.name}
        </option>
      ))}
    </select>
  );
}
