import { useEffect, useMemo, useState } from 'react';
import { Card } from '../components';
import { Icon, type IconName } from '../icons';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useUI } from '../ui';

type Tool = 'json' | 'base64' | 'url' | 'uuid' | 'timestamp' | 'jwt' | 'totp';

const TOOLS: { id: Tool; label: [string, string]; icon: IconName }[] = [
  { id: 'json', label: ['JSON', 'JSON'], icon: 'code' },
  { id: 'base64', label: ['Base64', 'Base64'], icon: 'key' },
  { id: 'url', label: ['URL', 'URL'], icon: 'external' },
  { id: 'uuid', label: ['UUID', 'UUID'], icon: 'copy' },
  { id: 'timestamp', label: ['Timestamp', 'Timestamp'], icon: 'clock' },
  { id: 'jwt', label: ['JWT', 'JWT'], icon: 'keyboard' },
  {
    id: 'totp',
    label: ['Google Authenticator', 'Google Authenticator'],
    icon: 'key',
  },
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  return base64ToBytes(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
}

function decodeJwtPart(value: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

function formatTimestamp(value: string): {
  unix: string;
  iso: string;
  local: string;
  error?: string;
} | null {
  const raw = value.trim();
  if (!raw) return null;
  let millis: number;
  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return null;
    millis = raw.length <= 10 ? numeric * 1000 : numeric;
  } else {
    millis = Date.parse(raw);
  }
  if (!Number.isFinite(millis)) return null;
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return null;
  return {
    unix: String(Math.floor(millis / 1000)),
    iso: date.toISOString(),
    local: date.toLocaleString(),
  };
}

function useCopy() {
  const ui = useUI();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (value: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      ui.toast(label ?? 'Copied', 'ok');
      window.setTimeout(
        () => setCopied((current) => (current === value ? null : current)),
        1500,
      );
    } catch {
      ui.toast('Could not copy', 'danger');
    }
  };
  return { copied, copy };
}

function CopyButton({
  value,
  copied,
  onCopy,
}: {
  value: string;
  copied: boolean;
  onCopy: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      className="btn btn-sm"
      type="button"
      disabled={!value}
      onClick={() => onCopy(value)}
    >
      <Icon name={copied ? 'check' : 'copy'} width={12} height={12} />
      {copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}
    </button>
  );
}

function JsonTool() {
  const { t } = useI18n();
  const [input, setInput] = useState('{\n  "hello": "world"\n}');
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();

  const run = (pretty: boolean) => {
    try {
      const parsed = JSON.parse(input);
      setOutput(pretty ? JSON.stringify(parsed, null, 2) : JSON.stringify(parsed));
      setError(null);
    } catch (err) {
      setOutput('');
      setError(
        err instanceof Error
          ? err.message
          : t('Invalid JSON', 'JSON inválido'),
      );
    }
  };

  return (
    <Card
      title={t('JSON formatter', 'Formateador JSON')}
      hint={t('Format or minify JSON locally', 'Formateá o minificá JSON localmente')}
      className="devutils-card"
    >
      <div className="devutils-actions">
        <button className="btn btn-primary btn-sm" type="button" onClick={() => run(true)}>
          {t('Format', 'Formatear')}
        </button>
        <button className="btn btn-sm" type="button" onClick={() => run(false)}>
          {t('Minify', 'Minificar')}
        </button>
        <CopyButton value={output} copied={copied === output} onCopy={copy} />
      </div>
      <div className="devutils-io">
        <label className="field">
          <span>{t('Input', 'Entrada')}</span>
          <textarea
            className="devutils-textarea"
            value={input}
            spellCheck={false}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('Output', 'Salida')}</span>
          <textarea
            className="devutils-textarea"
            value={output}
            readOnly
            spellCheck={false}
          />
        </label>
      </div>
      {error && <div className="alert alert-tight">{error}</div>}
    </Card>
  );
}

