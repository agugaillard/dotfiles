import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import CodeEditor from '../CodeEditor';
import { EmptyState, Skeleton } from '../components';
import { Icon, type IconName } from '../icons';
import { api, formatBytes, type AuthenticatorKey } from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { useI18n } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { generateTotp, totpKeyLabel } from '../lib/totp';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';

type Tool = 'totp' | 'jwt' | 'json' | 'timestamp';
type ToolGroup = 'security' | 'utilities';

type ToolMeta = {
  id: Tool;
  group: ToolGroup;
  label: [string, string];
  shortDesc: [string, string];
  icon: IconName;
};

const TOOLS: ToolMeta[] = [
  {
    id: 'totp',
    group: 'security',
    label: ['Authenticator', 'Autenticador'],
    shortDesc: ['Live Google Authenticator TOTP codes', 'Códigos TOTP en vivo de Google Authenticator'],
    icon: 'key',
  },
  {
    id: 'jwt',
    group: 'security',
    label: ['JWT', 'JWT'],
    shortDesc: ['Decode header, payload & inspect claims', 'Decodifica header, payload y revisa claims'],
    icon: 'lock',
  },
  {
    id: 'json',
    group: 'utilities',
    label: ['JSON', 'JSON'],
    shortDesc: ['Format, minify, sort keys & validate', 'Formatea, minifica, ordena claves y valida'],
    icon: 'code',
  },
  {
    id: 'timestamp',
    group: 'utilities',
    label: ['Timestamp', 'Timestamp'],
    shortDesc: ['Convert Unix, ISO 8601 & relative time', 'Convierte Unix, ISO 8601 y tiempo relativo'],
    icon: 'clock',
  },
];

const GROUPS: { id: ToolGroup; label: [string, string] }[] = [
  { id: 'security', label: ['Security & Auth', 'Seguridad y auth'] },
  { id: 'utilities', label: ['Format & Time', 'Formato y tiempo'] },
];

const TOOL_KEY = profileStorageKey('xj-devutils-tool');
const PANEL_KEY = profileStorageKey('xj-devutils-panel-collapsed');

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfNDI5MSIsIm5hbWUiOiJBZGEgTG92ZWxhY2UiLCJpc3MiOiJ4ai1kYXNoYm9hcmQiLCJyb2xlIjoiYWRtaW4iLCJpYXQiOjE3OTczMDAwMDAsImV4cCI6MTg5NzMwMDAwMH0.signature-not-verified';

function readStoredTool(): Tool {
  try {
    const raw = localStorage.getItem(TOOL_KEY);
    if (raw && TOOLS.some((item) => item.id === raw)) return raw as Tool;
  } catch {
    // ignore
  }
  return 'totp';
}

