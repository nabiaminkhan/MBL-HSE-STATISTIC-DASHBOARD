import { storageKind, errorReply } from './_lib/storage.js';
import { applyCors, verifyToken, readToken } from './_lib/security.js';
import {
  MODES,
  THRESHOLD,
  readState,
  writeState,
  repeatGroups,
  pendingPeople,
  publishedData,
  EMAIL_THEMES,
  emailConfigured,
  mailProvider,
  testEmail,
  validEmail,
  runAlerts,
  draftEml,
} from './_lib/violation-alerts.js';

/**
 * Repeated-violation email alerts.
 *
 * GET  /api/alerts?cron=weekly   the weekly run (Vercel Cron, Sunday morning)
 * GET  /api/alerts               admin: settings, who was emailed, who is due
 * POST /api/alerts               admin: { action: 'save' | 'send' | 'draft' | 'mark' | 'forget', ... }
 *
 * 'send' and 'draft' use the violation rows sent by the admin's browser when
 * given (what the admin is looking at), otherwise the last published data.
 */
export const config = {
  api: { bodyParser: { sizeLimit: '4mb' } },
};

function cronAllowed(req) {
  const secret = (process.env.CRON_SECRET || '').trim();
  const auth = String(req.headers.authorization || '');
  if (secret) return auth === `Bearer ${secret}`;
  return /vercel-cron/i.test(String(req.headers['user-agent'] || ''));
}

function publicState(state) {
  return {
    recipients: state.recipients,
    mode: state.mode,
    notifyAgain: !!state.notifyAgain,
    notified: Object.keys(state.notified).map((id) => ({ id, ...state.notified[id] }))
      .sort((a, b) => (a.at < b.at ? 1 : -1)),
    history: state.history.slice(0, 15),
  };
}

function rowsFrom(body) {
  return body && Array.isArray(body.rows) ? body.rows.filter((r) => r && typeof r === 'object') : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  // Weekly run from Vercel Cron (no browser, no Origin header).
  if (req.method === 'GET' && req.query && req.query.cron) {
    if (!cronAllowed(req)) return res.status(401).json({ ok: false, error: 'Not allowed' });
    if (!storageKind()) return res.status(200).json({ ok: true, skipped: 'no-storage' });
    try {
      const state = await readState();
      if (state.mode === 'manual') return res.status(200).json({ ok: true, skipped: 'manual-mode' });
      const pub = await publishedData();
      const result = await runAlerts(pub.rows, { trigger: 'weekly', state, theme: pub.theme });
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('alerts cron error', err);
      const { status, body: reply } = errorReply(err);
    return res.status(status).json(reply);
    }
  }

  if (!applyCors(req, res, 'GET, POST')) return;
  if (!verifyToken(readToken(req))) {
    return res.status(401).json({ ok: false, error: 'Session expired. Please unlock admin again.' });
  }
  if (!storageKind()) {
    return res.status(503).json({ ok: false, error: 'Shared storage is not connected, so alert settings cannot be kept.' });
  }

  try {
    if (req.method === 'GET') {
      const state = await readState();
      const groups = repeatGroups((await publishedData()).rows);
      return res.status(200).json({
        ok: true,
        threshold: THRESHOLD,
        emailConfigured: emailConfigured(),
        provider: mailProvider(),
        sender: emailConfigured() ? (process.env.MAIL_FROM || process.env.SMTP_USER || '') : '',
        ...publicState(state),
        due: pendingPeople(groups, state).map((p) => ({ id: p.id, name: p.name, count: p.count })),
      });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_e) { body = null; } }
    if (!body || typeof body !== 'object') return res.status(400).json({ ok: false, error: 'Invalid body' });

    const state = await readState();

    if (body.action === 'save') {
      const list = Array.isArray(body.recipients) ? body.recipients : [];
      const recipients = [...new Set(list.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))];
      const bad = recipients.filter((s) => !validEmail(s));
      if (bad.length) return res.status(400).json({ ok: false, error: `Not a valid email address: ${bad.join(', ')}` });
      if (recipients.length > 25) return res.status(400).json({ ok: false, error: 'Up to 25 recipients.' });
      if (body.mode && !MODES.includes(body.mode)) return res.status(400).json({ ok: false, error: 'Unknown sending mode' });
      state.recipients = recipients;
      if (body.mode) state.mode = body.mode;
      if (typeof body.notifyAgain === 'boolean') state.notifyAgain = body.notifyAgain;
      await writeState(state);
      return res.status(200).json({ ok: true, ...publicState(state) });
    }

    // The rows and theme the admin is looking at; otherwise the published ones.
    let rows = rowsFrom(body);
    let theme = EMAIL_THEMES[body.theme] ? body.theme : null;
    if (!rows || !theme) {
      const pub = await publishedData();
      rows = rows || pub.rows;
      theme = theme || pub.theme;
    }

    if (body.action === 'send') {
      const result = await runAlerts(rows, { trigger: 'manual', full: !!body.full, state, theme });
      return res.status(200).json({ ok: true, ...result, ...publicState(state) });
    }

    // Check the server's email setup; with send:true a test message goes to the first recipient.
    if (body.action === 'test') {
      const to = typeof body.to === 'string' && validEmail(body.to) ? body.to : undefined;
      const result = await testEmail({ state, send: !!body.send, to });
      return res.status(200).json({ ok: true, ...result });
    }

    if (body.action === 'draft') {
      const d = await draftEml(rows, { full: !!body.full, state, theme });
      if (!d) return res.status(200).json({ ok: true, empty: true });
      return res.status(200).json({ ok: true, subject: d.subject, people: d.people, eml: d.raw.toString('base64') });
    }

    // After sending a downloaded draft by hand: record those workers as emailed.
    if (body.action === 'mark') {
      const ids = new Set((Array.isArray(body.ids) ? body.ids : []).map(String));
      const groups = repeatGroups(rows).filter((g) => ids.has(g.id) && g.count >= THRESHOLD);
      const at = new Date().toISOString();
      groups.forEach((g) => { state.notified[g.id] = { name: g.name, count: g.count, at }; });
      if (groups.length) {
        state.history.unshift({ at, trigger: 'manual', manualDraft: true, ok: true, people: groups.map((g) => ({ id: g.id, name: g.name, count: g.count })) });
        await writeState(state);
      }
      return res.status(200).json({ ok: true, marked: groups.length, ...publicState(state) });
    }

    // Let a worker be emailed again on the next check.
    if (body.action === 'forget') {
      const id = String(body.id || '');
      if (state.notified[id]) {
        delete state.notified[id];
        await writeState(state);
      }
      return res.status(200).json({ ok: true, ...publicState(state) });
    }

    return res.status(400).json({ ok: false, error: 'Unknown action' });
  } catch (err) {
    console.error('alerts api error', err);
    const { status, body: reply } = errorReply(err);
    return res.status(status).json(reply);
  }
}