function Base64Tool() {
  const { t } = useI18n();
  const [input, setInput] = useState('hello world');
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();

  const encode = () => {
    try {
      setOutput(bytesToBase64(new TextEncoder().encode(input)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not encode', 'No se pudo codificar'));
    }
  };
  const decode = () => {
    try {
      setOutput(new TextDecoder().decode(base64ToBytes(input)));
      setError(null);
    } catch {
      setOutput('');
      setError(t('Invalid Base64', 'Base64 inválido'));
    }
  };

  return (
    <Card
      title={t('Base64', 'Base64')}
      hint={t('Encode or decode UTF-8 text', 'Codificá o decodificá texto UTF-8')}
      className="devutils-card"
    >
      <div className="devutils-actions">
        <button className="btn btn-primary btn-sm" type="button" onClick={encode}>
          {t('Encode', 'Codificar')}
        </button>
        <button className="btn btn-sm" type="button" onClick={decode}>
          {t('Decode', 'Decodificar')}
        </button>
        <CopyButton value={output} copied={copied === output} onCopy={copy} />
      </div>
      <div className="devutils-io">
        <label className="field">
          <span>{t('Input', 'Entrada')}</span>
          <textarea
            className="devutils-textarea"
            value={input}
            spellCheck={false}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('Output', 'Salida')}</span>
          <textarea
            className="devutils-textarea"
            value={output}
            readOnly
            spellCheck={false}
          />
        </label>
      </div>
      {error && <div className="alert alert-tight">{error}</div>}
    </Card>
  );
}

function UrlTool() {
  const { t } = useI18n();
  const [input, setInput] = useState('hello world & more');
  const [output, setOutput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();

  const encode = () => {
    setOutput(encodeURIComponent(input));
    setError(null);
  };
  const decode = () => {
    try {
      setOutput(decodeURIComponent(input));
      setError(null);
    } catch {
      setOutput('');
      setError(t('Invalid URL encoding', 'Codificación URL inválida'));
    }
  };

  return (
    <Card
      title={t('URL encoder', 'Codificador URL')}
      hint={t('Encode or decode URL components', 'Codificá o decodificá componentes de URL')}
      className="devutils-card"
    >
      <div className="devutils-actions">
        <button className="btn btn-primary btn-sm" type="button" onClick={encode}>
          {t('Encode', 'Codificar')}
        </button>
        <button className="btn btn-sm" type="button" onClick={decode}>
          {t('Decode', 'Decodificar')}
        </button>
        <CopyButton value={output} copied={copied === output} onCopy={copy} />
      </div>
      <div className="devutils-io">
        <label className="field">
          <span>{t('Input', 'Entrada')}</span>
          <textarea
            className="devutils-textarea"
            value={input}
            spellCheck={false}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('Output', 'Salida')}</span>
          <textarea
            className="devutils-textarea"
            value={output}
            readOnly
            spellCheck={false}
          />
        </label>
      </div>
      {error && <div className="alert alert-tight">{error}</div>}
    </Card>
  );
}

function UuidTool() {
  const { t } = useI18n();
  const [uuid, setUuid] = useState(() => crypto.randomUUID());
  const { copied, copy } = useCopy();
  return (
    <Card
      title={t('UUID v4', 'UUID v4')}
      hint={t('Generate a random identifier', 'Generá un identificador aleatorio')}
      className="devutils-card"
    >
      <div className="devutils-uuid">
        <code className="mono">{uuid}</code>
        <div className="devutils-actions">
          <button
            className="btn btn-primary btn-sm"
            type="button"
            onClick={() => setUuid(crypto.randomUUID())}
          >
            <Icon name="refresh" width={12} height={12} />
            {t('Generate', 'Generar')}
          </button>
          <CopyButton value={uuid} copied={copied === uuid} onCopy={copy} />
        </div>
      </div>
    </Card>
  );
}

function TimestampTool() {
  const { t } = useI18n();
  const [input, setInput] = useState(() => String(Date.now()));
  const result = useMemo(() => formatTimestamp(input), [input]);
  const { copied, copy } = useCopy();
  return (
    <Card
      title={t('Timestamp', 'Timestamp')}
      hint={t('Convert Unix and ISO timestamps', 'Convertí timestamps Unix e ISO')}
      className="devutils-card"
    >
      <div className="devutils-actions">
        <label className="field devutils-inline-field">
          <span>{t('Input', 'Entrada')}</span>
          <input
            value={input}
            spellCheck={false}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <button
          className="btn btn-sm"
          type="button"
          onClick={() => setInput(String(Date.now()))}
        >
          {t('Now', 'Ahora')}
        </button>
      </div>
      {result ? (
        <div className="devutils-kv">
          <div>
            <span>{t('Unix seconds', 'Segundos Unix')}</span>
            <code className="mono">{result.unix}</code>
            <CopyButton value={result.unix} copied={copied === result.unix} onCopy={copy} />
          </div>
          <div>
            <span>ISO 8601</span>
            <code className="mono">{result.iso}</code>
            <CopyButton value={result.iso} copied={copied === result.iso} onCopy={copy} />
          </div>
          <div>
            <span>{t('Local', 'Local')}</span>
            <code className="mono">{result.local}</code>
          </div>
        </div>
      ) : (
        <div className="alert alert-tight">
          {t('Enter a valid Unix or ISO timestamp', 'Ingresá un timestamp Unix o ISO válido')}
        </div>
      )}
    </Card>
  );
}

function JwtTool() {
  const { t } = useI18n();
  const [token, setToken] = useState('');
  const decoded = useMemo(() => {
    const parts = token.trim().split('.');
    if (parts.length < 2) return null;
    try {
      return {
        header: JSON.stringify(decodeJwtPart(parts[0] ?? ''), null, 2),
        payload: JSON.stringify(decodeJwtPart(parts[1] ?? ''), null, 2),
      };
    } catch {
      return null;
    }
  }, [token]);

  return (
    <Card
      title={t('JWT decoder', 'Decodificador JWT')}
      hint={t(
        'Decode header and payload locally. Signature is not verified.',
        'Decodificá header y payload localmente. La firma no se verifica.',
      )}
      className="devutils-card"
    >
      <label className="field">
        <span>{t('Token', 'Token')}</span>
        <textarea
          className="devutils-textarea devutils-jwt-input"
          value={token}
          spellCheck={false}
          placeholder="eyJhbGciOi…"
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      {decoded ? (
        <div className="devutils-io">
          <label className="field">
            <span>Header</span>
            <textarea className="devutils-textarea" value={decoded.header} readOnly />
          </label>
          <label className="field">
            <span>Payload</span>
            <textarea className="devutils-textarea" value={decoded.payload} readOnly />
          </label>
        </div>
      ) : (
        token.trim() && (
          <div className="alert alert-tight">
            {t('Could not decode the JWT', 'No se pudo decodificar el JWT')}
          </div>
        )
      )}
    </Card>
  );
}


const TOTP_STORAGE_KEY = profileStorageKey('xj-devutils-totp-v1');

type TotpAccount = {
  id: string;
  email: string;
  issuer: string;
  secret: string;
};

function readTotpAccounts(): TotpAccount[] {
  try {
    const raw = localStorage.getItem(TOTP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const record = item as Record<string, unknown>;
      if (
        typeof record.id !== 'string' ||
        typeof record.email !== 'string' ||
        typeof record.issuer !== 'string' ||
        typeof record.secret !== 'string'
      ) {
        return [];
      }
      return [
        {
          id: record.id,
          email: record.email,
          issuer: record.issuer,
          secret: record.secret,
        },
      ];
    });
  } catch {
    return [];
  }
}

