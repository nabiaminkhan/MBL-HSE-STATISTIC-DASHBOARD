import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { put, list, del } from '@vercel/blob';

/**
 * Where the published dashboard is kept.
 *
 * Upstash Redis is used as soon as it is connected to the project in Vercel
 * (Storage, then Upstash, then Redis). Without it the older Vercel Blob store
 * is used. Both hold the same files under the same names.
 */

// Redis refuses requests above 10 MB, so larger files are split.
const PART_CHARS = 4000000;
const STAGING_SECONDS = 3600;
const KEY = 'mbl:';
const STAGE_PREFIX = 'mbl-hse-upload/';

export const PAUSED_MESSAGE =
  'Vercel has paused the Blob storage (it is connected, but Vercel is refusing access). Connect Upstash Redis in Vercel under Storage and redeploy, or open your Blob store there to see the reason.';
const LIMIT_MESSAGE = 'The Upstash Redis free limit is used up. Open Vercel, then Storage, then your Redis database to see the usage.';
const AUTH_MESSAGE = 'Upstash Redis refused the connection. In Vercel open Storage, reconnect the Redis database to this project, then redeploy.';

export class StorageError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** The library's own wording for a paused Blob store becomes our plain error. */
function plain(err) {
  if (err instanceof StorageError) return err;
  const text = String((err && err.message) || err);
  return /suspended|store is blocked|store has been blocked/i.test(text) ? new StorageError(PAUSED_MESSAGE, 'storage_paused') : err;
}

/** Status and body for an API error reply. */
export function errorReply(err) {
  const e = plain(err);
  const code = e instanceof StorageError ? e.code : undefined;
  return { status: code ? 503 : 500, body: { ok: false, code, error: String((e && e.message) || e) } };
}

/* ---------------- Upstash Redis ---------------- */

function redisConfig() {
  const env = process.env;
  for (const [u, t] of [['KV_REST_API_URL', 'KV_REST_API_TOKEN'], ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']]) {
    if (env[u] && env[t]) return { url: env[u], token: env[t] };
    // Vercel lets the names carry a custom prefix when the database is connected.
    const name = Object.keys(env).find((k) => k.endsWith(`_${u}`) && env[k] && env[k.slice(0, -u.length) + t]);
    if (name) return { url: env[name], token: env[name.slice(0, -u.length) + t] };
  }
  // Only the connection address was added: Upstash accepts its password as the REST token.
  for (const value of Object.values(env)) {
    const m = /^rediss?:\/\/[^:@/]*:([^@/]+)@([a-z0-9.-]+\.upstash\.io)(?::\d+)?/i.exec(value || '');
    if (m) return { url: `https://${m[2]}`, token: decodeURIComponent(m[1]) };
  }
  return null;
}

/** For the self check: which kind of storage settings this deployment received. Never a name or value. */
export function describeStorage() {
  const values = Object.values(process.env).filter(Boolean);
  return {
    environment: process.env.VERCEL_ENV || null,
    upstashFound: !!redisConfig(),
    otherRedisFound: !redisConfig() && values.some((v) => /^rediss?:\/\//i.test(v)),
    blobFound: !!process.env.BLOB_READ_WRITE_TOKEN,
  };
}

/** 'redis', 'blob' or null when nothing is connected. */
export function storageKind() {
  if (redisConfig()) return 'redis';
  return process.env.BLOB_READ_WRITE_TOKEN ? 'blob' : null;
}

const onRedis = () => storageKind() === 'redis';

async function redis(...command) {
  const { url, token } = redisConfig();
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    cache: 'no-store',
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok && !j.error) return j.result;
  const text = String(j.error || `status ${r.status}`);
  if (/limit|quota/i.test(text) || r.status === 429) throw new StorageError(LIMIT_MESSAGE, 'storage_limit');
  if (r.status === 401 || r.status === 403) throw new StorageError(AUTH_MESSAGE, 'storage_auth');
  throw new StorageError(`Upstash Redis answered: ${text.slice(0, 200)}`, 'storage_error');
}

const partKey = (name, version, i) => `${KEY}${name}:${version}:${i}`;

async function redisWrite(name, buf) {
  const text = buf.toString('base64');
  const version = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const parts = Math.max(1, Math.ceil(text.length / PART_CHARS));
  for (let i = 0; i < parts; i++) {
    await redis('SET', partKey(name, version, i), text.slice(i * PART_CHARS, (i + 1) * PART_CHARS));
  }
  // Readers switch to the new parts in one step, and only once all are stored.
  const old = await redis('GETSET', KEY + name, JSON.stringify({ version, parts }));
  if (old) {
    const was = JSON.parse(old);
    // Left for a minute so that a read already under way can finish.
    for (let i = 0; i < was.parts; i++) await redis('EXPIRE', partKey(name, was.version, i), 60).catch(() => null);
  }
}

async function redisRead(name) {
  const head = await redis('GET', KEY + name);
  if (!head) return null;
  const { version, parts } = JSON.parse(head);
  const texts = await Promise.all(Array.from({ length: parts }, (_x, i) => redis('GET', partKey(name, version, i))));
  if (texts.some((t) => typeof t !== 'string')) throw new StorageError('The published data is incomplete. Click Save & Publish again.', 'storage_read');
  return Buffer.from(texts.join(''), 'base64');
}

/* ---------------- Vercel Blob ---------------- */

function directUrl(name) {
  const id = String(process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3];
  return id ? `https://${id.toLowerCase()}.public.blob.vercel-storage.com/${name}` : null;
}

const fresh = (url) => fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });

