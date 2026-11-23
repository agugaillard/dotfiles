import { ConfigError, getHttpEnvironment, type HttpHeader } from './db.js';

const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const TEMPLATE_RE = /\{\{\s*([^{}\s][^{}]*?)\s*\}\}/g;

function interpolate(text: string, vars: Map<string, string>): { value: string; missing: string[] } {
  const missing: string[] = [];
  const value = text.replace(TEMPLATE_RE, (match, rawName: string) => {
    const name = rawName.trim();
    if (vars.has(name)) return vars.get(name) ?? '';
    if (!missing.includes(name)) missing.push(name);
    return match;
  });
  return { value, missing };
}

export type HttpSendResult = {
  status: number;
  statusText: string;
  url: string;
  finalUrl: string;
  headers: { key: string; value: string }[];
  body: string;
  contentType: string;
  size: number;
  truncated: boolean;
  durationMs: number;
};

function textResponse(buffer: Buffer, contentType: string): boolean {
  if (/json|text\/|xml|javascript|html|css|csv|x-www-form-urlencoded/i.test(contentType)) {
    return true;
  }
  if (buffer.length === 0) return true;
  let suspicious = 0;
  const sample = buffer.subarray(0, Math.min(buffer.length, 2048));
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 9 || (byte > 13 && byte < 32)) suspicious += 1;
  }
  return suspicious / sample.length < 0.02;
}

function normalizeHeaders(raw: unknown): Headers {
  const headers = new Headers();
  if (!Array.isArray(raw)) return headers;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const key = String((item as HttpHeader).key ?? '').trim();
    const value = String((item as HttpHeader).value ?? '');
    if (!key) continue;
    try {
      headers.append(key, value);
    } catch {
      throw new ConfigError(`Invalid header: ${key}`);
    }
  }
  return headers;
}

export async function sendHttpRequest(body: Record<string, unknown>): Promise<HttpSendResult> {
  const method = String(body.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new ConfigError('Invalid HTTP method.');

  const vars = new Map<string, string>();
  if (body.environmentId !== undefined && body.environmentId !== null && body.environmentId !== '') {
    const envId = Number(body.environmentId);
    if (!Number.isInteger(envId) || envId < 1) {
      throw new ConfigError('Invalid environment ID.');
    }
    const env = getHttpEnvironment(envId);
    for (const item of env.variables) {
      if (item.enabled !== false && item.key.trim()) {
        vars.set(item.key.trim(), item.value);
      }
    }
  }

  const rawUrlInput = typeof body.url === 'string' ? body.url.trim() : '';
  if (!rawUrlInput) throw new ConfigError('URL is required.');

  const urlInterp = interpolate(rawUrlInput, vars);
  if (urlInterp.missing.length > 0) {
    throw new ConfigError(
      `Unresolved environment variable(s) in URL: ${urlInterp.missing.map((v) => `{{${v}}}`).join(', ')}.`,
    );
  }
  const rawUrl = urlInterp.value.trim();

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError('URL is not valid.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError('Only http and https URLs are allowed.');
  }
  if (url.hostname === '169.254.169.254' || url.hostname === 'metadata.google.internal') {
    throw new ConfigError('That host is blocked for security reasons.');
  }

  const rawHeaders = Array.isArray(body.headers)
    ? body.headers.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const header = item as HttpHeader;
        return {
          key: interpolate(String(header.key ?? ''), vars).value,
          value: interpolate(String(header.value ?? ''), vars).value,
        };
      })
    : body.headers;

  const headers = normalizeHeaders(rawHeaders);
  const requestBody =
    method === 'GET' || method === 'HEAD'
      ? undefined
      : typeof body.body === 'string' && body.body.length > 0
        ? interpolate(body.body, vars).value
        : undefined;

  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: requestBody,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new ConfigError(`Request exceeded ${TIMEOUT_MS / 1000}s.`, 504);
    }
    const cause = (err as { cause?: { code?: string } })?.cause?.code;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Could not connect: ${detail}${cause ? ` (${cause})` : ''}`, 502);
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    throw new ConfigError(
      `Could not read the response: ${err instanceof Error ? err.message : String(err)}`,
      502,
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const truncated = buffer.length > MAX_RESPONSE_BYTES;
  const slice = buffer.subarray(0, MAX_RESPONSE_BYTES);
  const isText = textResponse(slice, contentType);

  return {
    status: response.status,
    statusText: response.statusText,
    url: url.toString(),
    finalUrl: response.url || url.toString(),
    headers: [...response.headers.entries()].map(([key, value]) => ({ key, value })),
    body: isText
      ? slice.toString('utf8')
      : `<binary content: ${buffer.length} bytes>`,
    contentType,
    size: buffer.length,
    truncated,
    durationMs: Math.round(performance.now() - started),
  };
}
