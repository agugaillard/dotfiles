import { useEffect, useMemo, useRef, useState } from 'react';
import { Card } from '../components';
import { Icon, type IconName } from '../icons';
import jsQR from 'jsqr';
import { api, type AuthenticatorKey } from '../lib/api';
import { useI18n } from '../lib/i18n';
import {
  generateTotp,
  matchesAuthenticatorFilters,
  parseOtpAuthQr,
  totpKeyLabel,
  type TotpKey,
} from '../lib/totp';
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


function QrImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (keys: AuthenticatorKey[]) => void;
}) {
  const { t } = useI18n();
  const ui = useUI();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const scanRef = useRef<() => void>(() => {});
  const handledRef = useRef(false);
  const importRef = useRef<(keys: TotpKey[]) => void>(() => {});
  const [status, setStatus] = useState<'starting' | 'scanning' | 'importing' | 'error'>(
    'starting',
  );
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  const stopCamera = () => {
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    if (scanTimerRef.current) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  };

  importRef.current = async (keys: TotpKey[]) => {
    if (keys.length === 0) {
      setError(t('No TOTP keys found in this QR.', 'No se encontraron keys TOTP en este QR.'));
      return;
    }
    setStatus('importing');
    setError(null);
    try {
      const result = await api.authenticator.keys.import(
        keys.map((key) => ({ ...key })),
      );
      onImported(result.keys);
      ui.toast(
        keys.length === 1
          ? t('1 authenticator key imported', '1 key del autenticador importada')
          : t('{count} authenticator keys imported', '{count} keys del autenticador importadas', {
              count: keys.length,
            }),
        'ok',
      );
      stopCamera();
      onClose();
    } catch (err) {
      setStatus('scanning');
      handledRef.current = false;
      setError(
        err instanceof Error
          ? err.message
          : t('Could not import the keys.', 'No se pudieron importar las keys.'),
      );
      scanTimerRef.current = window.setTimeout(() => scanRef.current(), 300);
    }
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    handledRef.current = false;
    setStatus('starting');
    setError(null);
    setManual('');

    const scan = () => {
      if (!alive || handledRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        const width = video.videoWidth;
        const height = video.videoHeight;
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context) {
          context.drawImage(video, 0, 0, width, height);
          const image = context.getImageData(0, 0, width, height);
          const result = jsQR(image.data, width, height);
          if (result?.data) {
            const keys = parseOtpAuthQr(result.data);
            if (keys.length > 0) {
              handledRef.current = true;
              importRef.current(keys);
              return;
            }
          }
        }
      }
      scanTimerRef.current = window.setTimeout(scan, 250);
    };
    scanRef.current = scan;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError(
          t(
            'This browser cannot access the camera. Paste the QR content below instead.',
            'Este navegador no puede acceder a la cámara. Pegá el contenido del QR abajo.',
          ),
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!alive) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        if (!alive) return;
        setStatus('scanning');
        scan();
      } catch (err) {
        setStatus('error');
        setError(
          err instanceof Error
            ? err.message
            : t(
                'Could not access the camera. Paste the QR content below instead.',
                'No se pudo acceder a la cámara. Pegá el contenido del QR abajo.',
              ),
        );
      }
    };

    void start();
    return () => {
      alive = false;
      stopCamera();
    };
  }, [open]);

  if (!open) return null;

  const importManual = () => {
    const keys = parseOtpAuthQr(manual);
    if (keys.length === 0) {
      setError(
        t(
          'Paste a Google Authenticator QR (otpauth-migration://) or otpauth:// URI.',
          'Pegá un QR de Google Authenticator (otpauth-migration://) o una URI otpauth://.',
        ),
      );
      return;
    }
    handledRef.current = true;
    void importRef.current(keys);
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="move-dialog devutils-qr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('Import Google Authenticator QR', 'Importar QR de Google Authenticator')}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="move-dialog-head">
          <div className="move-dialog-title">
            <strong>{t('Import Google Authenticator', 'Importar Google Authenticator')}</strong>
            <span className="muted">
              {t(
                'Point the camera at the export QR code.',
                'Apuntá la cámara al QR de exportación.',
              )}
            </span>
          </div>
          <button
            className="icon-btn"
            type="button"
            onClick={onClose}
            aria-label={t('Close', 'Cerrar')}
          >
            ✕
          </button>
        </div>
        <div className="move-dialog-body devutils-qr-body">
          <div className="devutils-qr-video-wrap">
            <video ref={videoRef} className="devutils-qr-video" muted playsInline />
            {status !== 'scanning' && status !== 'importing' && (
              <div className="devutils-qr-overlay">
                {status === 'starting'
                  ? t('Starting camera…', 'Iniciando cámara…')
                  : t('Camera unavailable', 'Cámara no disponible')}
              </div>
            )}
            {status === 'importing' && (
              <div className="devutils-qr-overlay">
                {t('Importing keys…', 'Importando keys…')}
              </div>
            )}
          </div>
          <canvas ref={canvasRef} hidden />
          {error && <div className="alert alert-tight">{error}</div>}
          <label className="field">
            <span>{t('Or paste the QR content', 'O pegá el contenido del QR')}</span>
            <textarea
              rows={3}
              value={manual}
              spellCheck={false}
              placeholder="otpauth-migration://offline?data=…"
              onChange={(event) => setManual(event.target.value)}
            />
          </label>
          <div className="devutils-actions">
            <button
              className="btn btn-primary btn-sm"
              type="button"
              disabled={!manual.trim() || status === 'importing'}
              onClick={importManual}
            >
              <Icon name="plus" width={12} height={12} />
              {t('Import pasted QR', 'Importar QR pegado')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TotpCodeCard({ account }: { account: AuthenticatorKey }) {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [remaining, setRemaining] = useState(account.period || 30);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  const period = account.period || 30;

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      const seconds = Math.floor(Date.now() / 1000);
      const left = period - (seconds % period);
      if (alive) setRemaining(left);
      try {
        const next = await generateTotp(account);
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
  }, [account, period, t]);

  const formatted = code
    ? account.digits === 8
      ? `${code.slice(0, 4)} ${code.slice(4)}`
      : `${code.slice(0, 3)} ${code.slice(3)}`
    : '——— ———';

  return (
    <section className="devutils-totp-card">
      <div className="devutils-totp-head">
        <div className="devutils-totp-title">
          <strong>{totpKeyLabel(account)}</strong>
          <span>
            {account.digits} {t('digits', 'dígitos')} · {period}s
          </span>
        </div>
      </div>
      <div className="devutils-totp-code mono" aria-live="polite">
        {formatted}
      </div>
      {error ? (
        <p className="devutils-totp-error">{error}</p>
      ) : (
        <div className="devutils-totp-foot">
          <div className="devutils-totp-progress">
            <div style={{ width: `${(remaining / period) * 100}%` }} />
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
  const [keys, setKeys] = useState<AuthenticatorKey[]>([]);
  const [filters, setFilters] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([api.authenticator.keys.list(), api.settings.app.get()])
      .then(([nextKeys, settings]) => {
        if (!alive) return;
        setKeys(nextKeys);
        setFilters(settings.authenticatorFilters ?? '');
        setError(null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(
          err instanceof Error
            ? err.message
            : t('Could not load authenticator keys', 'No se pudieron cargar las keys del autenticador'),
        );
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [t]);

  const visibleKeys = useMemo(
    () => keys.filter((key) => matchesAuthenticatorFilters(key, filters)),
    [filters, keys],
  );

  return (
    <>
      <Card
        title={t('Google Authenticator', 'Google Authenticator')}
        hint={t(
          '{count} keys match this profile',
          '{count} keys coinciden con este perfil',
          { count: visibleKeys.length },
        )}
        className="devutils-card"
      >
        <div className="devutils-actions">
          <button
            className="btn btn-primary btn-sm"
            type="button"
            onClick={() => setImportOpen(true)}
          >
            <Icon name="eye" width={12} height={12} />
            {t('Import QR', 'Importar QR')}
          </button>
          <a className="btn btn-sm" href="/settings#settings-application">
            {t('Manage filters', 'Administrar filtros')}
          </a>
        </div>
        <p className="devutils-totp-note">
          {t(
            'Keys are imported from a Google Authenticator QR and shown here when they match this profile\'s filters.',
            'Las keys se importan desde un QR de Google Authenticator y se muestran acá cuando coinciden con los filtros de este perfil.',
          )}
        </p>
        {loading ? (
          <p className="connection-empty">
            {t('Loading authenticator keys…', 'Cargando keys del autenticador…')}
          </p>
        ) : error ? (
          <div className="alert alert-tight">{error}</div>
        ) : keys.length === 0 ? (
          <p className="connection-empty">
            {t(
              'No authenticator keys imported yet. Use “Import QR”.',
              'Todavía no hay keys del autenticador importadas. Usá “Importar QR”.',
            )}
          </p>
        ) : visibleKeys.length === 0 ? (
          <p className="connection-empty">
            {t(
              'No keys match this profile. Adjust the wildcard filters in Settings.',
              'Ninguna key coincide con este perfil. Ajustá los filtros wildcard en Settings.',
            )}{' '}
            <a href="/settings#settings-application">
              {t('Open Settings', 'Abrir Settings')}
            </a>
          </p>
        ) : (
          <div className="devutils-totp-grid">
            {visibleKeys.map((key) => (
              <TotpCodeCard key={key.id} account={key} />
            ))}
          </div>
        )}
      </Card>
      <QrImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={setKeys}
      />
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
