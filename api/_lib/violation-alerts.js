import { put, list, del } from '@vercel/blob';
// nodemailer and exceljs are loaded only when an email is built, so a publish
// with nobody due an email does not pay for them.
import { MBL_LOGO_PNG_BASE64, MBL_LOGO_SIZE } from './mbl-logo.js';

/**
 * Repeated-violation email alerts.
 *
 * A worker is a repeat violator once three or more violations are recorded
 * against the same Receiver ID. Each such worker is emailed once; the list of
 * workers already emailed, the recipients and the sending mode are kept in a
 * small settings file in Blob storage. That file is written under a random
 * name, so its address cannot be guessed and the recipients stay private.
 *
 * Email is sent over SMTP. The mailbox comes from environment variables:
 *   SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASS,
 *   MAIL_FROM (optional, defaults to SMTP_USER).
 */

export const THRESHOLD = 3;
export const MODES = ['immediate', 'weekly', 'manual'];

const STATE_PREFIX = 'mbl-hse-violation-alerts/settings-';
const LIVE_BLOB = 'mbl-hse-live-data.json';
const ID_KEY = "RECIEVER's ID";
const TZ = 'Asia/Riyadh';
/*
 * The dashboard themes, as the email and the Excel sheet use them. The admin
 * picks the theme in the dashboard; it is published with the data, so every
 * email follows it. Keys match the dashboard's theme keys.
 *   band: top banner behind the white logo   rule: thin line under it
 *   th/thText: table headers   title: worker name headings
 *   canvas/card: page around the email and the email body   neg: violation count
 */
export const EMAIL_THEMES = {
  corporate:  { band: '0e3e94', rule: '2453b8', sub: 'c9d6f2', th: '0e3e94', thText: 'ffffff', title: '0e3e94', canvas: 'ececec', card: 'ffffff', neg: 'd93f3f' },
  lavender:   { band: '5054c8', rule: 'f2894e', sub: 'dcdcf7', th: '5b5fd6', thText: 'ffffff', title: '5054c8', canvas: 'eceefb', card: 'ffffff', neg: 'e5534b' },
  command:    { band: '161616', rule: '4a86e8', sub: 'b5b5b5', th: '2c2c2c', thText: 'ffffff', title: '2f62b8', canvas: '1e1e1e', card: 'ffffff', neg: 'e05a5a' },
  greyorange: { band: '3b3b3b', rule: 'f39c1f', sub: 'f7c27a', th: '3b3b3b', thText: 'ffffff', title: 'c9761a', canvas: 'ececec', card: 'ffffff', neg: 'd9534f' },
  dashgreen:  { band: '0c3123', rule: '8fdc6e', sub: 'c5ec9f', th: '1f5a42', thText: 'ffffff', title: '1f5a42', canvas: '123f30', card: 'f4f3e4', neg: 'c9403b' },
};
export const DEFAULT_THEME = 'corporate';
export function emailTheme(key) {
  return EMAIL_THEMES[key] || EMAIL_THEMES[DEFAULT_THEME];
}
/** A light tint of a colour, for the count badge. */
function tint(hex, amount = 0.86) {
  const n = parseInt(hex, 16);
  const mix = (v) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0');
  return mix((n >> 16) & 255) + mix((n >> 8) & 255) + mix(n & 255);
}

/* ---------------- dates ---------------- */

/** Same rules as the dashboard: ISO, DD/MM/YYYY, Excel serial, then Date.parse. */
export function dateKey(raw) {
  if (raw == null) return '';
  const s = String(raw).trim();
  if (!s || s === 'N/A' || s === '-' || s === 'null') return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
  if (m) {
    let d = m[1].padStart(2, '0');
    let mo = m[2].padStart(2, '0');
    if (+mo > 12 && +d <= 12) [d, mo] = [mo, d];
    if (+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31) return `${m[3]}-${mo}-${d}`;
  }
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 80000) {
      const e = new Date(Date.UTC(1899, 11, 30));
      e.setUTCDate(e.getUTCDate() + Math.floor(n));
      return e.toISOString().slice(0, 10);
    }
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? '' : new Date(t).toISOString().slice(0, 10);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-20 -> 20 Dec 2026 */
export function niceDate(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : String(key || '');
}
function todayKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/* ---------------- repeat violators ---------------- */

const clean = (v) => (v == null ? '' : String(v).trim());

