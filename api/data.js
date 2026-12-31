import zlib from 'node:zlib';
import { applyCors } from './_lib/security.js';
import { readLive, isPaused, PAUSED_MESSAGE } from './_lib/live-blob.js';

const BLOB_NAME = 'mbl-hse-live-data.json';
const INCIDENT_PHOTOS_BLOB = 'mbl-hse-incident-photos.json';

/**
 * Vercel refuses function responses above ~4.5 MB. The published lists compress
 * about ten times, so send them gzipped to every browser that accepts it.
 */
function sendJson(req, res, obj) {
  const text = JSON.stringify(obj);
  const accepts = String((req.headers && req.headers['accept-encoding']) || '');
  if (text.length < 100000 || !/\bgzip\b/i.test(accepts)) return res.status(200).json(obj);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Vary', 'Origin, Accept-Encoding');
  return res.end(zlib.gzipSync(text));
}

/**
 * GET /api/data -> the latest published dashboard snapshot (public, read-only).
 * GET /api/data?part=incidentPhotos&have=<stamp> -> the published incident
 * photos, or just { unchanged: true } when the caller already has that version.
 */
export default async function handler(req, res) {
  if (!applyCors(req, res, 'GET')) return;

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return res.status(200).json({
        ok: false,
        mode: 'local',
        message: 'Shared storage not configured yet. Using built-in data.',
      });
    }

    const photosOnly = !!req.query && req.query.part === 'incidentPhotos';
    const blobName = photosOnly ? INCIDENT_PHOTOS_BLOB : BLOB_NAME;
    const data = await readLive(blobName);
    if (!data) {
      return res.status(200).json({
        ok: false,
        mode: 'empty',
        message: 'No published data yet. Admin must click Publish once.',
      });
    }
    // Let Vercel's network answer repeat visits for ten minutes instead of
    // reading storage each time. Requests carrying `t` always read afresh.
    if (!req.query || !req.query.t) res.setHeader('Vercel-CDN-Cache-Control', 'max-age=600');
    if (photosOnly && data.stamp && data.stamp === req.query.have) {
      return res.status(200).json({ ok: true, unchanged: true, stamp: data.stamp });
    }
    return sendJson(req, res, {
      ok: true,
      mode: 'remote',
      updatedAt: data.updatedAt || null,
      data,
    });
  } catch (err) {
    console.error('data api error', err);
    if (isPaused(err)) return res.status(503).json({ ok: false, code: 'storage_paused', error: PAUSED_MESSAGE });
    return res.status(500).json({ ok: false, error: String((err && err.message) || err) });
  }
}
