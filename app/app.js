/* MBL HSE phone app. View only: reads the same published data as the dashboard. */
(function(){
'use strict';

/* ---------- small helpers ---------- */
var $ = function(s, r){ return (r || document).querySelector(s); };
var esc = function(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
var ic = function(n){ return '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + (window.ICONS[n] || '') + '</svg>'; };
var fmt = function(n){ return Number(n || 0).toLocaleString('en-US', {maximumFractionDigits: 1}); };
var txt = function(v){ var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); return /^(n\/?a|null|undefined|-+)$/i.test(s) ? '' : s; };
var pl = function(n, one, many){ return fmt(n) + ' ' + (n === 1 ? one : (many || one + 's')); };
var MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
var pad = function(n){ return ('0' + n).slice(-2); };
var iso = function(d){ return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
var today = function(){ return iso(new Date()); };
var addDays = function(k, n){ var p = k.split('-'); return iso(new Date(+p[0], +p[1] - 1, +p[2] + n)); };
var daysTo = function(k){ var a = k.split('-'), b = today().split('-'); return Math.round((Date.UTC(+a[0], a[1] - 1, +a[2]) - Date.UTC(+b[0], b[1] - 1, +b[2])) / 864e5); };
function dk(raw){ // same rules as the dashboard's mblParseDateKey
  var s = String(raw == null ? '' : raw).trim(), m;
  if((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m[1] + '-' + m[2] + '-' + m[3];
  if((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/))){
    var d = pad(m[1]), mo = pad(m[2]);
    if(+mo > 12 && +d <= 12){ var t = d; d = mo; mo = t; }
    if(+mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31) return m[3] + '-' + mo + '-' + d;
  }
  if(/^\d+(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) return new Date(Date.UTC(1899, 11, 30 + Math.floor(+s))).toISOString().slice(0, 10);
  return '';
}
var dShow = function(k, noYear){ if(!k) return ''; var p = k.split('-'); return (+p[2]) + ' ' + MON[p[1] - 1] + (noYear ? '' : ' ' + p[0]); };
var mShow = function(m, y){ var p = m.split('-'); return MON[p[1] - 1] + (y ? ' ' + p[0] : ''); };
var num = function(v){ var n = Number(v); return isFinite(n) ? n : 0; };
var nm = function(v){ var s = txt(v); return s.length > 4 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s\-.'])([a-z])/g, function(m, a, b){ return a + b.toUpperCase(); }) : s; }; // names typed in capitals
function count(rows, get){
  var m = {};
  rows.forEach(function(r){ var k = String(get(r) == null ? '' : get(r)).trim(); if(k && k !== 'N/A') m[k] = (m[k] || 0) + 1; });
  return m;
}
var col = function(c){ return function(r){ return r[c]; }; };
var top = function(m){ return Object.keys(m).map(function(k){ return [k, m[k]]; }).sort(function(a, b){ return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }); };
var rowsOf = function(k){ return (D && D.appData && D.appData[k] && D.appData[k].rows) || []; };
var totalOf = function(k){ var d = D && D.appData && D.appData[k]; return d ? (d.total_rows == null ? (d.rows || []).length : d.total_rows) : 0; };

/* One spelling per building, only for grouping and filtering */
var PLOTS = ['Shin Young', 'Bentler', 'Jvis', 'Fangxin', 'Lear'];
var MHCOL = {'Shin Young': 'SY MH', 'Bentler': 'BT MH', 'Jvis': 'JV MH', 'Fangxin': 'FX MH', 'Lear': 'LR MH'};
function plots(v){
  var s = String(v == null ? '' : v).toLowerCase().replace(/[^a-z]/g, ''), o = [];
  if(/sh?ing?young/.test(s)) o.push('Shin Young');
  if(/bent[e]?ler/.test(s)) o.push('Bentler');
  if(/ja?vis/.test(s)) o.push('Jvis');
  if(/fangxin/.test(s)) o.push('Fangxin');
  if(/lear/.test(s)) o.push('Lear');
  return o;
}
var plotOf = function(v){ var p = plots(v); return p.length ? p.join(', ') : txt(v); };
var atPlot = function(v, p){ return !p || plots(v).indexOf(p) >= 0; };

/* ---------- data: phone copy first, then the live one ---------- */
var D = null, META = {}, PH = {}, INC = null, offline = false, busy = false, loadedMB = 0;
var DBN = 'MBL_HSE_APP_V1', dbp = null;
function db(){
  return dbp || (dbp = new Promise(function(ok, no){
    var q = indexedDB.open(DBN, 1);
    q.onupgradeneeded = function(){ q.result.createObjectStore('kv'); };
    q.onsuccess = function(){ ok(q.result); }; q.onerror = function(){ no(q.error); };
  }));
}
function get(k){ return db().then(function(d){ return new Promise(function(ok){ var q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = function(){ ok(q.result); }; q.onerror = function(){ ok(null); }; }); }).catch(function(){ return null; }); }
function put(o){ return db().then(function(d){ return new Promise(function(ok){ var t = d.transaction('kv', 'readwrite'), s = t.objectStore('kv'); Object.keys(o).forEach(function(k){ s.put(o[k], k); }); t.oncomplete = t.onerror = t.onabort = ok; }); }).catch(function(){}); }

// The app follows the theme the admin publishes. A theme picked on this phone
// holds only until the published theme changes, so the dashboard always wins.
var THEMES = [['corporate', 'Corporate Blue'], ['command', 'Command Center'], ['greyorange', 'Enterprise Grey Orange'], ['dashgreen', 'Dash Green'], ['olivedash', 'Olive Dash']];
function known(k){ return THEMES.some(function(t){ return t[0] === k; }) ? k : 'corporate'; }
function picked(pub){
  var p = []; try{ p = (localStorage.getItem('MBL_APP_PICK') || '').split('@'); }catch(e){}
  if(p.length !== 2) return '';
  if(p[1] !== known(pub)){ pick(''); return ''; }
  return known(p[0]);
}
function pick(k, pub){ try{ if(k) localStorage.setItem('MBL_APP_PICK', k + '@' + known(pub)); else localStorage.removeItem('MBL_APP_PICK'); }catch(e){} }
function themeName(k){ return (THEMES.filter(function(t){ return t[0] === k; })[0] || THEMES[0])[1]; }
function setTheme(k){
  var was = document.body.getAttribute('data-theme');
  k = picked(k) || known(k);
  document.body.setAttribute('data-theme', k);
  try{ localStorage.setItem('MBL_APP_THEME', k); }catch(e){}
  $('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--top').trim();
  if(was !== k) try{ history.replaceState(history.state, '', location.href); }catch(e){} // lets the Android app recolour the bars around the page
}
function adopt(core, photos, meta){
  D = core; PH = photos || {}; META = meta || {}; cache = {}; blobs = {};
  setTheme(D.theme);
}
function readBody(res){
  if(!res.body || !res.body.getReader) return res.text();
  var rd = res.body.getReader(), dec = new TextDecoder(), out = [], n = 0;
  return (function next(){
    return rd.read().then(function(x){
      if(x.done){ out.push(dec.decode()); return out.join(''); }
      n += x.value.length; loadedMB = n / 1048576; out.push(dec.decode(x.value, {stream: true}));
      var p = $('#prog'); if(p) p.textContent = loadedMB.toFixed(1) + ' MB received';
      return next();
    });
  })();
}
// Small check for something new, made on opening, on coming back and every minute
var asked = 0;
function check(){
  if(busy || Date.now() - asked < 2000) return Promise.resolve();
  asked = Date.now();
  return fetch('/api/data?part=stamp', {cache: 'no-store'}).then(function(r){ if(!r.ok) throw new Error('http ' + r.status); return r.json(); }).then(function(j){
    if(!j.ok || !j.updatedAt) throw new Error('no stamp');
    if(META.updatedAt && j.updatedAt <= META.updatedAt){ META.checkedAt = Date.now(); if(offline){ offline = false; draw(true); } return; }
    if(D && j.theme && j.theme !== D.theme){ D.theme = j.theme; setTheme(j.theme); if($('#themes')) $('#themes').innerHTML = themeCard(); }
    return refresh(false, j.updatedAt);
  }).catch(function(){ return refresh(); });
}
function refresh(force, want){
  if(busy) return Promise.resolve();
  busy = true;
  var had = META.updatedAt, v = want || had;
  return fetch('/api/data' + (force ? '?t=' + Date.now() : (v ? '?v=' + encodeURIComponent(v) : '')), {cache: 'no-store'})
    .then(function(r){ if(!r.ok) throw new Error('http ' + r.status); return readBody(r); })
    .then(function(t){
      var j = JSON.parse(t);
      if(!j.ok || !j.data || !j.data.appData) throw new Error('empty');
      offline = false; busy = false;
      META.checkedAt = Date.now();
      if(D && had && j.updatedAt && j.updatedAt <= had){ put({meta: META}); if(force) note('You have the latest data'); draw(true); return; }
      var core = j.data, photos = {hse: core.hsePhotos || {}, med: core.medicalPhotos || {}, gp: core.goodPracticePhotos || {}};
      delete core.hsePhotos; delete core.medicalPhotos; delete core.goodPracticePhotos; delete core.incidentPhotos;
      adopt(core, photos, {updatedAt: j.updatedAt || core.updatedAt, checkedAt: Date.now()});
      put({core: core, photos: photos, meta: META});
      if(had) note('New data loaded');
      draw(true);
    })
    .catch(function(e){
      busy = false; offline = true;
      if(D){ if(force) note('Could not reach the server. Showing the copy saved on this phone.'); draw(true); }
      else drawFail(e);
    });
}
function incPhotos(){ // about 8 MB, so only when an incident is opened, then kept on the phone
  var stamp = (D && D.incidentPhotosStamp) || '';
  if(INC && INC.stamp === stamp) return Promise.resolve(INC.photos);
  return get('inc').then(function(s){
    if(s && s.stamp === stamp){ INC = s; return s.photos; }
    return fetch('/api/data?part=incidentPhotos&have=' + encodeURIComponent((s && s.stamp) || '') + '&v=' + encodeURIComponent(stamp), {cache: 'no-store'})
      .then(function(r){ if(!r.ok) throw 0; return r.json(); })
      .then(function(j){
        if(j.unchanged && s){ INC = s; return s.photos; }
        if(!j.ok || !j.data) throw 0;
        INC = {stamp: j.data.stamp || stamp, photos: j.data.photos || {}}; put({inc: INC}); return INC.photos;
      })
      .catch(function(){ if(s){ return s.photos; } throw 0; });
  });
}
function incKey(r, i){
  if(r['Record ID']) return 'inc_' + String(r['Record ID']);
  return 'inc_' + (String(r['Event Date'] || '') + '_' + String(r['Event Time'] || '') + '_' + String(r['Reported By'] || '') + '_' + i).replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 80);
}

/* ---------- calculations, matched to the dashboard ---------- */
var cache = {}, blobs = {};
var memo = function(k, f){ return k in cache ? cache[k] : (cache[k] = f()); };
var HIGH = ['Hot Work', 'Work at Height', 'Excavation', 'Lifting Operation', 'Critical Lifting', 'LOTO / Tag Out', 'Dig Permit', 'Piling & Foundation'];
var PRE = 'Pre-Mitigation\nRating', POST = 'Post-Mitigation\nRating';
function equipState(r){
  var n = ['Driving License End Date', 'Operator TUV Date', 'Equipment TUV Date', 'Insurance Date'].map(function(c){ return dk(r[c]); }).filter(Boolean);
  if(!n.length) return 'Unknown';
  n.sort(); var d = daysTo(n[0]);
  return d < 0 ? 'Expired' : d <= 30 ? 'Expiring' : 'Valid';
}
var equipFirst = function(r){ return ['Driving License End Date', 'Operator TUV Date', 'Equipment TUV Date', 'Insurance Date'].map(function(c){ return dk(r[c]); }).filter(Boolean).sort()[0] || ''; };
var badId = /^(not\s*mentioned|n\/?a|nil|none|-|0)$/i;
var recvId = function(r){ var s = String(r["RECIEVER's ID"] == null ? '' : r["RECIEVER's ID"]).trim(); return !s || badId.test(s) ? '' : s; };
function repeats(){
  return memo('repeats', function(){
    var g = {};
    rowsOf('violations').forEach(function(r, i){ var id = recvId(r); if(id) (g[id] = g[id] || []).push(i); });
    return Object.keys(g).filter(function(k){ return g[k].length >= 2; }).map(function(k){ return {id: k, idx: g[k], n: g[k].length}; })
      .sort(function(a, b){ return b.n - a.n || (a.id < b.id ? -1 : 1); });
  });
}
function people(rows){
  var seen = {}, n = 0;
  rows.forEach(function(r){ var id = String(r['ID/Iqama'] == null ? '' : r['ID/Iqama']).trim().toLowerCase(); if(!id || /^(n\/?a|-+)$/.test(id)){ n++; return; } if(!seen[id]){ seen[id] = 1; n++; } });
  return n;
}
var hours = function(rows){ return rows.reduce(function(t, r){ return t + (parseFloat(r['Training Hours']) || 0); }, 0); };
var riskScore = function(r){
  var s = 1, sev = String(r['Severity'] || '').toLowerCase(), pot = String(r['Potential Severity'] || '').toLowerCase(), cat = String(r['Incident Category'] || r['Event Type'] || '').toLowerCase();
  if(/fatal|critical|catastrophic/.test(sev) || /fatal|critical/.test(pot)) s = 5; else if(/high|major|serious/.test(sev) || /high|major/.test(pot)) s = 4;
  else if(/medium|moderate/.test(sev) || /medium/.test(pot)) s = 3; else if(/low|minor/.test(sev)) s = 2;
  if(/yes|y|true|1/.test(String(r['High Potential?'] || '').toLowerCase())) s = Math.max(s, 4);
  if(/fire|collapse|electroc|fall from|explosion|fatality/.test(cat)) s = Math.max(s, 4);
  var n = parseInt(r['No. Injured'], 10); if(n >= 1) s = Math.max(s, 3); if(n >= 3) s = Math.max(s, 4);
  return s;
};
function isMbl(c){ c = String(c || '').trim(); return /^MBL$/i.test(c) || (/^MBL[\s\-]/i.test(c) && !/logistic|construction|contractor/i.test(c)); }
function performers(){
  return memo('perf', function(){
    var team = D.hseTeam || [], norm = function(s){ return String(s || '').replace(/\s+/g, ' ').trim(); };
    var mbl = team.filter(function(m){ return isMbl(m.Company); }), o = {}, order = [];
    (mbl.length ? mbl : team).forEach(function(m){ var n = norm(m.Name); if(n.length < 2 || n === 'N/A' || o[n]) return; o[n] = {name: n, v: 0, o: 0, g: 0, d: 0, i: 0, a: 0, h: 0, hits: 1}; order.push(o[n]); });
    var by = {}; order.forEach(function(x){ (by[x.name.toLowerCase()] = by[x.name.toLowerCase()] || []).push(x); });
    var bump = function(name, k){ (by[norm(name).toLowerCase()] || []).forEach(function(x){ x[k]++; if(k !== 'g' && x.name === norm(name)) x.hits++; }); };
    rowsOf('violations').forEach(function(r){ bump(r['ISSUER'], 'v'); });
    rowsOf('observations').forEach(function(r){ bump(r['Observation Taken By'], 'o'); if(/good\s*practice/i.test([r['Type Of Observation'], r['Classification of Hazard'], r['Potential Consequences']].join(' '))) bump(r['Observation Taken By'], 'g'); });
    rowsOf('incidents').forEach(function(r){ bump(r['Reported By'], 'i'); bump(r['Action Owner'], 'a'); });
    rowsOf('drills').forEach(function(r){ bump(r['Responsible Person'], 'd'); });
    rowsOf('hira').forEach(function(r){ bump(r['Responsible Person'], 'h'); });
    (D.goodPracticeGallery || []).forEach(function(g){ (g.pictures || []).forEach(function(p){ bump(p.recordedBy, 'g'); }); });
    order.forEach(function(x){ x.score = Math.round((x.v + x.o + x.i + x.a + x.d + x.h + x.g) + x.g * 2 + x.o * 1.5 + x.v * 1.2 + x.d * 1.3); });
    return order.filter(function(x){ return x.score > 0; }).sort(function(a, b){ return b.score - a.score || b.hits - a.hits || a.name.localeCompare(b.name); });
  });
}
function scorecards(){
  return memo('cards', function(){
    var m = {}, add = function(n, k){ n = String(n || '').trim(); if(!n || n === '-' || n === 'N/A') return; (m[n] = m[n] || {name: n, v: 0, o: 0, i: 0, n: 0, g: 0})[k]++; };
    rowsOf('violations').forEach(function(r){ add(r['COMPANY'], 'v'); });
    rowsOf('observations').forEach(function(r){ var c = r['Observation belongs to which company?']; add(c, 'o'); if(/good\s*practice/i.test(String(r['Type Of Observation'] || ''))) add(c, 'g'); });
    rowsOf('incidents').forEach(function(r){ add(r['Company'], 'i'); });
    rowsOf('induction').forEach(function(r){ add(r['Company'], 'n'); });
    return Object.keys(m).map(function(k){ var x = m[k]; x.score = x.g * 3 + x.o + x.n * .5 - x.v * 2 - x.i * 4; return x; }).sort(function(a, b){ return b.score - a.score; });
  });
}

/* ---------- registers ---------- */
var sevTone = function(v){ v = String(v || '').toLowerCase(); return /critical|high|expired/.test(v) ? 'neg' : /medium|alert|expiring|open|progress/.test(v) ? 'warn' : /closed|complete|valid|low|good/.test(v) ? 'pos' : ''; };
var obsTone = function(t){ return /good/i.test(t) ? 'pos' : /near|act/i.test(t) ? 'neg' : 'warn'; };
var CO = 'Corrective Action  /  Immediate Action Taken';
var REG = {
  observations: {name: 'Observations', one: 'observation', icon: 'eye', date: 'Timestamp', plot: 'Area/Building',
    f: {type: ['Type', col('Type Of Observation')], plot: ['Building', null], co: ['Company', col('Observation belongs to which company?')], haz: ['Hazard', col('Classification of Hazard')], by: ['Observer', col('Observation Taken By')], con: ['Consequence', col('Potential Consequences')]},
    card: function(r){ return {t: txt(r['Classification of Hazard']) || 'Observation', tag: r['Type Of Observation'], tone: obsTone(r['Type Of Observation']), p: r['Short Description of Observation'], m: [r['Observation belongs to which company?'], plotOf(r['Area/Building'])]}; },
    wide: ['Short Description of Observation', CO], hide: ['Image before', 'Image After'],
    label: {'Observation belongs to which company?': 'Company', 'Short Description of Observation': 'What was seen', 'Type Of Observation': 'Type', 'Classification of Hazard': 'Hazard', 'Area/Building': 'Building', 'Observation Taken By': 'Observer', 'Timestamp': 'Recorded'},
    sum: function(rows){ var t = count(rows, col('Type Of Observation'));
      return figs([['Total observations', fmt(rows.length), monthNote(rows, 'Timestamp')], ['Unsafe conditions', fmt(t['Unsafe Condition'] || 0), share(t['Unsafe Condition'], rows.length), L('observations', {type: 'Unsafe Condition'})], ['Unsafe acts', fmt(t['Unsafe Act'] || 0), share(t['Unsafe Act'], rows.length), L('observations', {type: 'Unsafe Act'})], ['Good practices', fmt(t['Good Practice'] || 0), share(t['Good Practice'], rows.length), L('observations', {type: 'Good Practice'})]])
        + months('Observations by month', rows, 'Timestamp') + bars('By hazard', 'observations', 'haz', rows) + bars('By company', 'observations', 'co', rows) + bars('By building', 'observations', 'plot', rows) + bars('By observer', 'observations', 'by', rows); }},
  violations: {name: 'Violations', one: 'violation', icon: 'octagon-alert', date: 'ISSUING DATE', plot: 'LOCATION / ZONE',
    f: {cat: ['Category', col('VIOLATION CATEGORY')], plot: ['Building', null], co: ['Company', col('COMPANY')], by: ['Issued by', col('ISSUER')], act: ['Action taken', function(r){ return txt(r['ACTION TAKEN']); }]},
    card: function(r){ return {t: txt(r['VIOLATION CATEGORY']) || 'Violation', tag: txt(r['ACTION TAKEN']), tone: /suspend|3rd|disciplin/i.test(r['ACTION TAKEN']) ? 'neg' : 'warn', p: r['DESCRIPTION'], m: [r['RECIEVER'], r['COMPANY'], plotOf(r['LOCATION / ZONE'])]}; },
    wide: ['DESCRIPTION'], person: "RECIEVER's ID",
    label: {'LOCATION / ZONE': 'Location', 'ISSUER': 'Issued by', 'ISSUER POSITION': 'Issuer position', 'RECIEVER': 'Issued to', "RECIEVER's ID": 'ID number', 'RECIVER POSITION': 'Position', 'VIOLATION CATEGORY': 'Category', 'DESCRIPTION': 'What happened', 'ACTION TAKEN': 'Action taken', 'ISSUING DATE': 'Date', 'COMPANY': 'Company', 'PROJECT': 'Project'},
    sum: function(rows){ var c = top(count(rows, col('VIOLATION CATEGORY')))[0], o = top(count(rows, col('COMPANY')))[0], rp = repeats(), three = rp.filter(function(x){ return x.n >= 3; }).length;
      return figs([['Total violations', fmt(rows.length), monthNote(rows, 'ISSUING DATE')], ['Repeat violators', fmt(three), '3 or more, ' + (rp.length - three) + ' more with 2', '#/repeat'], ['Most common', c ? c[0] : 'None', c ? pl(c[1], 'violation') : '', c && L('violations', {cat: c[0]}), 1], ['Most from', o ? o[0] : 'None', o ? pl(o[1], 'violation') : '', o && L('violations', {co: o[0]}), 1]])
        + months('Violations by month', rows, 'ISSUING DATE') + bars('By category', 'violations', 'cat', rows) + bars('By company', 'violations', 'co', rows) + bars('By building', 'violations', 'plot', rows) + bars('Issued by', 'violations', 'by', rows); }},
  incidents: {name: 'Incidents', one: 'incident', icon: 'siren', date: 'Event Date', plot: 'Building / Area',
    f: {st: ['Status', col('Status')], cat: ['Category', col('Incident Category')], plot: ['Building', null], co: ['Company', col('Company')], sev: ['Severity', col('Severity')], sh: ['Shift', col('Shift')]},
    card: function(r){ return {t: txt(r['Incident Category']) || txt(r['Event Type']) || 'Incident', tag: r['Status'], tone: sevTone(r['Status']), p: r['Description / What Happened'], m: [r['Company'], plotOf(r['Building / Area']), r['Severity'] && r['Severity'] + ' severity']}; },
    wide: ['Description / What Happened', 'Immediate Action Taken', 'Immediate Cause', 'Root Cause', 'Corrective / Preventive Action', 'Remarks'], hide: ['Attachments / Photo Ref.', 'Month'],
    label: {'Description / What Happened': 'What happened', 'Building / Area': 'Building', 'Event Date': 'Date', 'Event Time': 'Time', 'LTI?': 'Lost-time injury', 'High Potential?': 'High potential'},
    sum: function(rows){ var s = count(rows, col('Status')), lti = rows.filter(function(r){ return /^y/i.test(String(r['LTI?'] || '')); }).length, inj = rows.reduce(function(t, r){ return t + num(r['No. Injured']); }, 0), open = rows.length - (s['Closed'] || 0);
      return figs([['Total incidents', fmt(rows.length), monthNote(rows, 'Event Date')], ['Still open', fmt(open), pl(s['Closed'] || 0, 'closed', 'closed'), open && s['Open'] === open ? L('incidents', {st: 'Open'}) : ''], ['Lost-time injuries', fmt(lti), 'Marked LTI in the tracker'], ['People injured', fmt(inj), 'All injury types']])
        + months('Incidents by month', rows, 'Event Date') + bars('By category', 'incidents', 'cat', rows) + bars('By building', 'incidents', 'plot', rows) + bars('By company', 'incidents', 'co', rows) + bars('By severity', 'incidents', 'sev', rows); }},
  ptw: {name: 'Permits to work', one: 'permit', icon: 'file-check', date: 'Request Date', plot: 'Building',
    f: {st: ['Status', col('Status')], type: ['Permit type', col('Type of Permit')], plot: ['Building', null], co: ['Company', col('Company')], sh: ['Shift', col('Shift')]},
    card: function(r){ return {t: txt(r['Permit Number']) || 'Permit', tag: r['Status'], tone: sevTone(r['Status']), p: r['Description'], m: [r['Type of Permit'], r['Company'], plotOf(r['Building']), r['Shift']]}; },
    wide: ['Description', 'Remarks'], hide: ['Month', 'Week', 'Weekday'], label: {'Type of Permit': 'Permit type'},
    sum: function(rows){ var s = count(rows, col('Status')), t = count(rows, col('Type of Permit')), h = HIGH.reduce(function(a, k){ return a + (t[k] || 0); }, 0), n = count(rows, col('Shift'))['Night'] || 0, cl = s['Closed'] || 0;
      return figs([['Total permits', fmt(rows.length), monthNote(rows, 'Request Date')], ['Open', fmt(s['Open'] || 0), oldestOpen(rows), L('ptw', {st: 'Open'})], ['Closure rate', (rows.length ? Math.round(cl / rows.length * 1000) / 10 : 0).toFixed(1) + '%', fmt(cl) + ' closed', L('ptw', {st: 'Closed'})], ['High-risk permits', fmt(h), share(h, rows.length)], ['Night shift', fmt(n), share(n, rows.length), L('ptw', {sh: 'Night'})], ['Cancelled', fmt(s['Cancelled'] || 0), share(s['Cancelled'], rows.length), s['Cancelled'] && L('ptw', {st: 'Cancelled'})]])
        + months('Permits by month', rows, 'Request Date') + bars('By permit type', 'ptw', 'type', rows) + bars('By building', 'ptw', 'plot', rows) + bars('By company', 'ptw', 'co', rows); }},
  equipment: {name: 'Equipment', one: 'item', icon: 'truck', plot: 'Location', sort: function(a, b){ var x = equipFirst(a.r) || '9999', y = equipFirst(b.r) || '9999'; return x < y ? -1 : x > y ? 1 : a.i - b.i; },
    f: {st: ['Certificates', equipState], type: ['Equipment type', col('Equipment Type')], co: ['Company', col('Company Name')], cat: ['Category', col('Category')]},
    card: function(r){ var s = equipState(r), k = equipFirst(r), d = k && daysTo(k); return {t: txt(r['Equipment Type']) || 'Equipment', tag: s, tone: sevTone(s), p: [txt(r['Equipment Code']), txt(r['Brand/Model']), txt(r['Plate No.'])].filter(Boolean).join(', '), m: [r['Company Name'], k ? (d < 0 ? 'Expired ' + dShow(k) : 'First expiry ' + dShow(k)) : 'No expiry dates recorded'], nodate: 1}; },
    hide: ['Compliance Status', 'Days License', 'Days Operator TUV', 'Days Equipment TUV', 'Days Insurance', 'Critical Expiry Date'], label: {'Driving License End Date': 'Driving licence until', 'Operator TUV Date': 'Operator TUV until', 'Equipment TUV Date': 'Equipment TUV until', 'Insurance Date': 'Insurance until', 'Company Name': 'Company', 'MNF Year': 'Year made'},
    sum: function(rows){ var s = count(rows, equipState), g = function(k, n, sub){ return [n, fmt(s[k] || 0), sub, s[k] && L('equipment', {st: k})]; };
      return figs([['Total equipment', fmt(rows.length), pl(Object.keys(count(rows, col('Equipment Type'))).length, 'type')], g('Expired', 'Expired', 'At least one certificate'), g('Expiring', 'Expiring soon', 'Within 30 days'), g('Valid', 'Valid', 'More than 30 days left')])
        + split('Certificate status', [['Valid', s.Valid, 'pos'], ['Expiring in 30 days', s.Expiring, 'warn'], ['Expired', s.Expired, 'neg'], ['No dates recorded', s.Unknown, 't2']], ['Valid', 'Expiring', 'Expired', 'Unknown'].map(function(k){ return L('equipment', {st: k}); })) + bars('By equipment type', 'equipment', 'type', rows) + bars('By company', 'equipment', 'co', rows); }},
  drills: {name: 'Drills and campaigns', one: 'activity', many: 'activities', icon: 'list-checks', date: 'Planned Date', plot: 'Building',
    f: {cat: ['Category', col('Category')], st: ['Status', col('Status')], plot: ['Building', null], by: ['Responsible', col('Responsible Person')]},
    card: function(r){ return {t: txt(r['HSE Topic']) || txt(r['Category']) || 'Activity', tag: r['Status'], tone: sevTone(r['Status']), p: r['Findings / Observations'], m: [r['Category'], plotOf(r['Building']), num(r['Actual Participants']) ? pl(num(r['Actual Participants']), 'participant') : '']}; },
    wide: ['HSE Topic', 'Findings / Observations', 'Corrective / Preventive Action'], pct: ['Attendance %'],
    sum: function(rows){ var s = count(rows, col('Status')), c = count(rows, col('Category')), done = s['Completed'] || 0, part = rows.reduce(function(t, r){ return t + num(r['Actual Participants']); }, 0), od = drillsLate(rows).length;
      return figs([['Total activities', fmt(rows.length), fmt(done) + ' completed'], ['Completion rate', (rows.length ? Math.round(done / rows.length * 1000) / 10 : 0) + '%', od ? fmt(od) + ' overdue' : 'None overdue'], ['HSE drills', fmt(c['Drill'] || 0), '', L('drills', {cat: 'Drill'})], ['Campaigns', fmt(c['Campaign'] || 0), '', L('drills', {cat: 'Campaign'})], ['Participants', fmt(part), 'Across all activities'], ['Buildings covered', fmt(Object.keys(count(rows, col('Building'))).length), '']])
        + months('Activities by planned month', rows, 'Planned Date') + bars('By building', 'drills', 'plot', rows) + bars('By responsible person', 'drills', 'by', rows); }},
  hira: {name: 'Risk assessment', one: 'hazard', icon: 'triangle-alert', sort: function(a, b){ return num(b.r['Pre-Mitigation\nRisk (LxS)']) - num(a.r['Pre-Mitigation\nRisk (LxS)']) || a.i - b.i; },
    f: {pre: ['Before controls', col(PRE)], post: ['After controls', col(POST)], act: ['Activity', col('Activity / Phase')], l: ['Likelihood', col('Pre-Mitigation\nLikelihood (L)')], s: ['Severity', col('Pre-Mitigation\nSeverity (S)')]},
    card: function(r){ return {t: txt(r['Hazard Description']) || 'Hazard', tag: r[PRE], tone: sevTone(r[PRE]), p: r['Potential Consequence'], m: [r['Activity / Phase'], r[POST] && 'After controls: ' + r[POST]], nodate: 1}; },
    wide: ['Hazard Description', 'Potential Consequence', 'Control Measures (Hierarchy of Controls)', 'Monitoring Method'], label: {'Control Measures (Hierarchy of Controls)': 'Control measures', 'Item No.': 'Item'},
    sum: function(rows){ var c = count(rows, col(PRE)), p = count(rows, col(POST));
      return figs([['Hazards assessed', fmt(rows.length), pl(Object.keys(count(rows, col('Activity / Phase'))).length, 'activity', 'activities')], ['Critical', fmt(c['Critical'] || 0), fmt(p['Critical'] || 0) + ' after controls', L('hira', {pre: 'Critical'})], ['High', fmt(c['High'] || 0), fmt(p['High'] || 0) + ' after controls', L('hira', {pre: 'High'})], ['Medium', fmt(c['Medium'] || 0), fmt(p['Medium'] || 0) + ' after controls', c['Medium'] && L('hira', {pre: 'Medium'})]])
        + matrix(rows) + bars('By activity', 'hira', 'act', rows); }},
  training: {name: 'Training', one: 'attendance', icon: 'graduation-cap', date: 'Date', plot: 'Building/Area', base: '#/people/training', person: 'ID/Iqama',
    f: {topic: ['Topic', col('Training Topic')], co: ['Company', col('Company')], plot: ['Building', null], by: ['Instructor', col('Instructor Name')], prof: ['Profession', col('Profession')]},
    card: function(r){ return {t: nm(r['Employee Name']) || 'Name not recorded', tag: num(r['Training Hours']) ? pl(num(r['Training Hours']), 'hour') : '', p: r['Training Topic'], m: [r['Company'], plotOf(r['Building/Area'])]}; },
    wide: ['Training Topic'], label: {'ID/Iqama': 'ID number', 'Building/Area': 'Building', 'Training Topic': 'Topic', 'Instructor Name': 'Instructor', 'Training Hours': 'Hours', 'S/No': 'Entry'},
    sum: function(rows){ var p = periods(rows), real = rows.filter(function(r){ return String(r['Employee Name'] || '').trim() || String(r['ID/Iqama'] || '').trim(); });
      return figs([['Training hours', fmt(hours(rows)), pl(real.length, 'attendance')], ['Hours this month', fmt(hours(p.m)), fmt(hours(p.pm)) + ' in ' + mShow(p.pk)], ['People trained', fmt(people(real)), 'Counted by ID number'], ['Topics', fmt(Object.keys(count(rows, col('Training Topic'))).length), pl(Object.keys(count(rows, function(r){ return txt(r['Company']); })).length, 'company', 'companies')]])
        + months('Training hours by month', rows, 'Date', function(r){ return parseFloat(r['Training Hours']) || 0; }) + bars('Attendances by topic', 'training', 'topic', rows) + bars('Attendances by company', 'training', 'co', rows) + bars('Attendances by building', 'training', 'plot', rows) + bars('Attendances by instructor', 'training', 'by', rows); }},
  induction: {name: 'Induction', one: 'induction', icon: 'user-check', date: 'Date', base: '#/people/induction', person: 'ID/Iqama',
    f: {co: ['Company', col('Company')], tr: ['Trade group', col('Trade Group')], pos: ['Position', col('Position')], nat: ['Nationality', col('Nationality')]},
    card: function(r){ return {t: nm(r['Employee Name']) || 'Name not recorded', tag: '', p: txt(r['Position']) || txt(r['Trade Group']), m: [r['Company'], r['Nationality']]}; },
    label: {'ID/Iqama': 'ID number', 'S/No': 'Entry', 'Training Topic': 'Topic'}, wide: ['Training Topic'],
    sum: function(rows){ var p = periods(rows), n = people(rows);
      return figs([['Total inductions', fmt(rows.length), fmt(rows.length - n) + ' repeat entries'], ['People inducted', fmt(n), 'Counted by ID number'], ['This month', fmt(p.m.length), fmt(p.pm.length) + ' in ' + mShow(p.pk)], ['Last 7 days', fmt(p.w.length), pl(Object.keys(count(rows, function(r){ return txt(r['Company']); })).length, 'company', 'companies') + ' in total']])
        + months('Inductions by month', rows, 'Date') + bars('By company', 'induction', 'co', rows) + bars('By trade group', 'induction', 'tr', rows) + bars('By nationality', 'induction', 'nat', rows); }}
};
Object.keys(REG).forEach(function(k){ var R = REG[k]; R.key = k; if(R.f.plot) R.f.plot[1] = function(r){ return plotOf(r[R.plot]); }; });
var base = function(k){ return REG[k].base || '#/r/' + k; };
function L(k, f){ return base(k) + '?v=list' + Object.keys(f || {}).map(function(x){ return '&' + x + '=' + encodeURIComponent(String(f[x]).trim()); }).join(''); }
var share = function(n, t){ return t ? Math.round((n || 0) / t * 100) + '% of total' : ''; };
function monthNote(rows, c){ var m = today().slice(0, 7), n = 0, t = today(); rows.forEach(function(r){ var k = dk(r[c]); if(k.slice(0, 7) === m && k <= t) n++; }); return n ? fmt(n) + ' in ' + mShow(m) : 'None yet in ' + mShow(m); }
function oldestOpen(rows){ var k = ''; rows.forEach(function(r){ if(r['Status'] === 'Open'){ var d = dk(r['Request Date']); if(d && (!k || d < k)) k = d; } }); return k ? 'Oldest from ' + dShow(k) : ''; }
function drillsLate(rows){ var t = today(); return rows.filter(function(r){ var s = String(r['Status'] || ''); if(s === 'Completed' || s === 'Cancelled') return false; var k = dk(r['Planned Date']); return k && k < t; }); }
function periods(rows){
  var t = today(), m = t.slice(0, 7), p = m.split('-'), pk = iso(new Date(+p[0], +p[1] - 2, 1)).slice(0, 7), w = addDays(t, -6), o = {m: [], pm: [], w: [], pk: pk};
  rows.forEach(function(r){ var k = dk(r['Date']); if(!k || k > t) return; if(k.slice(0, 7) === m) o.m.push(r); else if(k.slice(0, 7) === pk) o.pm.push(r); if(k >= w) o.w.push(r); });
  return o;
}

/* manhours by year: each year, the latest month, and the project so far (b = one building) */
function mhSum(rows, b){
  var o = {mh: 0, ot: 0, mp: 0, days: 0, peak: 0, pk: '', b: {}};
  PLOTS.forEach(function(p){ o.b[p] = 0; });
  rows.forEach(function(r){ var n = num(b ? r[b + ' MP'] : r['Total MP']); o.mh += num(b ? r[MHCOL[b]] : r['Total MH']); o.ot += num(r['OT MH']); o.mp += n; if(n) o.days++; if(n > o.peak){ o.peak = n; o.pk = dk(r['Date']); } PLOTS.forEach(function(p){ o.b[p] += num(r[MHCOL[p]]); }); });
  o.avg = o.days ? o.mp / o.days : 0;
  return o;
}
function mhPeriods(rows, b){
  var by = {}, mon = {}, now = +today().slice(0, 4), ys, last, m;
  rows.forEach(function(r){ var k = dk(r['Date']); if(!k) return; (by[k.slice(0, 4)] = by[k.slice(0, 4)] || []).push(r); (mon[k.slice(0, 7)] = mon[k.slice(0, 7)] || []).push(r); });
  ys = Object.keys(by).map(Number).sort(function(a, c){ return a - c; });
  if(ys.length && ys[ys.length - 1] === now - 1){ ys.push(now); by[now] = []; } // a new year starts at zero
  last = ys[ys.length - 1]; m = Object.keys(mon).sort().pop();
  return {all: mhSum(rows, b), years: ys.slice(-3).map(function(y){ return {y: y, sum: mhSum(by[y], b), name: y === last ? 'Year to date' : 'Full year'}; }), month: m ? {name: mShow(m).slice(0, 3) + ' ' + m.slice(0, 4), sum: mhSum(mon[m], b)} : null};
}
function yearTable(title, P, rows, foot){
  var c = P.years.map(function(y){ return [y.y, y.name, y.sum]; }).concat(P.years.length > 1 ? [['Project', 'To date', P.all]] : []), f = function(v){ return fmt(Math.round(v)); };
  return '<section class="card ch"><h3 class="ct">' + esc(title) + '</h3><table class="yt"><thead><tr><td></td>' + c.map(function(x){ return '<th scope="col">' + x[0] + '<small>' + x[1] + '</small></th>'; }).join('') + '</tr></thead><tbody>'
    + rows.map(function(r, i){ return '<tr' + (foot && i === rows.length - 1 ? ' class="tot"' : '') + '><th scope="row">' + esc(r[0]) + '</th>' + c.map(function(x){ return '<td>' + f(r[1](x[2])) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></section>';
}

/* ---------- drawn pieces ---------- */
function figs(list){
  return '<div class="figs">' + list.map(function(x){
    var a = x[3] ? 'a href="' + esc(x[3]) + '"' : 'div';
    return '<' + a + '>' + (x[5] ? '<span class="ico">' + ic(x[5]) + '</span>' : '') + '<span class="v' + (x[4] ? ' txt"' : '" data-n="' + esc(x[0]) + '"') + '>' + esc(x[1]) + '</span><span class="k">' + esc(x[0]) + '</span>' + (x[2] ? '<span class="s">' + esc(x[2]) + '</span>' : '') + (x[6] || '') + '</' + a.split(' ')[0] + '>';
  }).join('') + '</div>';
}
function mini(rows, c, sum){ // last 6 months as small bars, this month last
  var t = today(), p = t.split('-'), m = {}, ks = [], v, max;
  rows.forEach(function(r){ var k = dk(r[c]); if(k && k <= t) (m[k.slice(0, 7)] = m[k.slice(0, 7)] || []).push(r); });
  for(var i = 5; i >= 0; i--) ks.push(iso(new Date(+p[0], +p[1] - 1 - i, 1)).slice(0, 7));
  v = ks.map(function(k){ return m[k] ? (sum ? sum(m[k]) : m[k].length) : 0; }); max = Math.max.apply(null, v);
  return max ? '<span class="tr" role="img" aria-label="Last 6 months: ' + ks.map(function(k, i){ return mShow(k) + ' ' + fmt(v[i]); }).join(', ') + '">' + v.map(function(n, i){ return '<i' + (i === 5 ? ' class="now"' : '') + ' style="height:' + (n / max * 100).toFixed(0) + '%"></i>'; }).join('') + '</span>' : '';
}
var open = {};
function tally(k, x, rows){ // a record logged against two buildings counts under both
  if(x !== 'plot') return top(count(rows, function(r){ return txt(REG[k].f[x][1](r)); }));
  var m = {}; rows.forEach(function(r){ var v = r[REG[k].plot], p = plots(v); (p.length ? p : [txt(v)]).forEach(function(n){ if(n) m[n] = (m[n] || 0) + 1; }); });
  return top(m);
}
function bars(title, k, fk, rows){
  var m = tally(k, fk, rows), id = k + '.' + fk, n = open[id] ? m.length : 6;
  if(!m.length) return '';
  var max = m[0][1];
  return '<section class="card ch"><h3 class="ct">' + esc(title) + '</h3>' + m.slice(0, n).map(function(x){ var o = {}; o[fk] = x[0];
    return '<a class="hb" href="' + esc(L(k, o)) + '"><span class="l"><span>' + esc(x[0]) + '</span><b>' + fmt(x[1]) + '</b></span><i><u style="width:' + (x[1] / max * 100).toFixed(1) + '%"></u></i></a>'; }).join('')
    + (m.length > 6 ? '<button class="btn" style="width:100%;margin-top:8px" data-more="' + esc(id) + '" aria-expanded="' + !!open[id] + '">' + (open[id] ? 'Show the top 6' : 'Show all ' + m.length) + '</button>' : '') + '</section>';
}
function months(title, rows, c, val){
  var m = {}, t = today(), now = t.slice(0, 7), p = now.split('-'), ks = [];
  rows.forEach(function(r){ var k = dk(r[c]); if(k && k <= t) m[k.slice(0, 7)] = (m[k.slice(0, 7)] || 0) + (val ? val(r) : 1); });
  for(var i = 6; i >= 0; i--) ks.push(iso(new Date(+p[0], +p[1] - 1 - i, 1)).slice(0, 7));
  while(ks.length > 1 && !m[ks[0]]) ks.shift();
  if(!ks.some(function(k){ return m[k]; })) return '';
  return colChart(title, mShow(now, 1) + ' so far is highlighted', ks.map(function(k){ return [mShow(k), m[k] || 0, k === now]; }));
}
function colChart(title, sub, list){
  var max = Math.max.apply(null, list.map(function(x){ return x[1]; })) || 1;
  return '<section class="card ch"><h3 class="ct">' + esc(title) + '</h3><p class="cs">' + esc(sub) + '</p><div class="cols" role="img" aria-label="' + esc(title + ': ' + list.map(function(x){ return x[0] + ' ' + fmt(x[1]); }).join(', ')) + '">'
    + list.map(function(x){ return '<div class="' + (x[2] ? 'now' : '') + '"><b>' + fmt(x[1]) + '</b><u style="height:' + (x[1] / max * 118).toFixed(1) + 'px"></u><em>' + x[0] + '</em></div>'; }).join('') + '</div></section>';
}
function split(title, list, links){
  var t = list.reduce(function(a, x){ return a + (x[1] || 0); }, 0) || 1;
  return '<section class="card ch"><h3 class="ct">' + esc(title) + '</h3><div class="split" aria-hidden="true">' + list.map(function(x){ return x[1] ? '<i style="flex:' + x[1] + ';background:var(--' + x[2] + ')"></i>' : ''; }).join('') + '</div>'
    + list.map(function(x, i){ var a = links && x[1] ? 'a href="' + esc(links[i]) + '"' : 'div'; return '<' + a + ' class="lg"><i style="background:var(--' + x[2] + ')"></i><span>' + esc(x[0]) + '</span><b>' + fmt(x[1] || 0) + '</b><small>' + Math.round((x[1] || 0) / t * 100) + '%</small></' + a.split(' ')[0] + '>'; }).join('') + '</section>';
}
function matrix(rows){
  var m = {}, h = '';
  rows.forEach(function(r){ var k = r['Pre-Mitigation\nLikelihood (L)'] + '.' + r['Pre-Mitigation\nSeverity (S)']; m[k] = (m[k] || 0) + 1; });
  for(var l = 5; l >= 1; l--){
    h += '<span>' + l + '</span>';
    for(var s = 1; s <= 5; s++){ var n = m[l + '.' + s] || 0, x = l * s, z = x >= 16 ? 0 : x >= 10 ? 1 : x >= 5 ? 2 : 3, st = 'class="z' + z + (n ? '' : ' none') + '"';
      h += n ? '<a ' + st + ' href="' + L('hira', {l: l, s: s}) + '" aria-label="' + n + ' hazards, likelihood ' + l + ', severity ' + s + '">' + n + '</a>' : '<div ' + st + '></div>'; }
  }
  h += '<span></span>' + [1, 2, 3, 4, 5].map(function(s){ return '<span>' + s + '</span>'; }).join('');
  return '<section class="card ch"><h3 class="ct">Risk matrix before controls</h3><p class="cs">Likelihood up the side, severity along the bottom</p><div class="mx">' + h + '</div><div class="mxl">' + ['Critical', 'High', 'Medium', 'Low'].map(function(x, i){ return '<span><i class="z' + i + '"></i>' + x + '</span>'; }).join('') + '</div></section>';
}
function trend(id, title, list, unit){ // list: [key, value]; drag to read a day
  var max = Math.max.apply(null, list.map(function(x){ return x[1]; })) || 1, W = 340, H = 150, last = list[list.length - 1], n = Math.max(list.length - 1, 1);
  var pt = list.map(function(x, i){ return (i / n * W).toFixed(1) + ' ' + (H - x[1] / max * (H - 10)).toFixed(1); });
  trends[id] = {list: list, max: max, unit: unit};
  return '<section class="card ch"><h3 class="ct">' + esc(title) + '</h3><div class="rd"><span id="' + id + 'd">' + dShow(last[0]) + '</span><b id="' + id + 'v">' + fmt(last[1]) + ' ' + unit + '</b></div>'
    + '<svg class="line" data-trend="' + id + '" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(title + ', from ' + dShow(list[0][0]) + ' to ' + dShow(last[0]) + ', highest ' + fmt(max) + ' ' + unit) + '"><path d="M0 ' + H + 'L' + pt.join('L') + 'L' + W + ' ' + H + 'Z" fill="var(--soft)"/><path d="M' + pt.join('L') + '" fill="none" stroke="var(--a)" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><line id="' + id + 'x" x1="' + W + '" x2="' + W + '" y1="0" y2="' + H + '" stroke="var(--t2)" vector-effect="non-scaling-stroke"/></svg>'
    + '<div class="lg" style="border:0;padding:4px 0 0"><span class="muted">' + dShow(list[0][0], 1) + '</span><span class="muted" style="text-align:right">' + dShow(last[0], 1) + '</span></div><p class="cs">Slide your finger along the chart to read a day.</p></section>';
}
var trends = {};
var row = function(href, icon, t1, t2, n, tone, tag){ return '<a class="row" href="' + esc(href) + '">' + (icon ? '<span class="ico ' + (tone || '') + '">' + ic(icon) + '</span>' : '') + '<span class="g"><span class="t1">' + esc(t1) + '</span>' + (t2 ? '<br><span class="t2">' + esc(t2) + '</span>' : '') + '</span>' + (n == null ? '' : '<span class="n" data-n="' + esc(t1) + '">' + esc(n) + '</span>') + (tag || '') + ic('chevron-right') + '</a>'; };
// alert card: the count leads, a coloured edge shows the kind
var alertCard = function(href, icon, t1, t2, tone){ return row(href, icon, t1, t2, null, tone).replace('class="row"', 'class="row t-' + tone + '"').replace(/<span class="t1">([\d,]+) /, '<span class="t1"><b class="q" data-n="' + icon + '">$1</b> '); };
var init = function(n){ var p = String(n || '').trim().split(/\s+/); return esc(((p[0] || '')[0] || '') + ((p.length > 1 ? p[p.length - 1] : '')[0] || '')).toUpperCase(); };
function face(src, name, m){
  if(!src) return '<span class="av" aria-hidden="true">' + init(name) + '</span>';
  var p = m && /^[\d.]+% [\d.]+%$/.test(m.photoPos || '') ? ';object-position:' + m.photoPos : '';
  return '<img class="av" alt="" loading="lazy" decoding="async" src="' + esc(src) + '" style="' + p.slice(1) + '">';
}
function rec(k, i){
  var R = REG[k], r = rowsOf(k)[i], c = R.card(r), d = R.date && !c.nodate ? dShow(dk(r[R.date])) : '';
  return '<a class="rec" href="' + base(k) + '/' + i + '"><span class="h"><span class="t1">' + esc(c.t) + '</span>' + (txt(c.tag) ? '<span class="tag ' + (c.tone || '') + '">' + esc(txt(c.tag)) + '</span>' : '') + '</span>'
    + (txt(c.p) ? '<p>' + esc(txt(c.p)) + '</p>' : '') + '<span class="m">' + [d].concat(c.m.map(txt)).filter(Boolean).map(function(x){ return '<span>' + esc(x) + '</span>'; }).join('') + '</span></a>';
}
var empty = function(icon, h, p, btn){ return '<div class="card empty">' + ic(icon) + '<b>' + esc(h) + '</b>' + esc(p) + (btn || '') + '</div>'; };
var seg = function(list){ return '<div class="segw"><div class="seg">' + list.map(function(x){ return '<a href="' + esc(x[1]) + '" data-swap' + (x[2] ? ' aria-current="true"' : '') + '>' + esc(x[0]) + '</a>'; }).join('') + '</div></div>'; };

/* ---------- pages ---------- */
var plot = ''; // chosen building on Home
/* the picture behind the total: the one the admin published, or the built-in one */
var heroAt = null, heroUrl = '';
function heroPic(){
  var p = D && D.heroPhoto, ok = p && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(String(p.img || ''));
  if(!ok) return '<div class="hp"><span><img alt="" src="/hero-ppe.jpg" style="object-position:50% 62%"></span></div>';
  if(heroAt !== p.img){ // one short address instead of the whole picture in every redraw
    if(heroUrl) URL.revokeObjectURL(heroUrl);
    var b = atob(p.img.split(',')[1]), a = new Uint8Array(b.length); for(var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    heroUrl = URL.createObjectURL(new Blob([a], {type: p.img.slice(5, p.img.indexOf(';'))})); heroAt = p.img;
  }
  var n = function(v, lo, hi, d){ v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; }, at = n(p.x, 0, 100, 50) + '% ' + n(p.y, 0, 100, 50) + '%';
  return '<div class="hp"><span><img alt="" src="' + heroUrl + '" style="object-position:' + at + ';transform-origin:' + at + ';transform:scale(' + n(p.z, 1, 3, 1) + ')"></span></div>';
}
function pageHome(){
  var mp = rowsOf('manpower_daily'), mh = mp.reduce(function(t, r){ return t + num(plot ? r[MHCOL[plot]] : r['Total MH']); }, 0);
  var f = function(k){ var R = REG[k]; return plot ? rowsOf(k).filter(function(r){ return atPlot(r[R.plot], plot); }) : rowsOf(k); };
  var hr = function(k, o){ o = o || {}; if(plot) o.plot = plot; return Object.keys(o).length ? L(k, o) : base(k); };
  var last = mp.filter(function(r){ return dk(r['Date']); }).sort(function(a, b){ return dk(a['Date']) < dk(b['Date']) ? -1 : 1; }).pop();
  var byM = {}; mp.forEach(function(r){ var k = dk(r['Date']).slice(0, 7); if(k) byM[k] = (byM[k] || 0) + num(plot ? r[MHCOL[plot]] : r['Total MH']); });
  var P = mhPeriods(mp, plot), ks = Object.keys(byM).sort();
  if(ks.length > 2 && addDays(dk(last['Date']), 1).slice(0, 7) === ks[ks.length - 1]) ks.pop(); // a month still running would look like a drop
  var mx = Math.max.apply(null, ks.map(function(k){ return byM[k]; })) || 1;
  var pts = ks.map(function(k, i){ return (i / Math.max(ks.length - 1, 1) * 360).toFixed(1) + ' ' + (60 - byM[k] / mx * 54).toFixed(1); });
  var inc = f('incidents'), openInc = inc.filter(function(r){ return !/closed|complete/i.test(String(r['Status'] || '')); }), lti = inc.filter(function(r){ return /^y/i.test(String(r['LTI?'] || '')); }).length;
  var h = '<div class="hero"><div class="lab">' + (plot ? esc(plot) + ' safe manhours' : 'Safe manhours') + ', project to date</div><div class="big" data-n="hero">' + Math.round(mh).toLocaleString('en-US') + '</div><div class="sub">'
    + (last ? '<b>' + fmt(num(plot ? last[plot + ' MP'] : last['Total MP'])) + '</b> on site ' + dShow(dk(last['Date'])) + ', the last day recorded' : 'No manpower recorded yet') + '</div>' + heroPic()
    + (P.years.length ? '<div class="yrs">' + P.years.slice(-2).map(function(y){ return [y.y, y.sum.mh, y.name]; }).concat([[P.month.name, P.month.sum.mh, 'Month to date']]).map(function(x, i){ return '<div><em>' + x[0] + '</em><b data-n="yr' + i + '">' + fmt(Math.round(x[1])) + '</b><small>' + x[2] + '</small></div>'; }).join('') + '</div>' : '')
    + (pts.length > 1 ? '<svg class="spark" viewBox="0 0 360 64" preserveAspectRatio="none" role="img" aria-label="Manhours each month from ' + mShow(ks[0], 1) + ' to ' + mShow(ks[ks.length - 1], 1) + '"><defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--top-a)" stop-opacity=".42"/><stop offset="1" stop-color="var(--top-a)" stop-opacity="0"/></linearGradient></defs><path d="M0 64L' + pts.join('L') + 'L360 64Z" fill="url(#sg)"/><path class="ln" d="M' + pts.join('L') + '" vector-effect="non-scaling-stroke"/></svg>' : '<div style="height:14px"></div>')
    + '<div class="plots" role="group" aria-label="Building">' + [''].concat(PLOTS).map(function(p){ return '<button data-plot="' + p + '" aria-pressed="' + (p === plot) + '">' + (p || 'All buildings') + '</button>'; }).join('') + '</div></div>';
  if(offline) h += '<div class="off">' + ic('wifi-off') + '<span>No connection. Showing the copy saved on this phone.</span></div>';

  var att = [], eq = count(rowsOf('equipment'), equipState), ptwO = f('ptw').filter(function(r){ return r['Status'] === 'Open'; }), three = repeats().filter(function(x){ return x.n >= 3; }).length, late = drillsLate(f('drills')).length;
  if(openInc.length) att.push(alertCard(hr('incidents', {st: 'Open'}), 'siren', pl(openInc.length, 'open incident'), ageNote(openInc), 'neg'));
  if(!plot && eq.Expired) att.push(alertCard(L('equipment', {st: 'Expired'}), 'truck', pl(eq.Expired, 'equipment item') + ' expired', eq.Expiring ? pl(eq.Expiring, 'more item expires', 'more items expire') + ' within 30 days' : 'Certificate, licence or insurance', 'haz'));
  if(!plot && three) att.push(alertCard('#/repeat', 'octagon-alert', pl(three, 'worker') + ' with 3 or more violations', 'Repeat violators by ID number', 'neg'));
  if(late) att.push(alertCard(hr('drills'), 'list-checks', pl(late, 'drill') + ' past the planned date', 'Not marked completed', 'warn'));
  if(ptwO.length) att.push(alertCard(hr('ptw', {st: 'Open'}), 'file-check', pl(ptwO.length, 'permit') + ' not closed', oldestOpen(ptwO), 'warn'));
  h += '<section class="sec"><h2>Needs attention</h2><div class="al">' + (att.join('') || '<div class="row t-pos"><span class="ico pos">' + ic('circle-check') + '</span><span class="g"><span class="t1">Nothing open right now</span></span></div>') + '</div></section>';

  var ob = f('observations'), vi = f('violations'), pt = f('ptw'), tr = f('training'), dr = f('drills'), cl = rowsOf('clinic').filter(function(r){ return atPlot(r['Location / Area'], plot); });
  var list = [['Observations', fmt(ob.length), monthNote(ob, 'Timestamp'), hr('observations'), 0, 'eye', mini(ob, 'Timestamp')], ['Violations', fmt(vi.length), monthNote(vi, 'ISSUING DATE'), hr('violations'), 0, 'octagon-alert', mini(vi, 'ISSUING DATE')], ['Incidents', fmt(inc.length), lti ? pl(lti, 'lost-time injury', 'lost-time injuries') : 'No lost-time injuries', hr('incidents'), 0, 'siren', mini(inc, 'Event Date')], ['Permits to work', fmt(pt.length), monthNote(pt, 'Request Date'), hr('ptw'), 0, 'file-check', mini(pt, 'Request Date')], ['Training hours', fmt(hours(tr)), pl(tr.length, 'attendance'), hr('training'), 0, 'graduation-cap', mini(tr, 'Date', hours)]];
  if(!plot) list.push(['Inductions', fmt(rowsOf('induction').length), fmt(periods(rowsOf('induction')).m.length) + ' in ' + mShow(today().slice(0, 7)), base('induction'), 0, 'user-check', mini(rowsOf('induction'), 'Date')]);
  list.push(['Drills and campaigns', fmt(dr.length), fmt(count(dr, col('Status'))['Completed'] || 0) + ' completed', hr('drills'), 0, 'list-checks', mini(dr, 'Planned Date')], ['Clinic visits', fmt(cl.length), 'Totals only', '#/clinic', 0, 'stethoscope', mini(cl, 'Date')]);
  h += '<section class="sec"><h2>' + (plot ? esc(plot) + ' in figures' : 'The project in figures') + '</h2>' + figs(list) + '<p class="hint">Small bars show the last 6 months. The highlighted one is ' + mShow(today().slice(0, 7), 1) + ' so far.</p>' + (plot ? '<p class="hint">Inductions, equipment and repeat violators are recorded for the whole project, so they show under All buildings.</p>' : '') + '</section>';
  h += '<section class="sec">' + months('Observations by month', ob, 'Timestamp').replace('card ch"', 'card ch" style="margin-top:0"') + '</section>';
  var li = inc.map(function(r){ return rowsOf('incidents').indexOf(r); }).sort(byDate('incidents')).slice(0, 3);
  if(li.length) h += '<section class="sec"><div class="sh"><span role="heading" aria-level="2">Latest incidents</span><a href="' + esc(hr('incidents', {})) .replace(/#\/r\/incidents$/, '#/r/incidents?v=list') + '">See all</a></div><div class="card">' + li.map(function(i){ return rec('incidents', i); }).join('') + '</div></section>';
  if(!plot){ var pf = performers(); if(pf.length) h += '<section class="sec"><div class="sh"><span role="heading" aria-level="2">Most active officers</span><a href="#/officers">See all</a></div><div class="card">' + pf.slice(0, 5).map(officer).join('') + '</div></section>'; }
  return h + stampLine();
}
function ageNote(rows){ var t = addDays(today(), -7), n = rows.filter(function(r){ var k = dk(r['Event Date']); return k && k < t; }).length; return n === rows.length ? (n === 1 ? 'Older than 7 days' : 'All older than 7 days') : n ? fmt(n) + ' older than 7 days' : 'All from the last 7 days'; }
var APP_V = 6; // the same number as V in app/sw.js
function stampLine(){ if(!META.updatedAt) return '<p class="hint">App version ' + APP_V + '.</p>'; var d = new Date(META.updatedAt); return '<p class="hint">Published ' + dShow(iso(d)) + ' at ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '. App version ' + APP_V + '.</p>'; }
function byDate(k){ var c = REG[k].date, R = rowsOf(k); return function(a, b){ var x = dk(R[a][c]), y = dk(R[b][c]); return x < y ? 1 : x > y ? -1 : b - a; }; }
function officer(x, i){
  var m = (D.hseTeam || []).filter(function(t){ return String(t.Name || '').replace(/\s+/g, ' ').trim() === x.name; })[0], idx = (D.hseTeam || []).indexOf(m);
  return '<a class="row" href="#/team/' + idx + '"><span class="rk">' + (i + 1) + '</span>' + face(m && PH.hse && PH.hse[m.photoKey], x.name, m) + '<span class="g"><span class="t1">' + esc(nm(x.name)) + '</span><br><span class="t2">' + pl(x.o, 'observation') + '</span></span><span class="n" data-n="' + esc(x.name) + '">' + fmt(x.score) + '</span></a>';
}
function pageOfficers(){ var p = performers(); return '<p class="hint" style="margin:14px 2px">MBL officers ranked by recorded activity: observations, good practices, violations issued, incidents reported and drills.</p>' + (p.length ? '<div class="card">' + p.map(officer).join('') + '</div>' : empty('trophy', 'No officer activity yet', 'Scores appear once officers have records.')); }

function pageRegs(){
  var r = function(k, sub){ return row(base(k), REG[k].icon, REG[k].name, sub, fmt(totalOf(k))); };
  var lastOf = function(k){ var m = '', t = today(); rowsOf(k).forEach(function(x){ var d = dk(x[REG[k].date]); if(d > m && d <= t) m = d; }); return m ? 'Latest ' + dShow(m) : 'No dates recorded'; };
  var mp = rowsOf('manpower_daily');
  return '<section class="sec"><h2>Site activity</h2><div class="card">' + ['observations', 'violations', 'incidents', 'ptw', 'drills'].map(function(k){ return r(k, lastOf(k)); }).join('') + '</div></section>'
    + '<section class="sec"><h2>People and equipment</h2><div class="card">' + r('training', lastOf('training')) + r('induction', lastOf('induction')) + row('#/manpower', 'hard-hat', 'Manpower and manhours', mp.length ? pl(mp.length, 'day') + ' recorded' : 'No days recorded') + r('equipment', 'Certificates and expiry dates') + row('#/clinic', 'stethoscope', 'Clinic', 'Totals only', fmt(totalOf('clinic'))) + '</div></section>'
    + '<section class="sec"><h2>Risk and performance</h2><div class="card">' + r('hira', 'Hazards and controls') + row('#/companies', 'building-2', 'Company scorecards', 'Good activity against violations', fmt(scorecards().length)) + row('#/repeat', 'octagon-alert', 'Repeat violators', 'Workers with 2 or more violations', fmt(repeats().length)) + '</div></section>';
}

/* register: summary + records */
var LIST = {idx: [], k: '', n: 0};
function filtered(k, q){
  var R = REG[k], rows = rowsOf(k), t = (q.q || '').toLowerCase().split(/\s+/).filter(Boolean), fs = Object.keys(R.f).filter(function(x){ return q[x]; });
  var bl = blobs[k]; if(t.length && !bl) bl = blobs[k] = rows.map(function(r){ return Object.keys(r).map(function(c){ return r[c] == null ? '' : r[c]; }).join(' ').toLowerCase(); });
  var o = [];
  rows.forEach(function(r, i){
    for(var a = 0; a < fs.length; a++){ var v = fs[a] === 'plot' ? null : txt(R.f[fs[a]][1](r)); if(fs[a] === 'plot' ? !(atPlot(r[R.plot], q.plot) && (plots(r[R.plot]).length || PLOTS.indexOf(q.plot) < 0) || plotOf(r[R.plot]) === q.plot) : v !== txt(q[fs[a]])) return; }
    if(q.m && dk(r[R.date]).slice(0, 7) !== q.m) return;
    for(var b = 0; b < t.length; b++) if(bl[i].indexOf(t[b]) < 0) return;
    o.push(i);
  });
  return R.sort ? o.map(function(i){ return {r: rows[i], i: i}; }).sort(R.sort).map(function(x){ return x.i; }) : o.sort(byDate(k));
}
function qs(q){ var s = Object.keys(q).filter(function(k){ return q[k]; }).map(function(k){ return k + '=' + encodeURIComponent(q[k]); }).join('&'); return s ? '?' + s : ''; }
function pageReg(k, q){
  var R = REG[k], rows = rowsOf(k), list = q.v === 'list', h = '';
  if(R.base) h += '<div class="under"><div>' + ['training', 'induction'].map(function(x){ return '<a data-swap href="' + base(x) + (list ? '?v=list' : '') + '"' + (x === k ? ' aria-current="true"' : '') + '>' + REG[x].name + '</a>'; }).join('') + '</div></div>';
  h += seg([['Summary', base(k), !list], ['Records', L(k), list]]);
  if(!rows.length) return h + empty(R.icon, 'No ' + R.name.toLowerCase() + ' published yet', 'They appear here after the admin publishes them.');
  if(!list) return h + R.sum(rows);
  var nf = Object.keys(R.f).concat('m').filter(function(x){ return q[x]; });
  h += '<div class="find"><label>' + ic('search') + '<input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search ' + esc(R.name.toLowerCase()) + '" aria-label="Search ' + esc(R.name.toLowerCase()) + '" value="' + esc(q.q || '') + '"></label><button class="sq' + (nf.length ? ' on' : '') + '" data-act="filter" aria-label="Filter records' + (nf.length ? ', ' + nf.length + ' on' : '') + '">' + ic('sliders-horizontal') + '</button></div>';
  if(nf.length) h += '<div class="chips">' + nf.map(function(x){ return '<button data-drop="' + x + '" aria-label="Remove filter ' + esc(x === 'm' ? mShow(q.m, 1) : q[x]) + '"><span>' + esc(x === 'm' ? mShow(q.m, 1) : (x === 'l' || x === 's' ? R.f[x][0] + ' ' : '') + q[x]) + '</span>' + ic('x') + '</button>'; }).join('') + '</div>';
  return h + '<div id="res">' + results(k, q) + '</div>';
}
function results(k, q){
  var R = REG[k]; LIST = {idx: filtered(k, q), k: k, n: 40};
  if(!LIST.idx.length) return empty('search', 'No records match', 'Try fewer words or remove a filter.', '<div class="btns"><button class="btn" data-act="clear">Clear search and filters</button></div>');
  return '<p class="cnt" aria-live="polite">' + pl(LIST.idx.length, R.one, R.many) + (LIST.idx.length < rowsOf(k).length ? ' of ' + fmt(rowsOf(k).length) : '') + '</p><div class="card" id="recs">' + LIST.idx.slice(0, LIST.n).map(function(i){ return rec(k, i); }).join('') + '</div><div id="end" style="height:1px"></div>';
}
function links(v){ return String(v || '').split(/[,\s]+/).filter(function(x){ return /^https:\/\//i.test(x); }); }
function pageRec(k, i){
  var R = REG[k], r = rowsOf(k)[i];
  if(!r) return empty('info', 'This record is no longer there', 'The register has been updated since you opened it.');
  var c = R.card(r), wide = R.wide || [], hide = R.hide || [], lab = R.label || {}, h = '<div class="card" style="margin-top:14px"><div class="lead">' + (txt(c.tag) ? '<div class="tags"><span class="tag ' + (c.tone || '') + '">' + esc(txt(c.tag)) + '</span></div>' : '') + '<h2>' + esc(c.t) + '</h2>' + (R.date ? '<p class="m">' + dShow(dk(r[R.date])) + '</p>' : '') + '</div><div class="kv">';
  var hs = ((D.appData[k] || {}).headers || Object.keys(r)).filter(function(x){ return hide.indexOf(x) < 0; });
  var cell = function(x, w){ var v = r[x]; if(txt(v) === '') return ''; var s = String(v).trim(), d = /date|timestamp/i.test(x) && dk(s);
    if(d){ var tm = s.match(/\s(\d{1,2}:\d{2})/); s = dShow(d) + (tm && tm[1] !== '00:00' ? ', ' + tm[1] : ''); } else if((R.pct || []).indexOf(x) >= 0 && num(v) <= 1.5) s = Math.round(num(v) * 100) + '%';
    var over = k === 'equipment' && d && daysTo(d) < 0 ? ' neg' : k === 'equipment' && d && daysTo(d) <= 30 ? ' warn' : '';
    return '<div class="' + (w || s.length > 34 ? 'w' : '') + '"><div class="dt">' + esc(lab[x] || x.replace(/\s*\n\s*/g, ', ')) + '</div><div class="dd' + over + '">' + esc(s) + (over === ' neg' ? ' (expired)' : '') + '</div></div>'; };
  h += wide.filter(function(x){ return hs.indexOf(x) >= 0; }).map(function(x){ return cell(x, 1); }).join('') + hs.filter(function(x){ return wide.indexOf(x) < 0; }).map(function(x){ return cell(x); }).join('') + '</div></div>';
  if(k === 'incidents') h += '<section class="sec"><h2>Photos</h2><div id="incp"><p class="muted" style="color:var(--canvas-t2);margin:0 2px">Loading photos</p></div></section>';
  if(k === 'observations'){ var a = links(r['Image before']), b = links(r['Image After']); if(a.length || b.length) h += '<section class="sec"><h2>Photos</h2><div class="card">' + [[a, 'Before'], [b, 'After']].map(function(g){ return g[0].map(function(u, n){ return '<a class="row" target="_blank" rel="noopener noreferrer" href="' + esc(u) + '"><span class="ico">' + ic('image') + '</span><span class="g"><span class="t1">' + g[1] + (g[0].length > 1 ? ', photo ' + (n + 1) : '') + '</span><br><span class="t2">Opens in Google Drive</span></span>' + ic('external-link') + '</a>'; }).join(''); }).join('') + '</div></section>'; }
  if(R.person){ var id = R.person === "RECIEVER's ID" ? recvId(r) : txt(r[R.person]); if(id) h += '<section class="sec"><div class="card">' + row('#/worker/' + encodeURIComponent(id), 'id-card', 'Full record for this worker', 'Induction, training and violations under ' + id) + '</div></section>'; }
  return h;
}
function drawInc(i){
  var r = rowsOf('incidents')[i], box = $('#incp'); if(!r || !box) return;
  incPhotos().then(function(p){
    var b = $('#incp'); if(!b || b !== box) return;
    var x = p[incKey(r, i)] || {}, list = [x.pic1, x.pic2].filter(function(u){ return /^data:image\/(jpe?g|png|webp|gif);/i.test(u || ''); });
    b.innerHTML = list.length ? '<div class="pics' + (list.length === 1 ? ' one' : '') + '">' + list.map(function(u, n){ return '<button data-pic aria-label="Open photo ' + (n + 1) + '"><img alt="Incident photo ' + (n + 1) + '" src="' + esc(u) + '"></button>'; }).join('') + '</div>' : '<p style="margin:0 2px;color:var(--canvas-t2)">No photos were added to this incident.</p>';
  }).catch(function(){ var b = $('#incp'); if(b === box) b.innerHTML = '<p style="margin:0 2px;color:var(--canvas-t2)">Photos need a connection the first time. Try again when you are online.</p>'; });
}
function pageWorker(id){
  var lo = String(id).toLowerCase(), pick = function(k, c){ var o = []; rowsOf(k).forEach(function(r, i){ if(String(r[c] == null ? '' : r[c]).trim().toLowerCase() === lo) o.push(i); }); return o.sort(byDate(k)); };
  var a = pick('induction', 'ID/Iqama'), b = pick('training', 'ID/Iqama'), v = pick('violations', "RECIEVER's ID"), src = a.length ? rowsOf('induction')[a[0]] : b.length ? rowsOf('training')[b[0]] : null, w = v.length ? rowsOf('violations')[v[0]] : null;
  if(!src && !w) return empty('id-card', 'No records under ' + id, 'Check the number and search again.');
  var name = src ? txt(src['Employee Name']) : txt(w['RECIEVER']), co = src ? src['Company'] : w['COMPANY'], job = src ? (src['Position'] || src['Profession']) : w['RECIVER POSITION'], hr = hours(b.map(function(i){ return rowsOf('training')[i]; }));
  var part = function(t, k, l, none){ return '<section class="sec"><h2>' + t + '</h2>' + (l.length ? '<div class="card">' + l.map(function(i){ return rec(k, i); }).join('') + '</div>' : '<p class="hint" style="margin-top:0">' + none + '</p>') + '</section>'; };
  return '<div class="card" style="margin-top:14px"><div class="lead"><h2 style="margin-top:0">' + esc(nm(name) || 'Name not recorded') + '</h2><p class="m">' + esc([txt(job), txt(co)].filter(Boolean).join(', ')) + '</p><p class="m">ID number ' + esc(id) + '</p></div>'
    + figs([['Inducted', a.length ? 'Yes' : 'Not found', a.length ? 'Last ' + dShow(dk(rowsOf('induction')[a[0]]['Date'])) : 'No entry under this ID'], ['Training hours', fmt(hr), pl(b.length, 'attendance')], ['Violations', fmt(v.length), v.length >= 3 ? 'Repeat violator' : v.length ? 'Last ' + dShow(dk(w['ISSUING DATE'])) : 'None recorded']]).replace('card figs', 'figs" style="border-top:1px solid var(--line)') + '</div>'
    + part('Violations', 'violations', v, 'None recorded under this ID number.') + part('Training', 'training', b, 'No training recorded under this ID number.') + part('Induction', 'induction', a, 'No induction recorded under this ID number.');
}
function pageRepeat(){
  var g = repeats(), V = rowsOf('violations'), li = function(l){ return '<div class="card">' + l.map(function(x){ var r = V[x.idx.slice().sort(byDate('violations'))[0]]; return row('#/worker/' + encodeURIComponent(x.id), '', nm(r['RECIEVER']) || 'Name not recorded', [txt(r['COMPANY']), 'last ' + dShow(dk(r['ISSUING DATE']))].filter(Boolean).join(', '), x.n); }).join('') + '</div>'; };
  var a = g.filter(function(x){ return x.n >= 3; }), b = g.filter(function(x){ return x.n === 2; });
  if(!g.length) return empty('circle-check', 'No repeat violators', 'No ID number appears on more than one violation.');
  return '<p class="hint" style="margin:14px 2px 0">Violations are grouped by ID number. Entries without an ID are not counted.</p>' + (a.length ? '<section class="sec"><h2>3 or more violations</h2>' + li(a) + '</section>' : '') + (b.length ? '<section class="sec"><h2>2 violations</h2>' + li(b) + '</section>' : '');
}
function pageManpower(){
  var mp = rowsOf('manpower_daily').filter(function(r){ return dk(r['Date']); }).sort(function(a, b){ return dk(a['Date']) < dk(b['Date']) ? -1 : 1; });
  if(!mp.length) return empty('hard-hat', 'No manpower published yet', 'Daily manpower appears here after the admin publishes it.');
  var sum = function(c){ return mp.reduce(function(t, r){ return t + num(r[c]); }, 0); }, last = mp[mp.length - 1], peak = mp.reduce(function(a, r){ return num(r['Total MP']) > num(a['Total MP']) ? r : a; }, mp[0]), by = {};
  mp.forEach(function(r){ var k = dk(r['Date']).slice(0, 7); by[k] = (by[k] || 0) + num(r['Total MH']); });
  var ks = Object.keys(by).sort().slice(-8), pp = PLOTS.map(function(p){ return [p, sum(MHCOL[p])]; }).sort(function(a, b){ return b[1] - a[1]; }), t = sum('Total MH') || 1;
  var P = mhPeriods(mp), A = P.all, dy = function(n){ return n ? pl(n, 'day') + ' on site' : 'No days entered yet'; };
  return '<div style="height:14px"></div>' + figs([['Safe manhours', fmt(Math.round(A.mh)), 'Project to date, since ' + dShow(dk(mp[0]['Date']))]].concat(P.years.map(function(y){ return [y.y + ' safe manhours', fmt(Math.round(y.sum.mh)), y.name + ', ' + dy(y.sum.days).replace('No', 'no')]; }), [[P.month.name + ' manhours', fmt(Math.round(P.month.sum.mh)), 'Month to date, ' + dy(P.month.sum.days)], ['Overtime manhours', fmt(Math.round(A.ot)), share(A.ot, t) + ', project to date'], ['On site', fmt(num(last['Total MP'])), dShow(dk(last['Date']))], ['Highest day', fmt(num(peak['Total MP'])), dShow(dk(peak['Date']))], ['Total manpower', fmt(A.mp), 'Project to date, ' + dy(A.days)]]))
    + yearTable('Year to date and project to date', P, [['Safe manhours', function(s){ return s.mh; }], ['Without overtime', function(s){ return s.mh - s.ot; }], ['Overtime', function(s){ return s.ot; }], ['Total manpower', function(s){ return s.mp; }], ['Average per day', function(s){ return s.avg; }], ['Highest day', function(s){ return s.peak; }], ['Days on site', function(s){ return s.days; }]])
    + trend('mp', 'Workers on site, last 60 days recorded', mp.slice(-60).map(function(r){ return [dk(r['Date']), num(r['Total MP'])]; }), 'workers')
    + colChart('Manhours by month', 'Thousands of hours. ' + mShow(ks[ks.length - 1], 1) + ' is highlighted', ks.map(function(k, i){ return [mShow(k), by[k] / 1000, i === ks.length - 1]; }))
    + '<section class="card ch"><h3 class="ct">Manhours by building, project to date</h3>' + pp.map(function(x){ return '<div class="hb"><span class="l"><span>' + x[0] + '</span><b>' + fmt(x[1]) + '</b></span><i><u style="width:' + (x[1] / (pp[0][1] || 1) * 100) + '%"></u></i></div>'; }).join('') + '</section>'
    + yearTable('Manhours by building and year', P, pp.map(function(x){ return [x[0], function(s){ return s.b[x[0]]; }]; }).concat([['All', function(s){ return s.mh; }]]), 1)
    + '<section class="sec"><h2>Last 14 days recorded</h2><div class="card">' + mp.slice(-14).reverse().map(function(r){ return '<div class="row"><span class="g"><span class="t1">' + dShow(dk(r['Date'])) + '</span><br><span class="t2">' + fmt(num(r['Total MH'])) + ' manhours</span></span><span class="n" style="margin-right:6px">' + fmt(num(r['Total MP'])) + '</span></div>'; }).join('') + '</div></section>';
}
function pageClinic(){
  var r = rowsOf('clinic'); if(!r.length) return empty('stethoscope', 'No clinic visits published yet', 'Totals appear here after the admin publishes them.');
  var n = function(c){ return r.filter(function(x){ return String(x[c] || '').trim(); }).length; }, fa = r.filter(function(x){ return /^y(es)?$/i.test(String(x['First Aid Provided?'] || '')); }).length;
  var b = function(t, g){ var m = top(count(r, g)); return m.length ? '<section class="card ch"><h3 class="ct">' + t + '</h3>' + m.slice(0, 8).map(function(x){ return '<div class="hb"><span class="l"><span>' + esc(x[0]) + '</span><b>' + x[1] + '</b></span><i><u style="width:' + x[1] / m[0][1] * 100 + '%"></u></i></div>'; }).join('') + '</section>' : ''; };
  var med = D.medicalTeam || [];
  return '<div style="height:14px"></div>' + figs([['Clinic visits', fmt(r.length), monthNote(r, 'Date')], ['First aid given', fmt(fa), share(fa, r.length)], ['Occupational illness', fmt(n('Occupational Illness Classification')), ''], ['Non-occupational', fmt(n('Non-Occupational Illness Classification')), '']])
    + months('Visits by month', r, 'Date') + b('By visit type', col('Visit Type')) + b('By building', function(x){ return plotOf(x['Location / Area']); }) + b('By company', col('Company'))
    + (med.length ? '<section class="sec"><h2>Medical team</h2><div class="card">' + med.map(function(m, i){ return person(m, '#/medic/' + i, PH.med && PH.med[m.id], [m.Position, m.Shift && m.Shift + ' shift']); }).join('') + '</div></section>' : '')
    + '<p class="hint">Patient details are not shown in the app.</p>';
}
function pageCompanies(){
  var c = scorecards();
  return '<p class="hint" style="margin:14px 2px">Observations, good practices and inductions add points. Violations and incidents take points away.</p><div class="card">' + c.map(function(x, i){ return '<div class="rec" style="display:flex;gap:10px"><span class="rk">' + (i + 1) + '</span><span class="g" style="flex:1;min-width:0"><span class="t1">' + esc(x.name) + '</span><span class="m"><span>' + pl(x.o, 'observation') + '</span><span>' + pl(x.g, 'good practice') + '</span><span>' + pl(x.v, 'violation') + '</span><span>' + pl(x.i, 'incident') + '</span><span>' + pl(x.n, 'induction') + '</span></span></span><span class="num ' + (x.score < 0 ? 'neg' : '') + '" style="font-size:21px">' + fmt(x.score) + '</span></div>'; }).join('') + '</div>';
}

/* team */
var person = function(m, href, src, sub){ return '<a class="row" href="' + href + '">' + face(src, m.Name, m) + '<span class="g"><span class="t1">' + esc(nm(m.Name)) + '</span><br><span class="t2">' + esc(sub.map(txt).filter(Boolean).join(', ')) + '</span></span>' + ic('chevron-right') + '</a>'; };
function pageTeam(q){
  var t = D.hseTeam || [], mbl = function(m){ return /^\s*MBL\s*$/i.test(m.Company || ''); }, g = q.g || '';
  var n = t.filter(mbl).length;
  return '<div class="segw"><div class="seg">' + [['', 'Everyone ' + t.length], ['mbl', 'MBL ' + n], ['sub', 'Others ' + (t.length - n)]].map(function(x){ return '<a data-swap href="#/team' + (x[0] ? '?g=' + x[0] : '') + '"' + (g === x[0] ? ' aria-current="true"' : '') + '>' + x[1] + '</a>'; }).join('') + '</div></div>'
    + '<div class="find"><label>' + ic('search') + '<input id="tq" type="search" autocomplete="off" enterkeyhint="search" placeholder="Name, company or building" aria-label="Search the HSE team" value="' + esc(q.q || '') + '"></label></div><div id="res">' + teamList(q) + '</div>'
    + '<section class="sec"><div class="card">' + row('#/roster', 'calendar-days', 'Duty roster', 'Who is in charge of each building') + row('#/org', 'network', 'Organization chart', (D.orgChart && D.orgChart.people ? pl(D.orgChart.people.length, 'position') : '')) + row('#/officers', 'trophy', 'Most active officers', 'Ranked by recorded activity') + ((D.medicalTeam || []).length ? row('#/clinic', 'stethoscope', 'Medical team', pl(D.medicalTeam.length, 'person', 'people')) : '') + '</div></section>';
}
function teamList(q){
  var s = (q.q || '').toLowerCase().trim(), l = [];
  (D.hseTeam || []).forEach(function(m, i){ var b = /^\s*MBL\s*$/i.test(m.Company || ''); if(q.g === 'mbl' && !b || q.g === 'sub' && b) return; if(s && [m.Name, m.Company, m['Area / Location'], m.Shift, m['Iqama No.'], m.WhatsApp].join(' ').toLowerCase().indexOf(s) < 0) return; l.push([m, i]); });
  l.sort(function(a, b){ return String(a[0].Name).localeCompare(String(b[0].Name)); });
  return l.length ? '<div class="card">' + l.map(function(x){ return person(x[0], '#/team/' + x[1], PH.hse && PH.hse[x[0].photoKey], [x[0].Company, x[0]['Area / Location'], x[0].Shift && x[0].Shift + ' shift']); }).join('') + '</div>' : empty('users', 'Nobody matches', 'Try a shorter name or another building.');
}
function tel(v){ var d = String(v || '').replace(/\D/g, ''); if(!d) return ''; if(d.slice(0, 2) === '00') d = d.slice(2); if(/^05\d{8}$/.test(d)) d = '966' + d.slice(1); else if(/^5\d{8}$/.test(d)) d = '966' + d; return d.length >= 10 && d.length <= 15 ? d : ''; }
function pagePerson(m, src, extra){
  if(!m) return empty('users', 'This person is no longer on the list', 'The team list has been updated.');
  var w = tel(m.WhatsApp), kv = function(a, b){ return txt(b) ? '<div><div class="dt">' + a + '</div><div class="dd">' + esc(txt(b)) + '</div></div>' : ''; };
  return '<div class="card" style="margin-top:14px"><div class="who">' + (src ? '<button data-pic aria-label="Open picture">' + face(src, m.Name, m) + '</button>' : face('', m.Name)) + '<h2>' + esc(nm(m.Name)) + '</h2><p>' + esc([txt(m.Position), txt(m.Company)].filter(Boolean).join(', ')) + '</p></div><div class="kv">' + kv('Building', m['Area / Location']) + kv('Shift', m.Shift) + kv('Iqama number', m['Iqama No.'] || m.Iqama) + kv('WhatsApp', m.WhatsApp) + kv('Interviewed with MBL', m['Interviewed with MBL']) + kv('Status', m.Status) + '</div></div>'
    + (w ? '<div class="btns"><a class="btn go" target="_blank" rel="noopener noreferrer" href="https://wa.me/' + w + '">' + ic('message-circle') + 'Message on WhatsApp</a><a class="btn" style="flex:0 1 38%" href="tel:+' + w + '">' + ic('phone') + 'Call</a></div>' : '<p class="hint">No phone number recorded for this person.</p>') + (extra || '');
}
function officerStats(m){
  if(!m) return ''; var n = String(m.Name || '').replace(/\s+/g, ' ').trim(), x = performers().filter(function(p){ return p.name === n; })[0]; if(!x) return '';
  var ex = function(k, c){ var hit = {}; rowsOf(k).forEach(function(r){ if(txt(r[c]).toLowerCase() === n.toLowerCase()) hit[String(r[c]).trim()] = (hit[String(r[c]).trim()] || 0) + 1; }); var t = top(hit)[0]; return t && L(k, {by: t[0]}); };
  return '<section class="sec"><h2>Recorded activity</h2>' + figs([['Observations', fmt(x.o), '', x.o && ex('observations', 'Observation Taken By')], ['Violations issued', fmt(x.v), '', x.v && ex('violations', 'ISSUER')], ['Good practices', fmt(x.g), ''], ['Activity score', fmt(x.score), 'Place ' + (performers().indexOf(x) + 1) + ' of ' + performers().length, '#/officers']]) + '</section>';
}
function pageOrg(){
  var o = D.orgChart; if(!o || !(o.people || []).length) return empty('network', 'No organization chart published yet', 'It appears here after the admin publishes it.');
  var li = function(p){ var T = D.hseTeam || [], n = nm(p.name).toLowerCase(), t = T.filter(function(m){ return nm(m.Name).toLowerCase() === n; })[0], tg = t ? 'a href="#/team/' + T.indexOf(t) + '"' : 'div'; return '<' + tg + ' class="row">' + face(t && PH.hse && PH.hse[t.photoKey], p.name, t) + '<span class="g"><span class="t1">' + esc(nm(p.name)) + '</span><br><span class="t2">' + esc(p.job) + (p.shift ? ', ' + esc(p.shift.toLowerCase()) + ' shift' : '') + '</span></span>' + (t ? ic('chevron-right') : '') + '</' + tg.split(' ')[0] + '>'; }, P = o.people;
  var sec = function(t, l){ return l.length ? '<section class="sec"><h2>' + esc(t) + '</h2><div class="card">' + l.map(li).join('') + '</div></section>' : ''; }, known = {};
  (o.areas || []).forEach(function(a){ known[a.id] = 1; });
  return sec('Head of HSE', P.filter(function(p){ return p.level === 'head'; })) + sec('Project HSE staff', P.filter(function(p){ return p.level !== 'head' && !known[p.area]; })) + (o.areas || []).map(function(a){ return sec(plotOf(a.name) === a.name ? a.name.charAt(0) + a.name.slice(1).toLowerCase() : plotOf(a.name), P.filter(function(p){ return p.level !== 'head' && p.area === a.id; })); }).join('');
}
function pageRoster(q){
  var ro = D.hseRecords && D.hseRecords.roster && D.hseRecords.roster.weeks || {}, ks = Object.keys(ro).filter(function(k){ return ro[k] && ((ro[k].weekly || []).length || (ro[k].friday || []).length); }).sort();
  if(!ks.length) return empty('calendar-days', 'No roster published yet', 'It appears here after the admin publishes it.');
  var d = new Date(), sat = iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 1) % 7)), k = ks.indexOf(q.w) >= 0 ? q.w : ks.indexOf(sat) >= 0 ? sat : ks.filter(function(x){ return x <= sat; }).pop() || ks[ks.length - 1], i = ks.indexOf(k), fr = q.s === 'friday';
  var go = function(j, ico, lab){ return ks[j] ? '<a class="ib" data-swap href="#/roster' + qs({w: ks[j], s: q.s}) + '" aria-label="' + lab + '">' + ic(ico) + '</a>' : '<span class="ib"></span>'; };
  return '<div class="card" style="display:flex;align-items:center;margin-top:14px;padding:6px">' + go(i - 1, 'chevron-left', 'Earlier week') + '<div style="flex:1;text-align:center"><b style="font-weight:600">' + dShow(k, 1) + ' to ' + dShow(addDays(k, 6)) + '</b><br><span class="t2 muted">' + (k === sat ? 'This week' : k > sat ? 'Coming up' : 'Past week') + '</span></div>' + go(i + 1, 'chevron-right', 'Later week') + '</div>'
    + seg([['Saturday to Thursday', '#/roster' + qs({w: k}), !fr], ['Friday', '#/roster' + qs({w: k, s: 'friday'}), fr]])
    + (ro[k][fr ? 'friday' : 'weekly'] || []).filter(function(b){ return (b.rows || []).length; }).map(function(b, j){ return '<section class="sec"' + (j ? '' : ' style="margin-top:4px"') + '><h2>' + esc(plotOf(b.name)) + '</h2><div class="card">' + b.rows.map(function(r){ return '<div class="row"><span class="g"><span class="t1">' + esc(txt(r.name) || 'Not assigned') + '</span><br><span class="t2">' + esc([r.role, r.remarks].map(txt).filter(Boolean).join(', ')) + '</span></span><span class="tag">' + esc(r.shift) + '</span></div>'; }).join('') + '</div></section>'; }).join('');
}
function pageGallery(){
  var g = D.goodPracticeGallery || []; if(!g.length) return empty('image', 'No good practices published yet', 'Photos appear here after the admin publishes them.');
  return g.map(function(x){ return (x.pictures || []).map(function(p){ var s = PH.gp && PH.gp[p.id]; return '<section class="card" style="margin-top:14px">' + (s ? '<button data-pic aria-label="Open photo" style="display:block;width:100%"><img alt="' + esc(x.title) + '" src="' + esc(s) + '" style="display:block;width:100%;aspect-ratio:4/3;object-fit:cover"></button>' : '') + '<div class="pad"><h2 class="ct">' + esc(x.title) + '</h2>' + (txt(p.note) ? '<p style="margin-top:5px">' + esc(p.note) + '</p>' : '') + '<p class="cs" style="margin-top:7px">' + esc([dShow(dk(p.date)), txt(p.recordedBy) && 'recorded by ' + p.recordedBy].filter(Boolean).join(', ')) + '</p></div></section>'; }).join(''); }).join('');
}
function themeCard(){
  var me = picked(D.theme), opt = function(k, show, t1, t2){
    return '<button class="row th" role="radio" aria-checked="' + (k === me) + '" data-act="theme" data-k="' + k + '"><span class="sw" data-sw="' + show + '"><i></i><i></i><i></i></span><span class="g"><span class="t1">' + t1 + '</span>' + (t2 ? '<br><span class="t2">' + t2 + '</span>' : '') + '</span>' + (k === me ? ic('check') : '') + '</button>';
  };
  return '<div class="card" role="radiogroup" aria-label="Theme">' + opt('', known(D.theme), 'Same as the dashboard', 'Now ' + themeName(D.theme)) + THEMES.map(function(t){ return opt(t[0], t[0], t[1], ''); }).join('') + '</div><p class="hint">The app follows the dashboard. A theme you pick here is for this phone only, until the dashboard theme is changed.</p>';
}
function pageMore(){
  var d = META.updatedAt && new Date(META.updatedAt);
  return '<section class="sec"><h2>Theme</h2><div id="themes">' + themeCard() + '</div></section>'
    + '<section class="sec"><h2>Performance</h2><div class="card">' + row('#/officers', 'trophy', 'Most active officers', 'Ranked by recorded activity') + row('#/companies', 'building-2', 'Company scorecards', 'Good activity against violations') + row('#/gallery', 'image', 'Good practice photos', pl((D.goodPracticeGallery || []).length, 'entry', 'entries')) + '</div></section>'
    + '<section class="sec"><h2>Team</h2><div class="card">' + row('#/roster', 'calendar-days', 'Duty roster', 'Who is in charge of each building') + row('#/org', 'network', 'Organization chart', '') + '</div></section>'
    + '<section class="sec"><h2>Data</h2><div class="card"><button class="row" data-act="refresh"><span class="ico">' + ic('refresh-cw') + '</span><span class="g"><span class="t1">Check for new data</span><br><span class="t2">' + (d ? 'Published ' + dShow(iso(d)) + ' at ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '') + '</span></span></button>'
    + '<a class="row" href="/"><span class="ico">' + ic('monitor') + '</span><span class="g"><span class="t1">Open the full dashboard</span><br><span class="t2">Admin login, uploads and exports</span></span>' + ic('chevron-right') + '</a></div><p class="hint">The app and the dashboard use the same published data.</p></section>';
}
function pageFind(q){
  return '<div class="find" style="padding-top:14px"><label>' + ic('search') + '<input id="fq" type="search" enterkeyhint="search" autocomplete="off" placeholder="Name, ID, permit, plate or company" aria-label="Search everything" value="' + esc(q.q || '') + '"></label></div><div id="res">' + findRes(q.q || '') + '</div>';
}
function findRes(s){
  s = s.trim(); if(s.length < 2) return '<p class="hint">Searches every register and the HSE team. To see one worker\'s induction, training and violations, enter their ID number.</p>';
  var h = '', team = [], lo = s.toLowerCase();
  (D.hseTeam || []).forEach(function(m, i){ if([m.Name, m['Iqama No.'], m.WhatsApp].join(' ').toLowerCase().indexOf(lo) >= 0) team.push([m, i]); });
  if(/^\d{6,}$/.test(s) && pageWorker(s).indexOf('empty') < 0) h += '<section class="sec" style="margin-top:4px"><div class="card">' + row('#/worker/' + encodeURIComponent(s), 'id-card', 'Full record for ' + s, 'Induction, training and violations') + '</div></section>';
  if(team.length) h += '<section class="sec"' + (h ? '' : ' style="margin-top:4px"') + '><h2>HSE team</h2><div class="card">' + team.slice(0, 5).map(function(x){ return person(x[0], '#/team/' + x[1], PH.hse && PH.hse[x[0].photoKey], [x[0].Company, x[0]['Area / Location']]); }).join('') + '</div></section>';
  Object.keys(REG).forEach(function(k){ var l = filtered(k, {q: s}); if(!l.length) return;
    h += '<section class="sec"' + (h ? '' : ' style="margin-top:4px"') + '><div class="sh"><span role="heading" aria-level="2">' + REG[k].name + '</span>' + (l.length > 3 ? '<a href="' + esc(base(k) + qs({v: 'list', q: s})) + '">See all ' + fmt(l.length) + '</a>' : '') + '</div><div class="card">' + l.slice(0, 3).map(function(i){ return rec(k, i); }).join('') + '</div></section>'; });
  return h || empty('search', 'Nothing found for "' + s + '"', 'Check the spelling or try part of the name or number.');
}

/* ---------- routing ---------- */
var cur = {path: '', q: {}}, pos = {}, depth = 0;
var TABS = [['#/', 'Home', 'house', /^\/$/], ['#/registers', 'Registers', 'layout-grid', /^\/(registers|r\/|manpower|clinic|companies|repeat|worker)/], ['#/people/training', 'Training', 'graduation-cap', /^\/people/], ['#/team', 'HSE team', 'users', /^\/(team|org|roster|officers|medic)/], ['#/more', 'More', 'ellipsis', /^\/(more|gallery)/]];
function parse(){
  var h = location.hash.replace(/^#/, '') || '/', i = h.indexOf('?'), q = {};
  if(i >= 0) h.slice(i + 1).split('&').forEach(function(p){ var a = p.split('='); try{ q[a[0]] = decodeURIComponent(a.slice(1).join('=')); }catch(e){} });
  return {path: i >= 0 ? h.slice(0, i) : h, q: q};
}
function route(c){
  var p = c.path.split('/').slice(1), q = c.q, a = p[0], b = p[1], t, has = Object.prototype.hasOwnProperty;
  if(a === 'r' && has.call(REG, b)) return p[2] != null ? [cap(REG[b].one), pageRec(b, +p[2]), b] : [REG[b].name, pageReg(b, q)];
  if(a === 'people' && (b === 'training' || b === 'induction')) return p[2] != null ? [cap(REG[b].one), pageRec(b, +p[2]), b] : ['Training and induction', pageReg(b, q), null, 1];
  if(a === 'team' && b != null){ t = (D.hseTeam || [])[+b]; return ['HSE team', pagePerson(t, t && PH.hse && PH.hse[t.photoKey], officerStats(t))]; }
  if(a === 'medic'){ t = (D.medicalTeam || [])[+b]; return ['Medical team', pagePerson(t, t && PH.med && PH.med[t.id])]; }
  var id; try{ id = decodeURIComponent(b || ''); }catch(e){ id = ''; }
  return {registers: function(){ return ['Registers', pageRegs(), null, 1]; }, team: function(){ return ['HSE team', pageTeam(q), null, 1]; }, more: function(){ return ['More', pageMore(), null, 1]; }, find: function(){ return ['Search', pageFind(q)]; },
    manpower: function(){ return ['Manpower and manhours', pageManpower()]; }, clinic: function(){ return ['Clinic', pageClinic()]; }, companies: function(){ return ['Company scorecards', pageCompanies()]; }, repeat: function(){ return ['Repeat violators', pageRepeat()]; },
    officers: function(){ return ['Most active officers', pageOfficers()]; }, org: function(){ return ['Organization chart', pageOrg()]; }, roster: function(){ return ['Duty roster', pageRoster(q)]; }, gallery: function(){ return ['Good practice photos', pageGallery()]; }, worker: function(){ return ['Worker record', pageWorker(id)]; }
  }[a] || function(){ return [null, pageHome(), null, 1]; };
}
var cap = function(s){ return s.charAt(0).toUpperCase() + s.slice(1); };
function chrome(title, isTab){
  $('#top').innerHTML = '<div class="bar' + (title && !isTab ? ' sub' : '') + '">' + (title ? (isTab ? '' : '<button class="ib" data-act="back" aria-label="Back">' + ic('chevron-left') + '</button>') + '<h1>' + esc(title) + '</h1>' : '<h1 class="brand"><img class="mark" src="/app/mark-wide.png" alt="MBL" width="103" height="27"><span>HSE statistics</span></h1>')
    + (cur.path === '/find' ? '' : '<a class="ib" href="#/find" aria-label="Search everything">' + ic('search') + '</a>') + '</div>';
  $('#tabs').innerHTML = '<div>' + TABS.map(function(t){ return '<a href="' + t[0] + '"' + (t[3].test(cur.path) ? ' aria-current="page"' : '') + '>' + '<span>' + ic(t[2]) + '</span>' + t[1] + '</a>'; }).join('') + '</div>';
  document.title = (title ? title + ', ' : '') + 'MBL HSE';
}
function draw(keep){
  if(keep && sheet && sheet.open) return;
  cur = parse();
  if(!D){ drawLoad(); return; }
  var act = document.activeElement, fid = keep && act && act.id, y = window.scrollY, out = route(cur); if(typeof out === 'function') out = out();
  if(keep && fid && /^(q|tq|fq)$/.test(fid)) return; // never redraw under someone typing
  chrome(out[0], out[3]);
  var v = $('#view'), fresh = cur.path !== lastPath && !quiet; lastPath = cur.path; quiet = false;
  clearTimeout(enterT); v.classList.remove('enter');
  v.innerHTML = out[1];
  if(fresh && !calm()){ v.classList.add('enter'); enterT = setTimeout(function(){ v.classList.remove('enter'); }, 2000); }
  gear(v);
  if(out[2] === 'incidents') drawInc(+cur.path.split('/')[3]);
  watch();
  if(keep) window.scrollTo(0, y);
}
var lastPath = '', quiet = false, enterT;
function calm(){ return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches; }

/* numbers gear up: from zero the first time they are seen, from the old value when new data or another building comes in */
var shown = {}, live = [], gearOn = 0, gearSee = null;
function gear(root){
  var seen = {}, wait = [], H = document.documentElement.clientHeight;
  if(gearSee) gearSee.disconnect();
  if(calm() || !('IntersectionObserver' in window)) return;
  live = [];
  Array.prototype.forEach.call(root.querySelectorAll('[data-n]'), function(e){
    var full = e.textContent, m = /^([\d,]+(?:\.(\d+))?)(%?)$/.exec(full); if(!m) return;
    var k = cur.path + '|' + e.dataset.n, to = parseFloat(m[1].replace(/,/g, '')); seen[k] = (seen[k] || 0) + 1; k += '|' + seen[k];
    var x = {e: e, k: k, a: shown[k] || 0, b: to, d: (m[2] || '').length, s: m[3], full: full, ms: e.className === 'big' ? 2100 : 1500};
    if(x.a === to) return;
    var top = e.getBoundingClientRect().top;
    if(top < H) startGear(x, Math.min(live.length, 6) * 70); else { e.gear = x; wait.push(e); }
  });
  if(!wait.length) return;
  gearSee = new IntersectionObserver(function(l, ob){ l.forEach(function(i){ if(i.isIntersecting && i.target.gear){ startGear(i.target.gear, 0); i.target.gear = null; ob.unobserve(i.target); } }); }, {rootMargin: '0px 0px 60px 0px'});
  wait.forEach(function(e){ gearSee.observe(e); });
}
function startGear(x, late){
  if(x.e.className !== 'big' && x.e.className !== 'v') x.e.style.minWidth = (x.full.replace(/\D/g, '').length + (x.full.split(',').length - 1) * .45) + 'ch'; // words beside it stay put
  x.t = performance.now() + late; put1(x, x.a); live.push(x);
  if(!gearOn) gearOn = requestAnimationFrame(turn);
}
function put1(x, v){ shown[x.k] = v; x.e.textContent = v === x.b ? x.full : v.toLocaleString('en-US', {minimumFractionDigits: x.d, maximumFractionDigits: x.d}) + x.s; }
function turn(now){
  live = live.filter(function(x){
    if(!x.e.isConnected) return false;
    var p = Math.max(0, Math.min(1, (now - x.t) / x.ms)), f = Math.pow(10, x.d), q = 1 - Math.pow(1 - Math.pow(p, 1.7), 3.4); // pulls away, then settles
    put1(x, p === 1 ? x.b : Math.round((x.a + (x.b - x.a) * q) * f) / f);
    if(p === 1) x.e.style.minWidth = '';
    return p < 1;
  });
  gearOn = live.length ? requestAnimationFrame(turn) : 0;
}
function watch(){
  var e = $('#end'); if(!e || !('IntersectionObserver' in window)) return;
  new IntersectionObserver(function(x, ob){ if(!e.isConnected){ ob.disconnect(); return; } if(!x[0].isIntersecting) return; more(); if(LIST.n >= LIST.idx.length) ob.disconnect(); }, {rootMargin: '900px'}).observe(e);
}
function more(){ var b = $('#recs'); if(!b || LIST.n >= LIST.idx.length) return; b.insertAdjacentHTML('beforeend', LIST.idx.slice(LIST.n, LIST.n + 40).map(function(i){ return rec(LIST.k, i); }).join('')); LIST.n += 40; }
function drawLoad(){
  chrome(null, 1);
  $('#view').innerHTML = '<div class="load" role="status"><b>Getting the published records</b><br><span id="prog">Connecting</span></div><div class="sk" style="height:150px"></div><div class="sk" style="height:180px"></div><div class="sk" style="height:260px"></div>';
}
function drawFail(){
  chrome(null, 1);
  $('#view').innerHTML = '<div style="height:20px"></div>' + empty('wifi-off', 'Could not load the records', 'Check your connection. After the first load the app also works offline.', '<div class="btns"><button class="btn go" data-act="retry">Try again</button></div>');
}
function navigate(){
  var was = cur.path + qs(cur.q); pos[was] = {y: window.scrollY, n: LIST.n};
  closeSheet(true);
  var c = parse(), key = c.path + qs(c.q), back = isBack, st = history.state; isBack = false;
  if(back) depth = (st && st.d) || 0; else { if(step) depth++; history.replaceState({d: depth}, ''); }
  step = clicked = false; quiet = back;
  draw();
  var s = back && pos[key];
  if(s){ while($('#recs') && LIST.n < s.n && LIST.n < LIST.idx.length) more(); window.scrollTo(0, s.y); } else window.scrollTo(0, 0);
  if(c.path === '/find' && !back){ var i = $('#fq'); if(i) i.focus(); } else if(!back) $('#view').focus({preventScroll: true});
}
var isBack = false, clicked = false, step = false;
window.addEventListener('popstate', function(){ if(!clicked) isBack = true; });
window.addEventListener('hashchange', navigate);
try{ history.scrollRestoration = 'manual'; }catch(e){}
function setQ(q, type){ // change filters without adding a step to Back
  history.replaceState(history.state, '', '#' + cur.path + qs(q)); cur.q = q;
  if(!type) draw(true);
}

/* ---------- sheet, photo, notes ---------- */
var sheet = $('#sheet'), opener = null;
function showSheet(html, pic){ opener = document.activeElement; sheet.className = pic ? 'pic' : ''; sheet.innerHTML = html; sheet.showModal(); }
function closeSheet(){ if(sheet.open) sheet.close(); }
sheet.addEventListener('close', function(){ sheet.innerHTML = ''; if(opener && opener.isConnected) opener.focus({preventScroll: true}); });
sheet.addEventListener('click', function(e){ if(e.target === sheet) sheet.close(); });
var head = function(t){ return '<div class="dh"><h2 id="sheetTitle">' + esc(t) + '</h2><button class="ib" data-act="close" aria-label="Close">' + ic('x') + '</button></div>'; };
var fk = '';
function filterSheet(){
  var m = cur.path.split('/'), k = m[2], R = REG[k], rows = rowsOf(k), q = cur.q; fk = k;
  var h = Object.keys(R.f).filter(function(x){ return x !== 'l' && x !== 's' || k !== 'hira'; }).map(function(x){
    var o = tally(k, x, rows); if(o.length < 2 && !q[x]) return '';
    if(o.length > 12) o.sort(function(a, b){ return a[0].localeCompare(b[0]); });
    return '<label class="f">' + esc(R.f[x][0]) + '<select data-f="' + x + '"><option value="">All</option>' + o.map(function(v){ return '<option value="' + esc(v[0]) + '"' + (txt(q[x]) === v[0] ? ' selected' : '') + '>' + esc(v[0]) + ' (' + fmt(v[1]) + ')</option>'; }).join('') + '</select></label>'; }).join('');
  if(R.date){ var ms = count(rows, function(r){ return dk(r[R.date]).slice(0, 7); }); h += '<label class="f">Month<select data-f="m"><option value="">All</option>' + Object.keys(ms).sort().reverse().map(function(x){ return '<option value="' + x + '"' + (q.m === x ? ' selected' : '') + '>' + mShow(x, 1) + ' (' + fmt(ms[x]) + ')</option>'; }).join('') + '</select></label>'; }
  showSheet(head('Filter ' + R.name.toLowerCase()) + '<div class="db">' + h + '<div class="btns"><button class="btn" data-act="clear">Clear all</button><button class="btn go" data-act="apply"></button></div></div>');
  countSheet();
}
function sheetQ(){ var q = {v: 'list', q: cur.q.q}; if(fk === 'hira'){ q.l = cur.q.l; q.s = cur.q.s; } sheet.querySelectorAll('select').forEach(function(s){ q[s.dataset.f] = s.value; }); return q; }
function countSheet(){ var n = filtered(fk, sheetQ()).length; $('[data-act=apply]', sheet).textContent = n ? 'Show ' + pl(n, REG[fk].one, REG[fk].many) : 'No records match'; }
sheet.addEventListener('change', countSheet);
var nt;
function note(s){ var n = $('#note'); n.textContent = s; n.classList.add('on'); clearTimeout(nt); nt = setTimeout(function(){ n.classList.remove('on'); }, 3200); }

/* ---------- touches ---------- */
document.addEventListener('click', function(e){
  var a = e.target.closest('a[href^="#"]'), b = e.target.closest('button');
  if(a){
    if(e.ctrlKey || e.metaKey) return;
    if(a.hasAttribute('data-swap')){ e.preventDefault(); if(a.getAttribute('aria-current')) return; clicked = true; location.replace(a.getAttribute('href')); return; }
    if(a.getAttribute('href') === (location.hash || '#/')){ window.scrollTo(0, 0); return; }
    clicked = step = true; return;
  }
  if(!b) return;
  if(b.dataset.plot != null){ plot = b.dataset.plot; var x = $('.plots').scrollLeft; draw(true); $('.plots').scrollLeft = x; var nb = $('[data-plot="' + plot + '"]'); nb.focus({preventScroll: true}); nb.scrollIntoView({block: 'nearest', inline: 'nearest'}); return; }
  if(b.dataset.more){ open[b.dataset.more] = !open[b.dataset.more]; draw(true); return; }
  if(b.dataset.drop){ var q = Object.assign({}, cur.q); delete q[b.dataset.drop]; setQ(q); return; }
  if(b.hasAttribute('data-pic')){ var im = $('img', b); showSheet(head('Photo') + '<img alt="' + esc(im.alt) + '" src="' + esc(im.src) + '">', 1); return; }
  switch(b.dataset.act){
    case 'back': if(depth > 0) history.back(); else { clicked = true; location.replace(/^\/people/.test(cur.path) ? '#/people/' + cur.path.split('/')[2] : /^\/(team|medic)/.test(cur.path) ? '#/team' : /^\/r\/\w+\/\d/.test(cur.path) ? '#' + cur.path.replace(/\/\d+$/, '') : '#/'); } break;
    case 'filter': filterSheet(); break;
    case 'close': closeSheet(); break;
    case 'apply': var s = sheetQ(); closeSheet(); setQ(s); window.scrollTo(0, 0); break;
    case 'clear': closeSheet(); setQ({v: 'list'}); window.scrollTo(0, 0); break;
    case 'theme': pick(b.dataset.k, D.theme); setTheme(D.theme); $('#themes').innerHTML = themeCard(); $('#themes [aria-checked=true]').focus({preventScroll: true}); break;
    case 'refresh': note('Checking for new data'); refresh(true); break;
    case 'retry': drawLoad(); refresh(); break;
  }
});
var ty;
document.addEventListener('input', function(e){
  var i = e.target.id; if(!/^(q|tq|fq)$/.test(i)) return;
  clearTimeout(ty); ty = setTimeout(function(){
    var q = Object.assign({}, cur.q, {q: $('#' + i) ? $('#' + i).value : ''}); setQ(q, 1);
    $('#res').innerHTML = i === 'tq' ? teamList(q) : i === 'fq' ? findRes(q.q) : results(cur.path.split('/')[2], q); watch();
  }, i === 'fq' ? 280 : 160);
});
document.addEventListener('keydown', function(e){ if(e.key === 'Enter' && e.target.type === 'search') e.target.blur(); });
function scrub(e){
  var s = e.target.closest && e.target.closest('[data-trend]'); if(!s) return;
  var t = trends[s.dataset.trend], b = s.getBoundingClientRect(), px = e.clientX / window.innerWidth * document.documentElement.getBoundingClientRect().width, n = t.list.length - 1, i = Math.max(0, Math.min(n, Math.round((px - b.left) / b.width * n))), x = i / Math.max(n, 1) * 340, id = s.dataset.trend;
  $('#' + id + 'd').textContent = dShow(t.list[i][0]); $('#' + id + 'v').textContent = fmt(t.list[i][1]) + ' ' + t.unit;
  var l = $('#' + id + 'x'); l.setAttribute('x1', x); l.setAttribute('x2', x);
}
document.addEventListener('pointermove', scrub); document.addEventListener('pointerdown', scrub);
window.addEventListener('online', function(){ if(D) check(); else refresh(); });
document.addEventListener('visibilitychange', function(){ if(!document.hidden && D) check(); });
setInterval(function(){ if(!document.hidden && D) check(); }, 60000);

/* ---------- start ---------- */
window.MBL_APP = {calc: function(){ return {performers: performers(), scorecards: scorecards(), repeats: repeats(), rows: rowsOf, equipState: equipState, hours: hours, people: people, periods: periods, filtered: filtered}; }};
depth = (history.state && history.state.d) || 0;
draw();
get('core').then(function(c){
  if(!c || !c.appData) return refresh();
  return Promise.all([get('photos'), get('meta')]).then(function(x){ adopt(c, x[0], x[1]); draw(); return check(); });
});
// A new version of the app is looked for on opening, on coming back to it and every 10 minutes
if('serviceWorker' in navigator){
  var swc = navigator.serviceWorker, reg = null, looked = Date.now(), had = !!swc.controller;
  var look = function(){ if(!reg || document.hidden || Date.now() - looked < 15000) return; looked = Date.now(); reg.update().catch(function(){}); };
  swc.register('/app/sw.js', {scope: '/app/', updateViaCache: 'none'}).then(function(r){ reg = r; }).catch(function(){});
  // The new version is ready: show it (the service worker normally does this first)
  swc.addEventListener('controllerchange', function(){ if(had) setTimeout(function(){ location.reload(); }, 1200); had = true; });
  document.addEventListener('visibilitychange', look); window.addEventListener('focus', look); window.addEventListener('online', look);
  setInterval(function(){ if(Date.now() - looked > 600000) look(); }, 60000);
}
})();