/**
 * Workers with two or more violations, grouped by Receiver ID, oldest
 * violation first. Rows without a usable ID are left out, as on the dashboard.
 */
export function repeatGroups(rows) {
  const groups = new Map();
  (rows || []).forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const id = clean(r[ID_KEY]);
    if (!id || /^(not\s*mentioned|n\/?a|nil|none|-|0)$/i.test(id)) return;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ r, i, d: dateKey(r['ISSUING DATE']) });
  });
  const out = [];
  groups.forEach((g, id) => {
    if (g.length < 2) return;
    g.sort((a, b) => (a.d && b.d && a.d !== b.d ? (a.d < b.d ? -1 : 1) : a.i - b.i));
    const last = g[g.length - 1].r;
    const named = [...g].reverse().find((x) => clean(x.r.RECIEVER));
    out.push({
      id,
      name: named ? clean(named.r.RECIEVER) : id,
      position: clean(last['RECIVER POSITION']),
      company: clean(last.COMPANY),
      count: g.length,
      first: g[0].d,
      latest: g[g.length - 1].d,
      latestAction: clean(last['ACTION TAKEN']),
      categories: [...new Set(g.map((x) => clean(x.r['VIOLATION CATEGORY'])).filter(Boolean))],
      rows: g.map((x) => ({ ...x.r, _date: x.d })),
    });
  });
  out.sort((a, b) => b.count - a.count || (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0) || a.name.localeCompare(b.name));
  return out;
}

/** Workers at or over the threshold who still have to be emailed. */
export function pendingPeople(groups, state) {
  return groups.filter((g) => {
    if (g.count < THRESHOLD) return false;
    const done = state.notified[g.id];
    if (!done) return true;
    return !!state.notifyAgain && g.count > (done.count || 0);
  });
}

/* ---------------- settings in Blob storage ---------------- */

function emptyState() {
  return { recipients: [], mode: 'immediate', notifyAgain: false, notified: {}, history: [] };
}

export async function readState() {
  const { blobs } = await list({ prefix: STATE_PREFIX, limit: 100 });
  const newest = (blobs || []).sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))[0];
  if (!newest) return emptyState();
  const r = await fetch(`${newest.url}${newest.url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error('Could not read the email alert settings');
  const s = await r.json();
  const st = { ...emptyState(), ...s };
  if (!MODES.includes(st.mode)) st.mode = 'immediate';
  if (!st.notified || typeof st.notified !== 'object') st.notified = {};
  if (!Array.isArray(st.history)) st.history = [];
  if (!Array.isArray(st.recipients)) st.recipients = [];
  return st;
}

export async function writeState(state) {
  const body = JSON.stringify({ ...state, history: state.history.slice(0, 40), updatedAt: new Date().toISOString() });
  const blob = await put(`${STATE_PREFIX}${Date.now()}.json`, body, {
    access: 'public',
    addRandomSuffix: true,
    contentType: 'application/json',
  });
  // Keep only the file just written.
  try {
    const { blobs } = await list({ prefix: STATE_PREFIX, limit: 100 });
    await Promise.all((blobs || []).filter((b) => b.url !== blob.url).map((b) => del(b.url).catch(() => null)));
  } catch (_e) { /* an old copy left behind is harmless: the newest one is read */ }
}

/** Violation rows and the theme from the last published dashboard data. */
export async function publishedData() {
  const { blobs } = await list({ prefix: LIVE_BLOB, limit: 5 });
  const match = (blobs || []).find((b) => b.pathname === LIVE_BLOB);
  if (!match) return { rows: [], theme: DEFAULT_THEME };
  const r = await fetch(`${match.url}${match.url.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error('Could not read the published dashboard data');
  const data = await r.json();
  return { rows: violationRowsOf(data), theme: themeOf(data) };
}

export function themeOf(payload) {
  const t = payload && payload.theme;
  return EMAIL_THEMES[t] ? t : DEFAULT_THEME;
}

export function violationRowsOf(payload) {
  const v = payload && payload.appData && payload.appData.violations;
  return v && Array.isArray(v.rows) ? v.rows : [];
}

/* ---------------- email ---------------- */

export function emailConfigured() {
  return graphConfigured() || smtpConfigured();
}
function smtpConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}
/*
 * Microsoft 365 without a password: an app registration in Microsoft Entra ID
 * with the Mail.Send application permission. IT gives the tenant ID, client ID
 * and a client secret; the mail goes out from MAIL_SENDER (a mailbox address).
 */
