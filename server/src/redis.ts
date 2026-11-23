import { Redis } from 'ioredis';
import { ConfigError, getRedisConnectionForClient, type RedisConnection } from './db.js';

const CONNECT_TIMEOUT_MS = 8_000;
const COMMAND_TIMEOUT_MS = 8_000;
const MAX_STRING_BYTES = 512_000;
const MAX_COLLECTION_ITEMS = 200;

export type RedisServerInfo = {
  connectionId: number;
  label: string;
  target: string;
  db: number;
  version: string | null;
  mode: string | null;
  uptimeSeconds: number | null;
  connectedClients: number | null;
  usedMemory: number | null;
  usedMemoryHuman: string | null;
  dbSize: number;
  keyspace: Record<string, string>;
  latencyMs: number;
};

export type RedisKeySummary = {
  key: string;
  type: string;
  ttl: number;
};

export type RedisScanResult = {
  cursor: string;
  keys: RedisKeySummary[];
  elapsedMs: number;
};

export type RedisKeyDetail = {
  key: string;
  type: string;
  ttl: number;
  memoryBytes: number | null;
  length: number | null;
  truncated: boolean;
  value:
    | string
    | string[]
    | { field: string; value: string }[]
    | { member: string; score: string }[]
    | { id: string; fields: { key: string; value: string }[] }[];
};

function describe(connection: RedisConnection): string {
  return `${connection.host}:${connection.port}/${connection.db}`;
}

function toRedisError(err: unknown): ConfigError {
  if (err instanceof ConfigError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new ConfigError(message.replace(/\s+/g, ' ').trim() || 'Redis error', 502);
}

async function withRedis<T>(
  id: number,
  fn: (client: Redis, connection: RedisConnection) => Promise<T>,
): Promise<T> {
  const connection = getRedisConnectionForClient(id);
  const client = new Redis({
    host: connection.host,
    port: connection.port,
    db: connection.db,
    username: connection.username ?? undefined,
    password: connection.password ?? undefined,
    tls: connection.tls ? {} : undefined,
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: COMMAND_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    enableReadyCheck: true,
    retryStrategy: () => null,
  });

  // Prevent unhandled error event crashes from ioredis.
  client.on('error', () => {});

  try {
    await client.connect();
    return await fn(client, connection);
  } catch (err) {
    throw toRedisError(err);
  } finally {
    try {
      client.disconnect(false);
    } catch {
      // already disconnected
    }
  }
}

function parseInfo(raw: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    map.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
  }
  return map;
}

