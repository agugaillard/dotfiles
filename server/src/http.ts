import { ConfigError, type HttpHeader } from './db.js';

const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 2_000_000;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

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
      throw new ConfigError(`Header inválido: ${key}`);
    }
  }
  return headers;
}

export async function sendHttpRequest(body: Record<string, unknown>): Promise<HttpSendResult> {
  const method = String(body.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new ConfigError('Método HTTP inválido.');

  const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
  if (!rawUrl) throw new ConfigError('La URL es obligatoria.');

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError('La URL no es válida.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConfigError('Solo se permiten URLs http y https.');
  }
  if (url.hostname === '169.254.169.254' || url.hostname === 'metadata.google.internal') {
    throw new ConfigError('Ese host está bloqueado por seguridad.');
  }

  const headers = normalizeHeaders(body.headers);
  const requestBody =
    method === 'GET' || method === 'HEAD'
      ? undefined
      : typeof body.body === 'string' && body.body.length > 0
        ? body.body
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
      throw new ConfigError(`La request superó los ${TIMEOUT_MS / 1000}s.`, 504);
    }
    const cause = (err as { cause?: { code?: string } })?.cause?.code;
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`No pude conectar: ${detail}${cause ? ` (${cause})` : ''}`, 502);
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    throw new ConfigError(
      `No pude leer la respuesta: ${err instanceof Error ? err.message : String(err)}`,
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
      : `<contenido binario: ${buffer.length} bytes>`,
    contentType,
    size: buffer.length,
    truncated,
    durationMs: Math.round(performance.now() - started),
  };
}