async function blobBytes(r) {
  if (r.status === 403 || r.status === 402) throw new StorageError(PAUSED_MESSAGE, 'storage_paused');
  if (!r.ok) throw new StorageError(`Failed to read published data (storage answered ${r.status})`, 'storage_read');
  return Buffer.from(await r.arrayBuffer());
}

async function blobRead(name) {
  // list() uses the smallest free allowance, so it is only the fallback.
  const direct = directUrl(name);
  let r = direct ? await fresh(direct).catch(() => null) : null;
  if (!r || r.status === 404) {
    const { blobs } = await list({ prefix: name, limit: 5 });
    const match = (blobs || []).find((b) => b.pathname === name);
    if (!match) return null;
    r = await fresh(match.url);
  }
  return blobBytes(r);
}

const dropBlobs = async (prefix, keepUrl) => {
  const { blobs } = await list({ prefix, limit: 1000 });
  await Promise.all((blobs || []).filter((b) => b.url !== keepUrl).map((b) => del(b.url).catch(() => null)));
};

/* ---------------- published files ---------------- */

/** The parsed file, or null when nothing has been published under that name. */
export async function readLive(name) {
  const buf = onRedis() ? await redisRead(name) : await blobRead(name);
  if (!buf) return null;
  // Files published before compression was added are plain JSON.
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(text.toString('utf8'));
}

export async function writeLive(name, obj) {
  const buf = zlib.gzipSync(JSON.stringify(obj));
  if (onRedis()) return redisWrite(name, buf);
  await put(name, buf, { access: 'public', addRandomSuffix: false, contentType: 'application/gzip', allowOverwrite: true });
}

/* ---------------- uploads arriving in several parts ---------------- */

const stageName = (id, i) => `${STAGE_PREFIX}${id}/${String(i).padStart(5, '0')}.part`;

export async function stagePart(id, index, text) {
  if (onRedis()) return redis('SET', KEY + stageName(id, index), text, 'EX', STAGING_SECONDS);
  await put(stageName(id, index), text, { access: 'public', addRandomSuffix: false, contentType: 'text/plain', allowOverwrite: true });
}

export async function readStaged(id, total) {
  const urls = new Map();
  if (!onRedis()) {
    const { blobs } = await list({ prefix: `${STAGE_PREFIX}${id}/`, limit: 1000 });
    (blobs || []).forEach((b) => urls.set(b.pathname, b.url));
  }
  const out = [];
  for (let i = 0; i < total; i++) {
    const name = stageName(id, i);
    let text = null;
    if (onRedis()) text = await redis('GET', KEY + name);
    else if (urls.has(name)) text = (await blobBytes(await fresh(urls.get(name)))).toString('utf8');
    if (typeof text !== 'string') throw new Error(`Missing upload part ${i + 1} of ${total}`);
    out.push(text);
  }
  return out.join('');
}

/** Best effort: Redis also drops parts by itself after an hour. */
export async function dropStaged(id, total) {
  try {
    if (onRedis()) await redis('DEL', ...Array.from({ length: total }, (_x, i) => KEY + stageName(id, i)));
    else await dropBlobs(`${STAGE_PREFIX}${id}/`);
  } catch (_e) { /* nothing depends on it */ }
}

/* ---------------- private settings ---------------- */

/** In Blob, where files are public, settings sit under a random, changing name. */
export async function readSettings(prefix) {
  if (onRedis()) {
    const text = await redis('GET', KEY + prefix);
    return text ? JSON.parse(text) : null;
  }
  const { blobs } = await list({ prefix, limit: 100 });
  const newest = (blobs || []).sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))[0];
  return newest ? JSON.parse((await blobBytes(await fresh(newest.url))).toString('utf8')) : null;
}

export async function writeSettings(prefix, obj) {
  const text = JSON.stringify(obj);
  if (onRedis()) return redis('SET', KEY + prefix, text);
  const blob = await put(`${prefix}${Date.now()}.json`, text, { access: 'public', addRandomSuffix: true, contentType: 'application/json' });
  // An old copy left behind is harmless: the newest one is read.
  await dropBlobs(prefix, blob.url).catch(() => null);
}
