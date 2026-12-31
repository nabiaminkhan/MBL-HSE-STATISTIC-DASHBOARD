import zlib from 'node:zlib';
import { list } from '@vercel/blob';

/**
 * Reading and writing the published files with as little storage use as
 * possible. Vercel's free plan pauses Blob storage once a monthly allowance is
 * used up, and list() counts against the smallest of them, so a read goes
 * straight to the file's own address and list() is only the fallback.
 */

export const PAUSED_MESSAGE =
  'Vercel has paused the Blob storage (it is connected, but Vercel is refusing access). Open Vercel, then Storage, then your Blob store to see the reason.';

export class StorageError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** True when an error from the Blob library means the store itself is paused. */
export function isPaused(err) {
  return !!err && (err.code === 'storage_paused' || /suspended|store is blocked|store has been blocked/i.test(String(err.message || err)));
}

function directUrl(name) {
  const id = String(process.env.BLOB_READ_WRITE_TOKEN || '').split('_')[3];
  return id ? `https://${id.toLowerCase()}.public.blob.vercel-storage.com/${name}` : null;
}

const fresh = (url) => fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });

/** The parsed file, or null when nothing has been published under that name. */
export async function readLive(name) {
  const direct = directUrl(name);
  let r = direct ? await fresh(direct).catch(() => null) : null;
  if (!r || r.status === 404) {
    const { blobs } = await list({ prefix: name, limit: 5 });
    const match = (blobs || []).find((b) => b.pathname === name);
    if (!match) return null;
    r = await fresh(match.url);
  }
  if (r.status === 403 || r.status === 402) throw new StorageError(PAUSED_MESSAGE, 'storage_paused');
  if (!r.ok) throw new StorageError(`Failed to read published data (storage answered ${r.status})`, 'storage_read');
  const buf = Buffer.from(await r.arrayBuffer());
  // Files published before compression was added are plain JSON.
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(text.toString('utf8'));
}

export const packLive = (obj) => zlib.gzipSync(JSON.stringify(obj));