function writeTotpAccounts(accounts: TotpAccount[]): void {
  try {
    localStorage.setItem(TOTP_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage failures
  }
}

function base32ToBytes(secret: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

async function generateTotp(
  secret: string,
  period = 30,
  digits = 6,
): Promise<string> {
  const keyBytes = base32ToBytes(secret);
  if (keyBytes.length === 0) throw new Error('Empty secret');
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const counter = Math.floor(Date.now() / 1000 / period);
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000));
  view.setUint32(4, counter >>> 0);
  const signature = await crypto.subtle.sign('HMAC', key, buffer);
  const bytes = new Uint8Array(signature);
  const offset = bytes[bytes.length - 1] & 0x0f;
  const binary =
    ((bytes[offset] & 0x7f) << 24) |
    ((bytes[offset + 1] & 0xff) << 16) |
    ((bytes[offset + 2] & 0xff) << 8) |
    (bytes[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

function parseTotpUri(value: string): {
  email: string;
  issuer: string;
  secret: string;
} | null {
  const raw = value.trim();
  if (!raw.startsWith('otpauth://')) return null;
  try {
    const url = new URL(raw);
    const secret = url.searchParams.get('secret') ?? '';
    if (!secret) return null;
    const label = decodeURIComponent(
      url.pathname.replace(/^\/totp\//i, '').replace(/^\//, ''),
    );
    const separator = label.indexOf(':');
    const labelIssuer = separator >= 0 ? label.slice(0, separator) : '';
    const labelEmail = separator >= 0 ? label.slice(separator + 1) : label;
    return {
      email: labelEmail.trim(),
      issuer: (url.searchParams.get('issuer') || labelIssuer).trim(),
      secret,
    };
  } catch {
    return null;
  }
}

function TotpAccountCard({
  account,
  onRemove,
}: {
  account: TotpAccount;
  onRemove: (id: string) => void;
}) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [remaining, setRemaining] = useState(30);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      const seconds = Math.floor(Date.now() / 1000);
      if (alive) setRemaining(30 - (seconds % 30));
      try {
        const next = await generateTotp(account.secret);
        if (alive) {
          setCode(next);
          setError(null);
        }
      } catch (err) {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : t('Could not generate the code', 'No se pudo generar el código'),
          );
        }
      }
      if (alive) timer = window.setTimeout(tick, 1000);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [account.secret, t]);

  const formatted = code ? `${code.slice(0, 3)} ${code.slice(3)}` : '——— ———';

  return (
    <section className="devutils-totp-card">
      <div className="devutils-totp-head">
        <div className="devutils-totp-title">
          <strong>{account.issuer || t('Authenticator', 'Autenticador')}</strong>
          <span>{account.email}</span>
        </div>
        <button
          className="icon-link"
          type="button"
          onClick={() => onRemove(account.id)}
          title={t('Remove account', 'Eliminar cuenta')}
          aria-label={t('Remove account', 'Eliminar cuenta')}
        >
          <Icon name="trash" width={13} height={13} />
        </button>
      </div>
      <div className="devutils-totp-code mono" aria-live="polite">
        {formatted}
      </div>
      {error ? (
        <p className="devutils-totp-error">{error}</p>
      ) : (
        <div className="devutils-totp-foot">
          <div className="devutils-totp-progress">
            <div style={{ width: `${(remaining / 30) * 100}%` }} />
          </div>
          <span className="mono">{remaining}s</span>
          <CopyButton value={code} copied={copied === code} onCopy={copy} />
        </div>
      )}
    </section>
  );
}