function intOrNull(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

export async function getRedisInfo(id: number): Promise<RedisServerInfo> {
  return withRedis(id, async (client, connection) => {
    const started = performance.now();
    const [infoRaw, dbSize] = await Promise.all([client.info(), client.dbsize()]);
    const latencyMs = Math.round(performance.now() - started);
    const info = parseInfo(infoRaw);

    const keyspace: Record<string, string> = {};
    for (const [k, v] of info.entries()) {
      if (/^db\d+$/.test(k)) keyspace[k] = v;
    }

    return {
      connectionId: connection.id,
      label: connection.name,
      target: describe(connection),
      db: connection.db,
      version: info.get('redis_version') ?? null,
      mode: info.get('redis_mode') ?? null,
      uptimeSeconds: intOrNull(info.get('uptime_in_seconds')),
      connectedClients: intOrNull(info.get('connected_clients')),
      usedMemory: intOrNull(info.get('used_memory')),
      usedMemoryHuman: info.get('used_memory_human') ?? null,
      dbSize: Number(dbSize ?? 0),
      keyspace,
      latencyMs,
    };
  });
}

export async function scanRedisKeys(
  id: number,
  rawPattern = '*',
  rawCursor = '0',
  rawCount = 100,
): Promise<RedisScanResult> {
  const pattern = rawPattern.trim() || '*';
  const startCursor = /^\d+$/.test(rawCursor.trim()) ? rawCursor.trim() : '0';
  const count = Number.isFinite(rawCount) ? Math.min(Math.max(Math.trunc(rawCount), 10), 200) : 100;

  return withRedis(id, async (client) => {
    const started = performance.now();
    const collected: string[] = [];
    const seen = new Set<string>();
    let cursor = startCursor;
    let iterations = 0;

    while (collected.length < count && iterations < 5) {
      const [nextCursor, batch] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', count);
      cursor = nextCursor;
      iterations += 1;
      for (const key of batch) {
        if (!seen.has(key)) {
          seen.add(key);
          collected.push(key);
          if (collected.length >= count) break;
        }
      }
      if (cursor === '0') break;
    }

    if (collected.length === 0) {
      return { cursor, keys: [], elapsedMs: Math.round(performance.now() - started) };
    }

    const pipeline = client.pipeline();
    for (const key of collected) {
      pipeline.type(key);
      pipeline.ttl(key);
    }
    const responses = (await pipeline.exec()) ?? [];

    const keys: RedisKeySummary[] = collected.map((key, index) => {
      const typeResp = responses[index * 2];
      const ttlResp = responses[index * 2 + 1];
      const type = !typeResp?.[0] && typeof typeResp?.[1] === 'string' ? typeResp[1] : 'unknown';
      const ttl = !ttlResp?.[0] && typeof ttlResp?.[1] === 'number' ? ttlResp[1] : -2;
      return { key, type, ttl };
    });

    return { cursor, keys, elapsedMs: Math.round(performance.now() - started) };
  });
}

export async function getRedisKeyValue(id: number, rawKey: string): Promise<RedisKeyDetail> {
  const key = rawKey;
  if (!key) throw new ConfigError('Key is required.', 400);

  return withRedis(id, async (client) => {
    const [type, ttl] = await Promise.all([client.type(key), client.ttl(key)]);
    if (type === 'none') {
      throw new ConfigError('Key does not exist.', 404);
    }

    let memoryBytes: number | null = null;
    try {
      const usage = await client.call('MEMORY', 'USAGE', key);
      if (typeof usage === 'number') memoryBytes = usage;
    } catch {
      // MEMORY USAGE may be unavailable on older servers or managed Redis
    }

    if (type === 'string') {
      const raw = await client.get(key);
      const text = raw ?? '';
      const truncated = text.length > MAX_STRING_BYTES;
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: Buffer.byteLength(text, 'utf8'),
        truncated,
        value: truncated ? text.slice(0, MAX_STRING_BYTES) : text,
      };
    }

    if (type === 'hash') {
      const total = await client.hlen(key);
      const fields: { field: string; value: string }[] = [];
      if (total <= MAX_COLLECTION_ITEMS) {
        const all = await client.hgetall(key);
        for (const [field, value] of Object.entries(all)) {
          fields.push({ field, value });
        }
      } else {
        const [, items] = await client.hscan(key, '0', 'COUNT', MAX_COLLECTION_ITEMS);
        for (let i = 0; i < items.length; i += 2) {
          fields.push({ field: items[i] ?? '', value: items[i + 1] ?? '' });
        }
      }
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: total,
        truncated: total > fields.length,
        value: fields,
      };
    }

    if (type === 'list') {
      const total = await client.llen(key);
      const items = await client.lrange(key, 0, MAX_COLLECTION_ITEMS - 1);
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: total,
        truncated: total > items.length,
        value: items,
      };
    }

    if (type === 'set') {
      const total = await client.scard(key);
      let items: string[];
      if (total <= MAX_COLLECTION_ITEMS) {
        items = await client.smembers(key);
      } else {
        const [, batch] = await client.sscan(key, '0', 'COUNT', MAX_COLLECTION_ITEMS);
        items = batch.slice(0, MAX_COLLECTION_ITEMS);
      }
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: total,
        truncated: total > items.length,
        value: items,
      };
    }

    if (type === 'zset') {
      const total = await client.zcard(key);
      const raw = (await client.call(
        'ZRANGE',
        key,
        0,
        MAX_COLLECTION_ITEMS - 1,
        'WITHSCORES',
      )) as string[];
      const items: { member: string; score: string }[] = [];
      for (let i = 0; i < raw.length; i += 2) {
        items.push({ member: String(raw[i] ?? ''), score: String(raw[i + 1] ?? '') });
      }
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: total,
        truncated: total > items.length,
        value: items,
      };
    }

    if (type === 'stream') {
      const total = await client.xlen(key);
      const entries = await client.xrevrange(key, '+', '-', 'COUNT', 50);
      const value = entries.map(([entryId, rawFields]) => {
        const fields: { key: string; value: string }[] = [];
        for (let i = 0; i < rawFields.length; i += 2) {
          fields.push({ key: rawFields[i] ?? '', value: rawFields[i + 1] ?? '' });
        }
        return { id: entryId, fields };
      });
      return {
        key,
        type,
        ttl,
        memoryBytes,
        length: total,
        truncated: total > value.length,
        value,
      };
    }

    return {
      key,
      type,
      ttl,
      memoryBytes,
      length: null,
      truncated: false,
      value: `<unsupported Redis type: ${type}>`,
    };
  });
}
