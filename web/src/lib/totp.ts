export type TotpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';

export type TotpKey = {
  issuer: string;
  account: string;
  secret: string;
  algorithm: TotpAlgorithm;
  digits: number;
  period: number;
};

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32ToBytes(secret: string): Uint8Array {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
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

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function normalizeAlgorithm(value: string | null): TotpAlgorithm {
  const algorithm = (value ?? '').toUpperCase();
  return algorithm === 'SHA256' || algorithm === 'SHA512' ? algorithm : 'SHA1';
}

export async function generateTotp(
  key: Pick<TotpKey, 'secret' | 'algorithm' | 'digits' | 'period'>,
  timestamp = Date.now(),
): Promise<string> {
  const keyBytes = base32ToBytes(key.secret);
  if (keyBytes.length === 0) throw new Error('Empty secret');
  const hash =
    key.algorithm === 'SHA256'
      ? 'SHA-256'
      : key.algorithm === 'SHA512'
        ? 'SHA-512'
        : 'SHA-1';
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'HMAC', hash },
    false,
    ['sign'],
  );
  const counter = Math.floor(timestamp / 1000 / key.period);
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000));
  view.setUint32(4, counter >>> 0);
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, buffer);
  const bytes = new Uint8Array(signature);
  const offset = bytes[bytes.length - 1] & 0x0f;
  const binary =
    ((bytes[offset] & 0x7f) << 24) |
    ((bytes[offset + 1] & 0xff) << 16) |
    ((bytes[offset + 2] & 0xff) << 8) |
    (bytes[offset + 3] & 0xff);
  const digits = key.digits === 8 ? 8 : 6;
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export function parseOtpAuthUri(value: string): TotpKey | null {
  const raw = value.trim();
  if (!raw.startsWith('otpauth://')) return null;
  try {
    const url = new URL(raw);
    if (url.hostname.toLowerCase() !== 'totp') return null;
    const secret = (url.searchParams.get('secret') ?? '')
      .replace(/[\s-]/g, '')
      .toUpperCase();
    if (!/^[A-Z2-7]{8,}$/.test(secret)) return null;
    const label = decodeURIComponent(
      url.pathname.replace(/^\/totp\//i, '').replace(/^\//, ''),
    );
    const separator = label.indexOf(':');
    const labelIssuer = separator >= 0 ? label.slice(0, separator) : '';
    const labelAccount = separator >= 0 ? label.slice(separator + 1) : label;
    const issuer = (url.searchParams.get('issuer') || labelIssuer).trim();
    const account = (labelAccount || label).trim();
    const digits = Number(url.searchParams.get('digits'));
    const period = Number(url.searchParams.get('period'));
    return {
      issuer,
      account,
      secret,
      algorithm: normalizeAlgorithm(url.searchParams.get('algorithm')),
      digits: digits === 8 ? 8 : 6,
      period: Number.isFinite(period) && period >= 5 && period <= 300 ? period : 30,
    };
  } catch {
    return null;
  }
}

type ProtoField = {
  number: number;
  wire: number;
  varint?: number;
  bytes?: Uint8Array;
};

function readVarint(
  bytes: Uint8Array,
  start: number,
): { value: number; offset: number } | null {
  let value = 0;
  let shift = 0;
  let offset = start;
  while (offset < bytes.length && shift <= 49) {
    const byte = bytes[offset];
    value += (byte & 0x7f) * 2 ** shift;
    offset += 1;
    if ((byte & 0x80) === 0) return { value, offset };
    shift += 7;
  }
  return null;
}

function parseProto(bytes: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarint(bytes, offset);
    if (!tag) break;
    offset = tag.offset;
    const number = tag.value >>> 3;
    const wire = tag.value & 7;
    if (wire === 0) {
      const field = readVarint(bytes, offset);
      if (!field) break;
      fields.push({ number, wire, varint: field.value });
      offset = field.offset;
    } else if (wire === 2) {
      const length = readVarint(bytes, offset);
      if (!length) break;
      offset = length.offset;
      const end = offset + length.value;
      if (end > bytes.length) break;
      fields.push({ number, wire, bytes: bytes.slice(offset, end) });
      offset = end;
    } else if (wire === 1) {
      offset += 8;
    } else if (wire === 5) {
      offset += 4;
    } else {
      break;
    }
  }
  return fields;
}

function bytesToText(bytes: Uint8Array | undefined): string {
  return bytes ? new TextDecoder().decode(bytes) : '';
}

function parseMigrationParameters(bytes: Uint8Array): TotpKey | null {
  const fields = parseProto(bytes);
  let secretBytes: Uint8Array | undefined;
  let name = '';
  let issuer = '';
  let algorithm: TotpAlgorithm = 'SHA1';
  let digits = 6;
  let type = 2;
  for (const field of fields) {
    if (field.number === 1 && field.wire === 2) secretBytes = field.bytes;
    else if (field.number === 2 && field.wire === 2) name = bytesToText(field.bytes);
    else if (field.number === 3 && field.wire === 2) issuer = bytesToText(field.bytes);
    else if (field.number === 4 && field.wire === 0) {
      algorithm = field.varint === 2 ? 'SHA256' : field.varint === 3 ? 'SHA512' : 'SHA1';
    } else if (field.number === 5 && field.wire === 0) {
      digits = field.varint === 2 ? 8 : 6;
    } else if (field.number === 6 && field.wire === 0) {
      type = field.varint ?? 2;
    }
  }
  if (!secretBytes || secretBytes.length === 0) return null;
  if (type === 1) return null;
  const separator = name.indexOf(':');
  const labelIssuer = separator >= 0 ? name.slice(0, separator) : '';
  const labelAccount = separator >= 0 ? name.slice(separator + 1) : name;
  return {
    issuer: (issuer || labelIssuer).trim(),
    account: (labelAccount || name).trim(),
    secret: base32Encode(secretBytes),
    algorithm,
    digits,
    period: 30,
  };
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function parseOtpAuthMigration(value: string): TotpKey[] {
  const raw = value.trim();
  if (!raw.startsWith('otpauth-migration://')) return [];
  try {
    const url = new URL(raw);
    const data = url.searchParams.get('data') ?? '';
    if (!data) return [];
    const fields = parseProto(base64UrlToBytes(data));
    return fields
      .filter((field) => field.number === 1 && field.wire === 2 && field.bytes)
      .flatMap((field) => {
        const key = parseMigrationParameters(field.bytes as Uint8Array);
        return key ? [key] : [];
      });
  } catch {
    return [];
  }
}

export function parseOtpAuthQr(value: string): TotpKey[] {
  if (value.trim().startsWith('otpauth-migration://')) {
    return parseOtpAuthMigration(value);
  }
  const single = parseOtpAuthUri(value);
  return single ? [single] : [];
}

function wildcardMatch(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

export function matchesAuthenticatorFilters(
  key: Pick<TotpKey, 'issuer' | 'account'>,
  filters: string,
): boolean {
  const patterns = filters
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (patterns.length === 0) return true;
  const candidates = [
    `${key.issuer}:${key.account}`,
    `${key.issuer}: ${key.account}`,
    key.issuer,
    key.account,
  ].filter(Boolean);
  return patterns.some((pattern) =>
    candidates.some((candidate) => wildcardMatch(pattern, candidate)),
  );
}

export function totpKeyLabel(key: Pick<TotpKey, 'issuer' | 'account'>): string {
  if (key.issuer && key.account) return `${key.issuer}: ${key.account}`;
  return key.issuer || key.account || 'Authenticator';
}