function TotpTool() {
  const { t } = useI18n();
  const [accounts, setAccounts] = useState<TotpAccount[]>(readTotpAccounts);
  const [issuer, setIssuer] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [defaultEmail, setDefaultEmail] = useState('');

  useEffect(() => {
    let alive = true;
    api.settings.app
      .get()
      .then((settings) => {
        if (!alive) return;
        setDefaultEmail(settings.authenticatorEmail);
      })
      .catch(() => {
        // The email can still be entered manually.
      });
    return () => {
      alive = false;
    };
  }, []);

  const persist = (next: TotpAccount[]) => {
    setAccounts(next);
    writeTotpAccounts(next);
  };

  const addAccount = () => {
    const uri = parseTotpUri(secret);
    const cleanSecret = (uri?.secret ?? secret)
      .trim()
      .replace(/[\s-]/g, '')
      .toUpperCase();
    if (!/^[A-Z2-7]{8,}$/.test(cleanSecret)) {
      setError(
        t(
          'Enter a valid Base32 secret or an otpauth:// URI.',
          'Ingresá un secret Base32 válido o una URI otpauth://.',
        ),
      );
      return;
    }
    const accountEmail = defaultEmail.trim();
    if (!accountEmail) {
      setError(
        t(
          'Set the authenticator email in Settings first.',
          'Configurá el email del autenticador en Settings primero.',
        ),
      );
      return;
    }
    const next: TotpAccount[] = [
      ...accounts,
      {
        id: crypto.randomUUID(),
        email: accountEmail,
        issuer: (uri?.issuer || issuer.trim()).trim(),
        secret: cleanSecret,
      },
    ];
    persist(next);
    setSecret('');
    setIssuer('');
    setError(null);
  };

  const removeAccount = (id: string) => {
    persist(accounts.filter((account) => account.id !== id));
  };

  return (
    <>
      <Card
        title={t('Google Authenticator', 'Google Authenticator')}
        hint={t(
          'TOTP codes are generated locally in this browser',
          'Los códigos TOTP se generan localmente en este navegador',
        )}
        className="devutils-card"
      >
        <p className="devutils-totp-note">
          {defaultEmail ? (
            <>
              {t('Default account:', 'Cuenta por defecto:')}{' '}
              <strong>{defaultEmail}</strong>{' '}
              <a href="/settings#settings-application">
                {t('Change in Settings', 'Cambiar en Settings')}
              </a>
            </>
          ) : (
            <>
              {t('Set the authenticator email in', 'Configurá el email del autenticador en')}{' '}
              <a href="/settings#settings-application">Settings → Application</a>.
            </>
          )}
        </p>
        <label className="field">
          <span>{t('Service', 'Servicio')}</span>
          <input
            value={issuer}
            placeholder={t('GitHub, AWS, Google…', 'GitHub, AWS, Google…')}
            onChange={(event) => setIssuer(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('Secret', 'Secret')}</span>
          <input
            value={secret}
            spellCheck={false}
            placeholder={t(
              'Base32 secret or otpauth:// URI',
              'Secret Base32 o URI otpauth://',
            )}
            onChange={(event) => setSecret(event.target.value)}
          />
          <span className="settings-field-hint">
            {t(
              'Secrets are stored only in this browser. The signature is generated locally.',
              'Los secrets se guardan solo en este navegador. La firma se genera localmente.',
            )}
          </span>
        </label>
        {error && <div className="alert alert-tight">{error}</div>}
        <div className="devutils-actions">
          <button className="btn btn-primary btn-sm" type="button" onClick={addAccount}>
            <Icon name="plus" width={12} height={12} />
            {t('Add account', 'Agregar cuenta')}
          </button>
        </div>
      </Card>

      {accounts.length > 0 ? (
        <div className="devutils-totp-grid">
          {accounts.map((account) => (
            <TotpAccountCard
              key={account.id}
              account={account}
              onRemove={removeAccount}
            />
          ))}
        </div>
      ) : (
        <p className="connection-empty">
          {t(
            'Add an account to start generating codes.',
            'Agregá una cuenta para empezar a generar códigos.',
          )}
        </p>
      )}
    </>
  );
}

export default function DevUtils() {
  const { t } = useI18n();
  const [tool, setTool] = useState<Tool>('json');

  return (
    <div className="devutils-page">
      <header className="page-header">
        <div className="page-heading">
          <span className="page-icon">
            <Icon name="code" width={18} height={18} />
          </span>
          <div>
            <h1>DevUtils</h1>
            <p className="muted devutils-subtitle">
              {t(
                'Small, local utilities for everyday development.',
                'Utilidades chicas y locales para el día a día.',
              )}
            </p>
          </div>
        </div>
      </header>

      <div className="tabs">
        {TOOLS.map((item) => (
          <button
            key={item.id}
            className={`tab${tool === item.id ? ' is-active' : ''}`}
            type="button"
            onClick={() => setTool(item.id)}
          >
            <Icon name={item.icon} width={12} height={12} />
            {t(item.label[0], item.label[1])}
          </button>
        ))}
      </div>

      {tool === 'json' && <JsonTool />}
      {tool === 'base64' && <Base64Tool />}
      {tool === 'url' && <UrlTool />}
      {tool === 'uuid' && <UuidTool />}
      {tool === 'timestamp' && <TimestampTool />}
      {tool === 'jwt' && <JwtTool />}
      {tool === 'totp' && <TotpTool />}
    </div>
  );
}