function base64ToBytes(value: string): Uint8Array {
  const cleaned = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = cleaned.padEnd(Math.ceil(cleaned.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeJwtPart(value: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64ToBytes(value)));
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortObjectKeys((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

function formatRelativeDiff(
  targetMs: number,
  nowMs: number,
  t: (en: string, es: string, vars?: Record<string, string | number>) => string,
): string {
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 5) return t('just now', 'ahora mismo');

  let amount: number;
  let unitEn: string;
  let unitEs: string;
  if (abs < 60) {
    amount = abs;
    unitEn = amount === 1 ? 'second' : 'seconds';
    unitEs = amount === 1 ? 'segundo' : 'segundos';
  } else if (abs < 3600) {
    amount = Math.floor(abs / 60);
    unitEn = amount === 1 ? 'minute' : 'minutes';
    unitEs = amount === 1 ? 'minuto' : 'minutos';
  } else if (abs < 86_400) {
    amount = Math.floor(abs / 3600);
    unitEn = amount === 1 ? 'hour' : 'hours';
    unitEs = amount === 1 ? 'hora' : 'horas';
  } else if (abs < 86_400 * 365) {
    amount = Math.floor(abs / 86_400);
    unitEn = amount === 1 ? 'day' : 'days';
    unitEs = amount === 1 ? 'día' : 'días';
  } else {
    amount = Math.floor(abs / (86_400 * 365));
    unitEn = amount === 1 ? 'year' : 'years';
    unitEs = amount === 1 ? 'año' : 'años';
  }

  if (diffSec >= 0) {
    return t(`in {amount} ${unitEn}`, `en {amount} ${unitEs}`, { amount });
  }
  return t(`{amount} ${unitEn} ago`, `hace {amount} ${unitEs}`, { amount });
}

function parseTimestampInput(value: string): {
  millis: number;
  unixSeconds: string;
  unixMillis: string;
  iso: string;
  utc: string;
  local: string;
} | null {
  const raw = value.trim();
  if (!raw) return null;
  let millis: number;
  if (/^-?\d+$/.test(raw)) {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return null;
    millis = Math.abs(numeric) < 1e11 ? numeric * 1000 : numeric;
  } else {
    millis = Date.parse(raw);
  }
  if (!Number.isFinite(millis)) return null;
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return null;
  return {
    millis,
    unixSeconds: String(Math.floor(millis / 1000)),
    unixMillis: String(millis),
    iso: date.toISOString(),
    utc: date.toUTCString(),
    local: date.toLocaleString(),
  };
}

function useCopy() {
  const ui = useUI();
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(
    async (value: string, label?: string) => {
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        setCopied(value);
        ui.toast(
          label
            ? t('Copied {label}', 'Se copió {label}', { label })
            : t('Copied to clipboard', 'Copiado al portapapeles'),
          'ok',
        );
        window.setTimeout(
          () => setCopied((current) => (current === value ? null : current)),
          1400,
        );
      } catch {
        ui.toast(
          t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
          'danger',
        );
      }
    },
    [ui, t],
  );
  return { copied, copy };
}

function CopyButton({
  value,
  copied,
  onCopy,
  label,
}: {
  value: string;
  copied: boolean;
  onCopy: (value: string, label?: string) => void;
  label?: string;
}) {
  const { t } = useI18n();
  return (
    <button
      className="btn btn-sm du-tool-btn"
      type="button"
      disabled={!value}
      onClick={() => onCopy(value, label)}
    >
      <Icon name={copied ? 'check' : 'copy'} width={12} height={12} />
      <span>{copied ? t('Copied', 'Copiado') : t('Copy', 'Copiar')}</span>
    </button>
  );
}

/* ========================================================================= */
/* 1. JSON Formatter & Validator                                             */
/* ========================================================================= */

function JsonTool() {
  const { t } = useI18n();
  const [input, setInput] = useState(
    '{\n  "service": "xj-dashboard",\n  "ok": true,\n  "ports": [3001, 5173]\n}',
  );
  const [mode, setMode] = useState<'pretty' | 'minified'>('pretty');
  const [indentSize, setIndentSize] = useState<2 | 4>(2);
  const [sortKeys, setSortKeys] = useState(false);
  const { copied, copy } = useCopy();

  const parsedState = useMemo(() => {
    if (!input.trim()) {
      return { output: '', error: null as string | null, stats: null as { bytes: number; keys: number } | null };
    }
    try {
      const raw = JSON.parse(input);
      const value = sortKeys ? sortObjectKeys(raw) : raw;
      const output =
        mode === 'pretty' ? JSON.stringify(value, null, indentSize) : JSON.stringify(value);
      const keys =
        value && typeof value === 'object'
          ? Array.isArray(value)
            ? value.length
            : Object.keys(value as Record<string, unknown>).length
          : 0;
      return {
        output,
        error: null,
        stats: { bytes: new Blob([output]).size, keys },
      };
    } catch (err) {
      return {
        output: '',
        error: err instanceof Error ? err.message : t('Invalid JSON', 'JSON inválido'),
        stats: null,
      };
    }
  }, [input, mode, indentSize, sortKeys, t]);

  const highlighted = useMemo(() => {
    if (!parsedState.output || parsedState.output.length > 200_000) return null;
    return highlightedCode(parsedState.output, 'json');
  }, [parsedState.output]);

  return (
    <div className="du-tool-shell">
      <div className="du-toolbar-card">
        <div className="du-toolbar-left">
          <div className="du-segmented">
            <button
              type="button"
              className={mode === 'pretty' ? 'is-active' : undefined}
              onClick={() => setMode('pretty')}
            >
              {t('Pretty', 'Formateado')}
            </button>
            <button
              type="button"
              className={mode === 'minified' ? 'is-active' : undefined}
              onClick={() => setMode('minified')}
            >
              {t('Minified', 'Minificado')}
            </button>
          </div>

          {mode === 'pretty' && (
            <select
              className="du-select"
              aria-label={t('Indentation', 'Indentación')}
              value={indentSize}
              onChange={(event) => setIndentSize(Number(event.target.value) as 2 | 4)}
            >
              <option value={2}>{t('2 spaces', '2 espacios')}</option>
              <option value={4}>{t('4 spaces', '4 espacios')}</option>
            </select>
          )}

          <label className="du-check-pill">
            <input
              type="checkbox"
              checked={sortKeys}
              onChange={(event) => setSortKeys(event.target.checked)}
            />
            <span>{t('Sort keys', 'Ordenar claves')}</span>
          </label>
        </div>

        <div className="du-toolbar-right">
          {parsedState.stats && (
            <>
              <span className="du-stat-pill is-ok">
                <span className="du-stat-dot" />
                {t('Valid JSON', 'JSON válido')}
              </span>
              <span className="du-stat-pill mono">{formatBytes(parsedState.stats.bytes)}</span>
            </>
          )}
          <button
            type="button"
            className="btn btn-sm du-tool-btn"
            disabled={!parsedState.output}
            onClick={() => setInput(parsedState.output)}
            title={t('Replace input with output', 'Reemplazar entrada con salida')}
          >
            <Icon name="http" width={12} height={12} />
            <span>{t('Apply', 'Aplicar')}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm du-tool-btn"
            disabled={!input}
            onClick={() => setInput('')}
          >
            <span>{t('Clear', 'Limpiar')}</span>
          </button>
          <CopyButton
            value={parsedState.output}
            copied={copied === parsedState.output}
            onCopy={copy}
            label="JSON"
          />
        </div>
      </div>

      {parsedState.error && (
        <div className="du-error-banner" role="alert">
          <Icon name="alert-triangle" width={15} height={15} className="du-error-icon" />
          <div className="du-error-content">
            <strong>{t('Syntax error', 'Error de sintaxis')}</strong>
            <span className="mono">{parsedState.error}</span>
          </div>
        </div>
      )}

      <div className="du-split-panes">
        <section className="du-pane-card">
          <div className="du-pane-header">
            <span className="du-pane-title">{t('Input', 'Entrada')}</span>
            <span className="du-pane-meta mono">{formatBytes(new Blob([input]).size)}</span>
          </div>
          <div className="du-pane-editor">
            <CodeEditor
              className="du-code-editor"
              language="json"
              height="100%"
              value={input}
              onChange={setInput}
              placeholderText='{"key": "value"}'
            />
          </div>
        </section>

        <section className="du-pane-card">
          <div className="du-pane-header">
            <span className="du-pane-title">{t('Output', 'Salida')}</span>
            {parsedState.stats && (
              <span className="du-pane-meta mono">
                {parsedState.output.split('\n').length}{' '}
                {t('lines', 'líneas')}
              </span>
            )}
          </div>
          <div className="du-pane-output">
            {highlighted ? (
              <pre className="http-wb-body-code is-wrap">
                <code dangerouslySetInnerHTML={{ __html: highlighted }} />
              </pre>
            ) : parsedState.output ? (
              <pre className="http-wb-body-code is-wrap">{parsedState.output}</pre>
            ) : (
              <p className="du-pane-empty">
                {t('Formatted JSON will appear here.', 'El JSON formateado aparecerá aquí.')}
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ========================================================================= */
/* 2. Timestamp Converter                                                    */
/* ========================================================================= */

function TimestampTool() {
  const { t } = useI18n();
  const [input, setInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { copied, copy } = useCopy();

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const parsed = useMemo(() => parseTimestampInput(input), [input]);

  const rows = useMemo(() => {
    if (!parsed) return [];
    return [
      { label: t('Unix (seconds)', 'Unix (segundos)'), value: parsed.unixSeconds },
      { label: t('Unix (milliseconds)', 'Unix (milisegundos)'), value: parsed.unixMillis },
      { label: 'ISO 8601 (UTC)', value: parsed.iso },
      { label: 'RFC 2822 (UTC)', value: parsed.utc },
      { label: t('Local time', 'Hora local'), value: parsed.local },
      {
        label: t('Relative', 'Relativo'),
        value: formatRelativeDiff(parsed.millis, nowMs, t),
      },
    ];
  }, [parsed, nowMs, t]);

  return (
    <div className="du-tool-shell">
      <div className="du-toolbar-card">
        <div className="du-toolbar-left du-grow-left">
          <input
            className="du-ts-input mono"
            value={input}
            spellCheck={false}
            placeholder={t(
              'Unix seconds, ms, or ISO 8601 (e.g. 2026-12-15T13:00:00Z)',
              'Segundos Unix, ms o ISO 8601 (ej. 2026-12-15T13:00:00Z)',
            )}
            onChange={(event) => setInput(event.target.value)}
          />
          <button
            className="btn btn-primary btn-sm du-tool-btn"
            type="button"
            onClick={() => setInput(String(Math.floor(Date.now() / 1000)))}
          >
            <Icon name="clock" width={12} height={12} />
            <span>{t('Now', 'Ahora')}</span>
          </button>
        </div>

        <div className="du-toolbar-right">
          <button
            type="button"
            className="du-stat-pill mono du-live-clock"
            title={t('Click to copy current Unix timestamp', 'Haz clic para copiar el Unix actual')}
            onClick={() => void copy(String(Math.floor(nowMs / 1000)), 'Unix')}
          >
            <span className="du-stat-dot" />
            <span>{Math.floor(nowMs / 1000)}</span>
          </button>
        </div>
      </div>

      {!parsed ? (
        <div className="du-error-banner" role="alert">
          <Icon name="alert-triangle" width={15} height={15} className="du-error-icon" />
          <div className="du-error-content">
            <strong>{t('Invalid timestamp', 'Timestamp inválido')}</strong>
            <span>
              {t(
                'Enter Unix seconds, Unix milliseconds, or any valid ISO / date string.',
                'Ingresa segundos Unix, milisegundos Unix o cualquier fecha ISO válida.',
              )}
            </span>
          </div>
        </div>
      ) : (
        <section className="du-pane-card du-grow-card">
          <div className="du-pane-header">
            <span className="du-pane-title">{t('Converted formats', 'Formatos convertidos')}</span>
            <span className="du-pane-meta mono">
              {Math.abs(Number(input.trim())) < 1e11 && /^-?\d+$/.test(input.trim())
                ? t('Interpreted as seconds', 'Interpretado como segundos')
                : /^-?\d+$/.test(input.trim())
                  ? t('Interpreted as milliseconds', 'Interpretado como milisegundos')
                  : t('Parsed date string', 'Fecha analizada')}
            </span>
          </div>
          <div className="du-grid-wrap">
            <table className="du-grid">
              <thead>
                <tr>
                  <th>{t('Format', 'Formato')}</th>
                  <th>{t('Value', 'Valor')}</th>
                  <th className="du-grid-act" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <td className="du-grid-key">{row.label}</td>
                    <td className="du-grid-val mono">{row.value}</td>
                    <td className="du-grid-act">
                      <button
                        type="button"
                        className="du-row-copy-btn"
                        title={t('Copy value', 'Copiar valor')}
                        onClick={() => void copy(row.value, row.label)}
                      >
                        <Icon
                          name={copied === row.value ? 'check' : 'copy'}
                          width={12}
                          height={12}
                        />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

/* ========================================================================= */
/* 6. JWT Decoder                                                            */
/* ========================================================================= */

function JwtTool() {
  const { t } = useI18n();
  const [token, setToken] = useState('');
  const { copied, copy } = useCopy();

  type JwtDecodeResult =
    | { ok: false; error: string }
    | {
        ok: true;
        headerText: string;
        payloadText: string;
        headerHtml: string | null;
        payloadHtml: string | null;
        alg: string | null;
        sub: string | null;
        iss: string | null;
        exp: number | null;
        iat: number | null;
        nbf: number | null;
        expired: boolean | null;
        nowMs: number;
      };

  const decoded = useMemo<JwtDecodeResult | null>(() => {
    const trimmed = token.trim();
    if (!trimmed) return null;
    const parts = trimmed.split('.');
    if (parts.length < 2) {
      return {
        ok: false,
        error: t(
          'JWT must have at least 2 dot-separated segments.',
          'El JWT debe tener al menos 2 segmentos separados por punto.',
        ),
      };
    }
    try {
      const headerObj = decodeJwtPart(parts[0] ?? '') as Record<string, unknown>;
      const payloadObj = decodeJwtPart(parts[1] ?? '') as Record<string, unknown>;
      const headerText = JSON.stringify(headerObj, null, 2);
      const payloadText = JSON.stringify(payloadObj, null, 2);

      const nowMs = Date.now();
      const exp = typeof payloadObj?.exp === 'number' ? payloadObj.exp * 1000 : null;
      const iat = typeof payloadObj?.iat === 'number' ? payloadObj.iat * 1000 : null;
      const nbf = typeof payloadObj?.nbf === 'number' ? payloadObj.nbf * 1000 : null;

      return {
        ok: true,
        headerText,
        payloadText,
        headerHtml: highlightedCode(headerText, 'json'),
        payloadHtml: highlightedCode(payloadText, 'json'),
        alg: typeof headerObj?.alg === 'string' ? headerObj.alg : null,
        sub: typeof payloadObj?.sub === 'string' ? payloadObj.sub : null,
        iss: typeof payloadObj?.iss === 'string' ? payloadObj.iss : null,
        exp,
        iat,
        nbf,
        expired: exp !== null ? exp < nowMs : null,
        nowMs,
      };
    } catch {
      return {
        ok: false,
        error: t(
          'Could not decode the JWT header or payload.',
          'No se pudo decodificar el header o payload del JWT.',
        ),
      };
    }
  }, [token, t]);

  return (
    <div className="du-tool-shell">
      <div className="du-toolbar-card">
        <div className="du-toolbar-left">
          {decoded?.ok ? (
            <>
              {decoded.alg && <span className="du-stat-pill mono">{decoded.alg}</span>}
              {decoded.exp !== null && (
                <span className={`du-stat-pill ${decoded.expired ? 'is-bad' : 'is-ok'}`}>
                  <span className="du-stat-dot" />
                  <span>
                    {decoded.expired
                      ? t('Expired {rel}', 'Expiró {rel}', {
                          rel: formatRelativeDiff(decoded.exp, decoded.nowMs, t),
                        })
                      : t('Valid · expires {rel}', 'Válido · expira {rel}', {
                          rel: formatRelativeDiff(decoded.exp, decoded.nowMs, t),
                        })}
                  </span>
                </span>
              )}
              {decoded.iss && (
                <span className="du-stat-pill mono">iss: {decoded.iss}</span>
              )}
            </>
          ) : (
            <span className="du-toolbar-note">
              {t(
                'Signature is not verified · Decoded locally in browser',
                'La firma no se verifica · Decodificado localmente en el navegador',
              )}
            </span>
          )}
        </div>

        <div className="du-toolbar-right">
          <button
            type="button"
            className="btn btn-sm du-tool-btn"
            onClick={() => setToken(SAMPLE_JWT)}
          >
            <Icon name="sparkles" width={12} height={12} />
            <span>{t('Sample', 'Ejemplo')}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm du-tool-btn"
            disabled={!token}
            onClick={() => setToken('')}
          >
            <span>{t('Clear', 'Limpiar')}</span>
          </button>
        </div>
      </div>

      <section className="du-pane-card du-jwt-input-card">
        <div className="du-pane-header">
          <span className="du-pane-title">{t('Encoded Token', 'Token codificado')}</span>
          {token.trim() && (
            <span className="du-pane-meta mono">
              {token.trim().split('.').length} {t('parts', 'partes')}
            </span>
          )}
        </div>
        <textarea
          className="du-pane-textarea du-jwt-textarea mono"
          value={token}
          spellCheck={false}
          placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature"
          onChange={(event) => setToken(event.target.value)}
        />
      </section>

      {decoded && !decoded.ok && (
        <div className="du-error-banner" role="alert">
          <Icon name="alert-triangle" width={15} height={15} className="du-error-icon" />
          <div className="du-error-content">
            <strong>{t('Invalid JWT', 'JWT inválido')}</strong>
            <span>{decoded.error}</span>
          </div>
        </div>
      )}

      {decoded?.ok ? (
        <div className="du-split-panes">
          <section className="du-pane-card">
            <div className="du-pane-header">
              <span className="du-pane-title">Header</span>
              <CopyButton
                value={decoded.headerText}
                copied={copied === decoded.headerText}
                onCopy={copy}
                label="Header"
              />
            </div>
            <div className="du-pane-output">
              {decoded.headerHtml ? (
                <pre className="http-wb-body-code is-wrap">
                  <code dangerouslySetInnerHTML={{ __html: decoded.headerHtml }} />
                </pre>
              ) : (
                <pre className="http-wb-body-code is-wrap">{decoded.headerText}</pre>
              )}
            </div>
          </section>

          <section className="du-pane-card">
            <div className="du-pane-header">
              <span className="du-pane-title">Payload</span>
              <CopyButton
                value={decoded.payloadText}
                copied={copied === decoded.payloadText}
                onCopy={copy}
                label="Payload"
              />
            </div>
            <div className="du-pane-output">
              {decoded.payloadHtml ? (
                <pre className="http-wb-body-code is-wrap">
                  <code dangerouslySetInnerHTML={{ __html: decoded.payloadHtml }} />
                </pre>
              ) : (
                <pre className="http-wb-body-code is-wrap">{decoded.payloadText}</pre>
              )}
            </div>
            {(decoded.iat !== null || decoded.nbf !== null || decoded.exp !== null) && (
              <div className="du-jwt-claims-foot mono">
                {decoded.iat !== null && (
                  <span>iat: {new Date(decoded.iat).toLocaleString()}</span>
                )}
                {decoded.nbf !== null && (
                  <span>nbf: {new Date(decoded.nbf).toLocaleString()}</span>
                )}
                {decoded.exp !== null && (
                  <span>exp: {new Date(decoded.exp).toLocaleString()}</span>
                )}
              </div>
            )}
          </section>
        </div>
      ) : (
        !decoded && (
          <section className="du-pane-card du-grow-card du-empty-pane">
            <EmptyState
              icon="lock"
              title={t('Paste a JWT to inspect', 'Pega un JWT para inspeccionar')}
              description={t(
                'Header, payload, and expiration claims will be decoded automatically.',
                'El header, el payload y las fechas de expiración se decodificarán automáticamente.',
              )}
            />
          </section>
        )
      )}
    </div>
  );
}

/* ========================================================================= */
/* 7. Google Authenticator (TOTP)                                            */
/* ========================================================================= */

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

  const isExpiring = remaining <= 5;
  const label = totpKeyLabel(account);

  return (
    <section className={`du-totp-card${isExpiring ? ' is-expiring' : ''}`}>
      <div className="du-totp-head">
        <div className="du-totp-title">
          <strong title={label}>{label}</strong>
          <span className="mono">
            {account.digits} {t('digits', 'dígitos')} · {period}s
          </span>
        </div>
        <span className={`du-totp-timer mono${isExpiring ? ' is-expiring' : ''}`}>
          {remaining}s
        </span>
      </div>

      <button
        type="button"
        className="du-totp-code mono"
        aria-live="polite"
        disabled={!code}
        title={t('Click to copy code', 'Haz clic para copiar el código')}
        onClick={() => void copy(code, label)}
      >
        <span>{formatted}</span>
        <Icon name={copied === code ? 'check' : 'copy'} width={15} height={15} />
      </button>

      {error ? (
        <p className="du-totp-error">{error}</p>
      ) : (
        <div className="du-totp-progress">
          <div style={{ width: `${(remaining / period) * 100}%` }} />
        </div>
      )}
    </section>
  );
}

function TotpTool({
  keys,
  loading,
  error,
}: {
  keys: AuthenticatorKey[];
  loading: boolean;
  error: string | null;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return keys;
    return keys.filter((item) => totpKeyLabel(item).toLowerCase().includes(needle));
  }, [keys, filter]);

  return (
    <div className="du-tool-shell">
      <div className="du-toolbar-card">
        <div className="du-toolbar-left du-grow-left">
          <div className="du-search-inline">
            <Icon name="search" width={13} height={13} />
            <input
              value={filter}
              placeholder={t('Filter accounts…', 'Filtrar cuentas…')}
              onChange={(event) => setFilter(event.target.value)}
            />
            {filter && (
              <button
                type="button"
                className="du-input-clear"
                onClick={() => setFilter('')}
                aria-label={t('Clear filter', 'Limpiar filtro')}
              >
                <Icon name="x" width={11} height={11} />
              </button>
            )}
          </div>
          <span className="du-stat-pill mono">
            {keys.length}{' '}
            {keys.length === 1 ? t('account', 'cuenta') : t('accounts', 'cuentas')}
          </span>
        </div>

        <div className="du-toolbar-right">
          <Link className="btn btn-sm du-tool-btn" to="/settings">
            <Icon name="settings" width={12} height={12} />
            <span>{t('Import QR', 'Importar QR')}</span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="du-error-banner" role="alert">
          <Icon name="alert-triangle" width={15} height={15} className="du-error-icon" />
          <div className="du-error-content">
            <strong>{t('Authenticator error', 'Error del autenticador')}</strong>
            <span>{error}</span>
          </div>
        </div>
      )}

      <section className="du-pane-card du-grow-card">
        {loading ? (
          <div className="du-pane-skeleton">
            <Skeleton lines={4} height={22} />
          </div>
        ) : keys.length === 0 ? (
          <div className="du-empty-pane">
            <EmptyState
              icon="key"
              title={t('No authenticator keys imported', 'No hay keys del autenticador importadas')}
              description={t(
                'Import a Google Authenticator QR code from Settings → Application to view live 2FA codes here.',
                'Importa un código QR de Google Authenticator desde Ajustes → Aplicación para ver tus códigos 2FA en vivo aquí.',
              )}
              action={
                <Link className="btn btn-primary" to="/settings">
                  {t('Open Settings', 'Abrir Ajustes')}
                </Link>
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <p className="du-pane-empty">
            {t('No accounts match "{query}".', 'Ninguna cuenta coincide con "{query}".', {
              query: filter,
            })}
          </p>
        ) : (
          <div className="du-totp-grid">
            {filtered.map((key) => (
              <TotpCodeCard key={key.id} account={key} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ========================================================================= */
/* DevUtils Workbench Root                                                   */
/* ========================================================================= */

export default function DevUtils() {
  const { t } = useI18n();
  const [tool, setTool] = useState<Tool>(readStoredTool);
  const [toolFilter, setToolFilter] = useState('');
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [totpKeys, setTotpKeys] = useState<AuthenticatorKey[]>([]);
  const [loadingTotp, setLoadingTotp] = useState(true);
  const [totpError, setTotpError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(TOOL_KEY, tool);
    } catch {
      // ignore
    }
  }, [tool]);

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, panelCollapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [panelCollapsed]);

  useEffect(() => {
    let alive = true;
    api.authenticator.keys
      .list()
      .then((nextKeys) => {
        if (!alive) return;
        setTotpKeys(nextKeys);
        setTotpError(null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setTotpError(
          err instanceof Error
            ? err.message
            : t(
                'Could not load authenticator keys',
                'No se pudieron cargar las keys del autenticador',
              ),
        );
      })
      .finally(() => {
        if (alive) setLoadingTotp(false);
      });
    return () => {
      alive = false;
    };
  }, [t]);

  const activeTool = useMemo(
    () => TOOLS.find((item) => item.id === tool) ?? TOOLS[0],
    [tool],
  );

  useSetViewContext({
    page: 'DevUtils',
    route: '/devutils',
    summary: activeTool.label[0],
    details: {
      Tool: activeTool.label[0],
    },
  });

  const normalizedFilter = toolFilter.trim().toLowerCase();
  const filteredTools = useMemo(() => {
    if (!normalizedFilter) return TOOLS;
    return TOOLS.filter((item) =>
      `${item.label[0]} ${item.label[1]} ${item.shortDesc[0]} ${item.shortDesc[1]}`
        .toLowerCase()
        .includes(normalizedFilter),
    );
  }, [normalizedFilter]);

  return (
    <div className="du-wb">
      <header className="du-topbar">
        <div className="du-topbar-left">
          <button
            type="button"
            className={`du-icon-btn${!panelCollapsed ? ' is-active' : ''}`}
            onClick={() => setPanelCollapsed((value) => !value)}
            title={
              panelCollapsed
                ? t('Show tools sidebar', 'Mostrar barra de herramientas')
                : t('Hide tools sidebar', 'Ocultar barra de herramientas')
            }
            aria-label={
              panelCollapsed
                ? t('Show tools sidebar', 'Mostrar barra de herramientas')
                : t('Hide tools sidebar', 'Ocultar barra de herramientas')
            }
          >
            <Icon name="sidebar" width={15} height={15} />
          </button>

          <div className="du-active-pill">
            <Icon name={activeTool.icon} width={14} height={14} />
            <strong>{t(activeTool.label[0], activeTool.label[1])}</strong>
          </div>

          <span className="du-topbar-meta">
            {t(activeTool.shortDesc[0], activeTool.shortDesc[1])}
          </span>
        </div>

        <div className="du-topbar-right">
          <span
            className="du-local-pill"
            title={t(
              'All formatting, encoding, and decoding runs locally in your browser.',
              'Todo el formateo, codificación y decodificación se ejecuta localmente en tu navegador.',
            )}
          >
            <Icon name="lock" width={11} height={11} />
            <span>{t('Local · Offline', 'Local · Offline')}</span>
          </span>
        </div>
      </header>

      <div className={`du-wb-body${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="du-sidebar">
            <div className="du-sidebar-search">
              <Icon name="search" width={13} height={13} />
              <input
                value={toolFilter}
                placeholder={t('Filter tools…', 'Filtrar herramientas…')}
                onChange={(event) => setToolFilter(event.target.value)}
              />
              {toolFilter && (
                <button
                  type="button"
                  className="du-input-clear"
                  onClick={() => setToolFilter('')}
                  aria-label={t('Clear filter', 'Limpiar filtro')}
                >
                  <Icon name="x" width={11} height={11} />
                </button>
              )}
            </div>

            <div className="du-sidebar-scroll">
              {filteredTools.length === 0 ? (
                <p className="du-sidebar-empty">
                  {t('No matching tools.', 'No hay herramientas coincidentes.')}
                </p>
              ) : (
                GROUPS.map((group) => {
                  const items = filteredTools.filter((item) => item.group === group.id);
                  if (items.length === 0) return null;
                  return (
                    <div key={group.id} className="du-tool-group">
                      <span className="du-tool-group-label">
                        {t(group.label[0], group.label[1])}
                      </span>
                      {items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`du-tool-item${tool === item.id ? ' is-active' : ''}`}
                          onClick={() => setTool(item.id)}
                        >
                          <Icon name={item.icon} width={14} height={14} className="du-tool-icon" />
                          <span className="du-tool-text">
                            <strong>{t(item.label[0], item.label[1])}</strong>
                            <small>{t(item.shortDesc[0], item.shortDesc[1])}</small>
                          </span>
                          {item.id === 'totp' && totpKeys.length > 0 && (
                            <span className="du-tab-badge">{totpKeys.length}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        <div className="du-workspace">
          {tool === 'totp' && (
            <TotpTool keys={totpKeys} loading={loadingTotp} error={totpError} />
          )}
          {tool === 'jwt' && <JwtTool />}
          {tool === 'json' && <JsonTool />}
          {tool === 'timestamp' && <TimestampTool />}
        </div>
      </div>
    </div>
  );
}