function graphConfigured() {
  return !!(process.env.MS_TENANT_ID && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET && graphSender());
}
function graphSender() {
  const raw = (process.env.MAIL_SENDER || process.env.SMTP_USER || process.env.MAIL_FROM || '').trim();
  const m = raw.match(/<([^>]+)>/);
  return (m ? m[1] : raw).trim();
}
function fromAddress() {
  return (process.env.MAIL_FROM || process.env.SMTP_USER || process.env.MAIL_SENDER || '').trim();
}
/** The address shown in the dashboard as the sender. */
export function senderLabel() {
  if (!emailConfigured()) return '';
  return graphConfigured() ? graphSender() : fromAddress();
}
export function validEmail(s) {
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i.test(String(s || '').trim());
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The message itself. `again` holds the IDs of workers emailed before who have
 * had another violation since.
 */
export async function composeMessage(people, { full = false, again = new Set(), now = new Date(), theme } = {}) {
  const today = todayKey(now);
  const T = emailTheme(theme);
  const n = people.length;
  const workers = `${n} worker${n === 1 ? '' : 's'}`;
  const subject = full
    ? `Repeated HSE Violations Report: ${workers} with ${THRESHOLD} or more violations (${niceDate(today)})`
    : `Repeated HSE Violations Alert: ${workers} reached ${THRESHOLD} or more violations (${niceDate(today)})`;

  const intro = full
    ? `Please find below the ${n === 1 ? 'worker who has' : `${n} workers who have`} ${THRESHOLD} or more violations recorded in the Violation Tracker up to ${niceDate(today)}.`
    : `This is to inform you that the following ${n === 1 ? 'worker has' : `${n} workers have`} now reached ${THRESHOLD} or more violations in the Violation Tracker, as recorded up to ${niceDate(today)}.`;

  const cell = 'padding:8px 10px;border-bottom:1px solid #e3e7ee;font-size:13px;color:#1f2a37;vertical-align:top;';
  const head = `padding:8px 10px;background:#${T.th};color:#${T.thText};font-size:12px;font-weight:bold;text-align:left;`;

  let summary = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #e3e7ee;">
<tr><th style="${head}">#</th><th style="${head}">Name</th><th style="${head}">ID</th><th style="${head}">Company</th><th style="${head}text-align:center;">Violations</th><th style="${head}">Latest</th><th style="${head}">Latest action</th></tr>`;
  people.forEach((p, i) => {
    summary += `<tr><td style="${cell}">${i + 1}</td><td style="${cell}"><b>${esc(p.name)}</b>${p.position ? `<br><span style="color:#5b6575;font-size:12px;">${esc(p.position)}</span>` : ''}${again.has(p.id) ? `<br><span style="color:#${T.neg};font-size:12px;">Another violation since the last email</span>` : ''}</td><td style="${cell}">${esc(p.id)}</td><td style="${cell}">${esc(p.company)}</td><td style="${cell}text-align:center;"><span style="display:inline-block;min-width:22px;padding:2px 8px;border-radius:10px;background:#${tint(T.neg)};color:#${T.neg};font-weight:bold;">${p.count}</span></td><td style="${cell}white-space:nowrap;">${esc(niceDate(p.latest))}</td><td style="${cell}">${esc(p.latestAction)}</td></tr>`;
  });
  summary += '</table>';

  let details = '';
  people.forEach((p) => {
    details += `<p style="margin:26px 0 8px;font-size:15px;color:#${T.title};font-weight:bold;">${esc(p.name)} <span style="color:#5b6575;font-weight:normal;font-size:13px;">· ID ${esc(p.id)}${p.position ? ` · ${esc(p.position)}` : ''}${p.company ? ` · ${esc(p.company)}` : ''}</span></p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #e3e7ee;">
<tr><th style="${head}">Occurrence</th><th style="${head}">Date</th><th style="${head}">Location / Zone</th><th style="${head}">Category</th><th style="${head}">Description</th><th style="${head}">Action taken</th><th style="${head}">Issued by</th></tr>`;
    p.rows.forEach((r, k) => {
      details += `<tr><td style="${cell}white-space:nowrap;">${ordinal(k + 1)} of ${p.count}</td><td style="${cell}white-space:nowrap;">${esc(niceDate(r._date) || r['ISSUING DATE'])}</td><td style="${cell}">${esc(r['LOCATION / ZONE'])}</td><td style="${cell}">${esc(r['VIOLATION CATEGORY'])}</td><td style="${cell}">${esc(r.DESCRIPTION)}</td><td style="${cell}">${esc(r['ACTION TAKEN'])}</td><td style="${cell}">${esc(r.ISSUER)}${r['ISSUER POSITION'] ? `<br><span style="color:#5b6575;font-size:12px;">${esc(r['ISSUER POSITION'])}</span>` : ''}</td></tr>`;
    });
    details += '</table>';
  });

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:#${T.canvas};">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#${T.canvas}" style="background:#${T.canvas};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" width="760" style="max-width:760px;width:100%;background:#${T.card};border:1px solid #e3e7ee;border-collapse:collapse;font-family:Segoe UI,Arial,Helvetica,sans-serif;">
<tr><td bgcolor="#${T.band}" style="background:#${T.band};padding:18px 28px;border-bottom:4px solid #${T.rule};">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
<td width="150" style="vertical-align:middle;"><img src="cid:mbl-logo" width="130" height="${Math.round(130 * MBL_LOGO_SIZE.height / MBL_LOGO_SIZE.width)}" alt="MBL" style="display:block;border:0;width:130px;height:auto;"></td>
<td style="vertical-align:middle;text-align:right;color:#ffffff;font-size:18px;font-weight:bold;">${full ? 'Repeated Violations Report' : 'Repeated Violations Alert'}<br><span style="font-size:12px;font-weight:normal;color:#${T.sub};">HSE Department · ${esc(niceDate(today))}</span></td>
</tr></table></td></tr>
<tr><td style="padding:26px 28px 8px;font-size:14px;line-height:1.6;color:#1f2a37;">
<p style="margin:0 0 14px;">Dear Sir,</p>
<p style="margin:0 0 14px;">${esc(intro)}</p>
<p style="margin:0 0 18px;">A short summary is given below, followed by the details of each violation. The same information is attached as an Excel sheet.</p>
${summary}
${details}
<p style="margin:26px 0 6px;">Best regards,</p>
<p style="margin:0 0 4px;"><b>HSE Department</b><br>Modern Building Leaders (MBL)</p>
</td></tr>
<tr><td style="padding:16px 28px 22px;font-size:11px;color:#7a8494;border-top:1px solid #e3e7ee;">This email was sent by the MBL HSE Statistics Dashboard. A worker is listed once ${THRESHOLD} or more violations are recorded against the same Receiver ID.</td></tr>
</table></td></tr></table></body></html>`;

  let text = `Dear Sir,\n\n${intro}\n\n`;
  people.forEach((p, i) => {
    text += `${i + 1}. ${p.name} (ID ${p.id})${p.company ? `, ${p.company}` : ''}: ${p.count} violations, latest ${niceDate(p.latest)}${p.latestAction ? ` (${p.latestAction})` : ''}\n`;
    p.rows.forEach((r, k) => {
      text += `   ${ordinal(k + 1)}: ${niceDate(r._date)} · ${clean(r['VIOLATION CATEGORY'])} · ${clean(r.DESCRIPTION)} · ${clean(r['ACTION TAKEN'])}\n`;
    });
  });
  text += '\nThe details are attached as an Excel sheet.\n\nBest regards,\nHSE Department\nModern Building Leaders (MBL)\n';

  const xlsx = await buildWorkbook(people, today, full, T);
  return {
    subject,
    html,
    text,
    attachments: [
      { filename: `Repeated Violations ${niceDate(today)}.xlsx`, content: xlsx, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      { filename: 'MBL logo.png', content: Buffer.from(MBL_LOGO_PNG_BASE64, 'base64'), contentType: 'image/png', cid: 'mbl-logo' },
    ],
  };
}

/* ---------------- Excel ---------------- */

async function buildWorkbook(people, today, full, T) {
  const argb = (hex) => `FF${hex.toUpperCase()}`;
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MBL HSE Dashboard';
  wb.created = new Date();
  const logo = wb.addImage({ base64: MBL_LOGO_PNG_BASE64, extension: 'png' });
  const thin = { style: 'thin', color: { argb: 'FFD5DBE5' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  function banner(ws, cols, title) {
    ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '6:6', margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    ws.mergeCells(1, 1, 4, cols);
    for (let r = 1; r <= 4; r++) {
      ws.getRow(r).height = 22;
      for (let c = 1; c <= cols; c++) ws.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(T.band) } };
    }
    for (let c = 1; c <= cols; c++) ws.getCell(4, c).border = { bottom: { style: 'thick', color: { argb: argb(T.rule) } } };
    ws.addImage(logo, { tl: { col: 0.15, row: 0.35 }, ext: { width: 160, height: Math.round(160 * MBL_LOGO_SIZE.height / MBL_LOGO_SIZE.width) } });
    const t = ws.getCell(1, 1);
    t.value = `${title}\nGenerated ${niceDate(today)}`;
    t.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
    t.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  }
  function header(ws, rowNo, names) {
    const row = ws.getRow(rowNo);
    names.forEach((n, i) => {
      const c = row.getCell(i + 1);
      c.value = n;
      c.font = { bold: true, color: { argb: argb(T.thText) } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(T.th) } };
      c.alignment = { vertical: 'middle', wrapText: true };
      c.border = border;
    });
    row.height = 22;
  }

  // Summary
  const s = wb.addWorksheet('Repeat Violators', { views: [{ state: 'frozen', ySplit: 6 }] });
  const sCols = ['No.', 'Name', 'Receiver ID', 'Position', 'Company', 'Violations', 'First Violation', 'Latest Violation', 'Latest Action Taken', 'Categories'];
  [6, 28, 16, 20, 24, 12, 16, 16, 26, 40].forEach((w, i) => { s.getColumn(i + 1).width = w; });
  banner(s, sCols.length, full ? 'Repeated Violations Report' : 'Repeated Violations Alert');
  header(s, 6, sCols);
  people.forEach((p, i) => {
    const row = s.addRow([i + 1, p.name, p.id, p.position, p.company, p.count, niceDate(p.first), niceDate(p.latest), p.latestAction, p.categories.join(', ')]);
    row.eachCell({ includeEmpty: true }, (c) => { c.border = border; c.alignment = { vertical: 'top', wrapText: true }; });
    const cnt = row.getCell(6);
    cnt.alignment = { horizontal: 'center', vertical: 'top' };
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'top' };
    cnt.font = { bold: true, color: { argb: argb(T.neg) } };
    cnt.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(tint(T.neg)) } };
  });
  s.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: sCols.length } };

  // Details
  const d = wb.addWorksheet('Violation Details', { views: [{ state: 'frozen', ySplit: 6 }] });
  const dCols = ['Name', 'Receiver ID', 'Occurrence', 'Issuing Date', 'Location / Zone', 'Violation Category', 'Description', 'Action Taken', 'Issuer', 'Issuer Position', 'Company', 'Project'];
  [26, 16, 12, 14, 18, 24, 50, 22, 22, 20, 22, 10].forEach((w, i) => { d.getColumn(i + 1).width = w; });
  banner(d, dCols.length, 'Violation Details');
  header(d, 6, dCols);
  people.forEach((p) => {
    p.rows.forEach((r, k) => {
      const row = d.addRow([p.name, p.id, `${ordinal(k + 1)} of ${p.count}`, niceDate(r._date) || clean(r['ISSUING DATE']), clean(r['LOCATION / ZONE']), clean(r['VIOLATION CATEGORY']), clean(r.DESCRIPTION), clean(r['ACTION TAKEN']), clean(r.ISSUER), clean(r['ISSUER POSITION']), clean(r.COMPANY), clean(r.PROJECT)]);
      row.eachCell({ includeEmpty: true }, (c) => { c.border = border; c.alignment = { vertical: 'top', wrapText: true }; });
      if (k === p.count - 1) row.getCell(3).font = { bold: true, color: { argb: argb(T.neg) } };
    });
  });
  d.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: dCols.length } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/* ---------------- sending ---------------- */

/** Turn a mail server refusal into something an admin can act on. */
function friendlyError(err) {
  const msg = String((err && err.message) || err);
  if (/5\.7\.139|5\.7\.3\b|5\.7\.30|basic auth|Authentication unsuccessful/i.test(msg)) {
    return `${msg} — Microsoft 365 refused the mailbox password sign-in (SMTP AUTH is off for this mailbox or the organisation). Ask IT to set up sending with an app registration (Mail.Send), then add MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET and MAIL_SENDER in Vercel.`;
  }
  return msg;
}

async function graphToken() {
  const body = new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID,
    client_secret: process.env.MS_CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(process.env.MS_TENANT_ID)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    throw new Error(`Microsoft sign-in failed: ${j.error_description || j.error || `HTTP ${r.status}`}`.split('\r\n')[0]);
  }
  return j.access_token;
}

/** Send through Microsoft Graph (no mailbox password needed). */
async function sendViaGraph({ to, subject, html, attachments }) {
  const token = await graphToken();
  const message = {
    subject,
    body: { contentType: 'HTML', content: html },
    toRecipients: to.map((address) => ({ emailAddress: { address } })),
    attachments: attachments.map((a) => ({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: a.filename,
      contentType: a.contentType,
      contentBytes: Buffer.from(a.content).toString('base64'),
      ...(a.cid ? { isInline: true, contentId: a.cid } : {}),
    })),
  };
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(graphSender())}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, saveToSentItems: true }),
  });
  if (r.status !== 202 && !r.ok) {
    const j = await r.json().catch(() => ({}));
    const e = (j && j.error) || {};
    throw new Error(`Microsoft could not send the email: ${e.message || e.code || `HTTP ${r.status}`}`);
  }
}

async function deliver(msg, to) {
  if (graphConfigured()) return sendViaGraph({ to, ...msg });
  return (await transport()).sendMail({ from: fromAddress(), to: to.join(', '), ...msg });
}

async function transport() {
  const nodemailer = (await import('nodemailer')).default;
  const port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
}

/**
 * Check the rows and email the workers who need it.
 *   trigger: 'publish' | 'weekly' | 'manual'
 *   full:    true = everyone at the threshold, even if emailed before
 * Returns what happened; never throws for "nothing to send".
 */
export async function runAlerts(rows, { trigger, full = false, state: given, theme } = {}) {
  const state = given || (await readState());
  const groups = repeatGroups(rows);
  const atThreshold = groups.filter((g) => g.count >= THRESHOLD);
  const pending = pendingPeople(groups, state);
  const people = full ? atThreshold : pending;
  if (!people.length) return { sent: false, reason: 'nothing-new', people: [] };
  if (!state.recipients.length) return { sent: false, reason: 'no-recipients', people: summaryOf(people) };
  if (!emailConfigured()) return { sent: false, reason: 'not-configured', people: summaryOf(people) };

  const again = new Set(people.filter((p) => state.notified[p.id]).map((p) => p.id));
  const msg = await composeMessage(people, { full, again, theme });
  const at = new Date().toISOString();
  try {
    await deliver(msg, state.recipients.slice());
  } catch (err) {
    const error = friendlyError(err);
    state.history.unshift({ at, trigger, full, ok: false, error: error.slice(0, 600), people: summaryOf(people) });
    await writeState(state).catch(() => null);
    return { sent: false, reason: 'send-failed', error, people: summaryOf(people) };
  }
  people.forEach((p) => { state.notified[p.id] = { name: p.name, count: p.count, at }; });
  state.history.unshift({ at, trigger, full, ok: true, to: state.recipients.slice(), people: summaryOf(people) });
  await writeState(state);
  return { sent: true, to: state.recipients.slice(), people: summaryOf(people) };
}

function summaryOf(people) {
  return people.map((p) => ({ id: p.id, name: p.name, count: p.count }));
}

/** The same message as a draft (.eml) that opens in Outlook, ready to send. */
export async function draftEml(rows, { full = false, state: given, theme } = {}) {
  const state = given || (await readState());
  const groups = repeatGroups(rows);
  const people = full ? groups.filter((g) => g.count >= THRESHOLD) : pendingPeople(groups, state);
  if (!people.length) return null;
  const again = new Set(people.filter((p) => state.notified[p.id]).map((p) => p.id));
  const msg = await composeMessage(people, { full, again, theme });
  const MailComposer = (await import('nodemailer/lib/mail-composer/index.js')).default;
  const mail = new MailComposer({
    from: (graphConfigured() ? graphSender() : fromAddress()) || undefined,
    to: state.recipients.join(', ') || undefined,
    headers: { 'X-Unsent': '1' },
    ...msg,
  });
  const raw = await new Promise((resolve, reject) => mail.compile().build((e, b) => (e ? reject(e) : resolve(b))));
  return { raw, people: summaryOf(people), subject: msg.subject };
}
