import zlib from 'zlib';
import { applyCors, verifyToken, readToken, getAdminPassword } from './_lib/security.js';
import { storageKind, readLive, writeLive as store, stagePart, readStaged, dropStaged, errorReply } from './_lib/storage.js';
import { readState, runAlerts, violationRowsOf, themeOf } from './_lib/violation-alerts.js';

const BLOB_NAME = 'mbl-hse-live-data.json';
// Incident photos are kept in their own file so viewers only download them when
// they change, instead of with every refresh of the main snapshot.
const INCIDENT_PHOTOS_BLOB = 'mbl-hse-incident-photos.json';
// When the snapshot was published and its theme: what the phone app checks every
// minute, so it only downloads the snapshot itself when there is a new one.
const STAMP_BLOB = 'mbl-hse-live-stamp.json';

/**
 * Vercel caps a single serverless request body at ~4.5 MB, which is what made
 * the old "one giant JSON POST" publish silently fail as soon as the Excel data
 * or photos grew. The client now gzips the payload, base64-encodes it and sends
 * it in ordered chunks; each chunk is well under the platform limit. Parts are
 * staged in shared storage and assembled here on the final chunk.
 */
export const config = {
  api: {
    bodyParser: { sizeLimit: '4mb' },
  },
};

function decodePayload(base64, encoding) {
  const raw = Buffer.from(base64, 'base64');
  const json = encoding === 'gzip' ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Payload is not a data object');
  }
  return parsed;
}

/**
 * With alerts set to "immediately", publishing new data emails any worker who
 * has just reached the repeat-violation threshold. A problem here never stops
 * the publish; it is reported back to the admin instead.
 */
async function alertsAfterPublish(payloadObj, blobName) {
  if (blobName !== BLOB_NAME) return null;
  try {
    const state = await readState();
    if (state.mode !== 'immediate') return { skipped: state.mode };
    return await runAlerts(violationRowsOf(payloadObj), { trigger: 'publish', state, theme: themeOf(payloadObj) });
  } catch (err) {
    console.error('violation alerts after publish', err);
    return { sent: false, reason: 'error', error: String((err && err.message) || err) };
  }
}

/**
 * A browser can lose its stored pictures while it still lists the people and
 * gallery items they belong to. Pictures of anyone or anything still listed are
 * then kept from the version that is live now. Removed people stay removed.
 */
export function keepPhotos(next, live) {
  const listed = {
    hsePhotos: (next.hseTeam || []).map((x) => x && x.photoKey),
    goodPracticePhotos: (next.goodPracticeGallery || []).flatMap((g) => ((g && g.pictures) || []).map((p) => p && p.id)),
    medicalPhotos: (next.medicalTeam || []).map((m) => m && m.id),
  };
  const missing = [];
  // A dashboard page opened before this picture existed, or one that could not
  // read it, sends nothing: the live picture stays. null means the built-in one.
  if (next.heroPhoto === undefined) {
    missing.push(['heroPhoto']);
    if (live && live.heroPhoto) next.heroPhoto = live.heroPhoto;
  }
  for (const [set, keys] of Object.entries(listed)) {
    for (const k of keys) if (k && !(next[set] && next[set][k])) missing.push([set, k]);
  }
  if (live) {
    for (const [set, k] of missing) {
      if (!k) continue;
      const was = live[set] && live[set][k];
      if (was) (next[set] = next[set] || {})[k] = was;
    }
  }
  return missing.length;
}

async function writeLive(payloadObj, blobName = BLOB_NAME) {
  // If the live version cannot be read, this publish stops instead of dropping pictures
  if (blobName === BLOB_NAME && keepPhotos(payloadObj, null)) keepPhotos(payloadObj, await readLive(BLOB_NAME));
  const payload = {
    ...payloadObj,
    updatedAt: new Date().toISOString(),
    publishedBy: 'admin',
  };
  await store(blobName, payload);
  if (blobName === BLOB_NAME) {
    await store(STAMP_BLOB, { updatedAt: payload.updatedAt, theme: payload.theme || null })
      .catch((err) => console.error('publish stamp', err));
  }
  return { updatedAt: payload.updatedAt };
}

export default async function handler(req, res) {
  if (!applyCors(req, res, 'POST')) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  if (!getAdminPassword()) {
    return res.status(503).json({
      ok: false,
      error: 'Publishing is not configured. Set the ADMIN_PASSWORD environment variable.',
    });
  }
  if (!verifyToken(readToken(req))) {
    return res.status(401).json({ ok: false, error: 'Session expired. Please unlock admin again.' });
  }
  if (!storageKind()) {
    return res.status(503).json({
      ok: false,
      code: 'no_storage',
      error:
        'Shared storage is not connected yet, so there is nowhere to publish the data. In Vercel open Storage \u2192 Create Database \u2192 Upstash \u2192 Redis, connect it to this project, then redeploy and publish again.',
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_e) { body = null; }
  }
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ ok: false, error: 'Invalid body' });
  }

  try {
    // ---- Chunked transfer (current client) ----
    if (typeof body.chunk === 'string') {
      const total = Number(body.total);
      const index = Number(body.index);
      const uploadId = String(body.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const encoding = body.encoding === 'gzip' ? 'gzip' : 'raw';
      const blobName = body.kind === 'incidentPhotos' ? INCIDENT_PHOTOS_BLOB : BLOB_NAME;

      if (!uploadId || !Number.isInteger(total) || total < 1 || total > 400) {
        return res.status(400).json({ ok: false, error: 'Bad upload descriptor' });
      }
      if (!Number.isInteger(index) || index < 0 || index >= total) {
        return res.status(400).json({ ok: false, error: 'Bad chunk index' });
      }

      // Single chunk: no staging needed.
      if (total === 1) {
        const obj = decodePayload(body.chunk, encoding);
        const result = await writeLive(obj, blobName);
        const alerts = await alertsAfterPublish(obj, blobName);
        return res.status(200).json({ ok: true, ...result, alerts });
      }

      await stagePart(uploadId, index, body.chunk);

      if (index < total - 1) {
        return res.status(200).json({ ok: true, received: index + 1, total });
      }

      try {
        const base64 = await readStaged(uploadId, total);
        const obj = decodePayload(base64, encoding);
        const result = await writeLive(obj, blobName);
        const alerts = await alertsAfterPublish(obj, blobName);
        return res.status(200).json({ ok: true, ...result, alerts });
      } finally {
        await dropStaged(uploadId, total);
      }
    }

    // ---- Legacy single-shot JSON body (kept for compatibility) ----
    const result = await writeLive(body);
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error('publish api error', err);
    const { status, body: reply } = errorReply(err);
    return res.status(status).json(reply);
  }
}
