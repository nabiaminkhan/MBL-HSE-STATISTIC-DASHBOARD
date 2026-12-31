import zlib from 'node:zlib';
import { applyCors } from './_lib/security.js';
import { readLive, storageKind, errorReply } from './_lib/storage.js';

const BLOB_NAME = 'mbl-hse-live-data.json';
const INCIDENT_PHOTOS_BLOB = 'mbl-hse-incident-photos.json';
const STAMP_BLOB = 'mbl-hse-live-stamp.json';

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
 * GET /api/data?part=stamp -> only when the snapshot was published and its theme.
 */
export default async function handler(req, res) {
  if (!applyCors(req, res, 'GET')) return;

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    if (!storageKind()) {
      return res.status(200).json({
        ok: false,
        mode: 'local',
        message: 'Shared storage not configured yet. Using built-in data.',
      });
    }

    if (req.query && req.query.part === 'stamp') {
      let stamp = await readLive(STAMP_BLOB);
      // Published before stamps were kept: read the snapshot, and less often.
      const kept = !!stamp;
      if (!kept) stamp = await readLive(BLOB_NAME);
      res.setHeader('Vercel-CDN-Cache-Control', `max-age=${kept ? 30 : 120}`);
      return res.status(200).json({ ok: !!stamp, updatedAt: (stamp && stamp.updatedAt) || null, theme: (stamp && stamp.theme) || null });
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
    // An answer older than the version asked for (`v`) is not kept.
    const behind = !photosOnly && req.query && req.query.v && String(data.updatedAt || '') < String(req.query.v);
    if (!behind && (!req.query || !req.query.t)) res.setHeader('Vercel-CDN-Cache-Control', 'max-age=600');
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
    const { status, body } = errorReply(err);
    return res.status(status).json(body);
  }
}
