import { useEffect, useState } from 'react';
import {
  api,
  type IntegrationAccount,
  type IntegrationKind,
} from './lib/api';
import { profileStorageKey } from './lib/profile';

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

  const setAccountId = (id: number | null) => {
    setAccountIdState(id);
    try {
      if (id) localStorage.setItem(key, String(id));
      else localStorage.removeItem(key);
    } catch {
      // no localStorage
    }
  };

  return { accounts, accountId, setAccountId };
}

export function AccountSelect({
  accounts,
  value,
  onChange,
  label = 'Account',
}: {
  accounts: IntegrationAccount[];
  value: number | null;
  onChange: (id: number | null) => void;
  label?: string;
}) {
  return (
    <select
      className="http-env-select"
      aria-label={label}
      title={label}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
    >
      {accounts.length === 0 && <option value="">No accounts configured</option>}
      {accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {account.name}
        </option>
      ))}
    </select>
  );
}
