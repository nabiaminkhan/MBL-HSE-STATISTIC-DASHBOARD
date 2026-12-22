/* MBL HSE Dashboard — Interactive 3D Body Map
 * ------------------------------------------------------------------
 * Used by:  OUR CLINIC page      -> mblBodyMapMountClinic()
 *           INCIDENT TRACKER page -> mblBodyMapMountIncidents(subKey)
 *
 * Every report that names a body part / complaint is counted on that area of a
 * rotatable 3D human body. The area glows by number of reports and has one
 * numbered label at the side, joined to the spot by a line. Click a label (or
 * the body) to list the reports of that area; click a report and the body turns
 * to its spot, marked with a target.
 *
 * The body is a real, photo-scanned human model (models/human_body.glb, A-pose,
 * 1.82 m, +Z front, anatomical LEFT = +X) described by bodymap-model.json, which
 * also holds the anchor for every body region. Three.js, OrbitControls and
 * GLTFLoader are loaded lazily from /vendor (same-origin, cached by sw.js).
 *
 * The same body can be seen four ways: Full body (all reports), Muscles (muscle
 * cases), Skeleton (bone and joint cases) and X-ray (internal illness, with the
 * organs); layersOf() decides where a report belongs. The bones, muscles and
 * organs (models/body_skeleton, body_muscles, body_organs .glb) stand in the same pose and are fetched only when one of those views is opened. Credits
 * and licence: models/CREDITS.md.
 * Nothing is stored or published by this module - it only reads the rows
 * already held in APP_DATA.
 */
(function(){
'use strict';

/* ------------------------------------------------------------------ */
/* Lazy loader                                                         */
/* ------------------------------------------------------------------ */
var threePromise = null;
function loadScript(src){
  return new Promise(function(res, rej){
    var s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = res; s.onerror = function(){ rej(new Error('Failed to load '+src)); };
    document.head.appendChild(s);
  });
}
function loadThree(){
  if(window.THREE && window.THREE.OrbitControls && window.THREE.GLTFLoader) return Promise.resolve(window.THREE);
  if(threePromise) return threePromise;
  threePromise = loadScript('vendor/three.min.js')
    .then(function(){ return loadScript('vendor/OrbitControls.js'); })
    .then(function(){ return loadScript('vendor/GLTFLoader.js'); })
    .then(function(){ return window.THREE; })
    .catch(function(e){ threePromise = null; throw e; });
  return threePromise;
}

/* ------------------------------------------------------------------ */
/* Human model: manifest (bodymap-model.json) + GLB (models/)          */
/* The manifest names the .glb and can fine-tune every body region     */
/* anchor (pos / dir / zoom / off / nrm) without touching this file.   */
/* The binary is fetched once and parsed per widget, so closing a      */
/* widget can free its GPU memory without breaking the next one.       */
/* ------------------------------------------------------------------ */
var MODEL_MANIFEST = 'bodymap-model.json';
var modelPromise = null;
function loadModelData(){
  if(modelPromise) return modelPromise;
  modelPromise = fetch(MODEL_MANIFEST, {cache:'no-cache'})
    .then(function(r){ if(!r.ok) throw new Error(MODEL_MANIFEST + ' ' + r.status); return r.json(); })
    .then(function(meta){
      return fetch(meta.file).then(function(r){
        if(!r.ok) throw new Error(meta.file + ' ' + r.status);
        return r.arrayBuffer();
      }).then(function(buf){ return {meta:meta, buf:buf}; });
    })
    .catch(function(e){ modelPromise = null; throw e; });
  return modelPromise;
}
function parseModel(THREE, data){
  return new Promise(function(res, rej){
    new THREE.GLTFLoader().parse(data.buf.slice(0), '', res, rej);
  });
}
/* Bones and muscles: each file is fetched once, on first use */
var ANAT_FILES = {bones:'models/body_skeleton.glb', muscles:'models/body_muscles.glb', organs:'models/body_organs.glb'};
var anatPromises = {};
function loadAnatomy(kind){
  if(!anatPromises[kind]){
    anatPromises[kind] = fetch(ANAT_FILES[kind]).then(function(r){
      if(!r.ok) throw new Error(ANAT_FILES[kind] + ' ' + r.status);
      return r.arrayBuffer();
    }).catch(function(e){ delete anatPromises[kind]; throw e; });
  }
  return anatPromises[kind];
}
function applyManifest(meta){
  var rg = meta && meta.regions;
  if(!rg) return;
  Object.keys(rg).forEach(function(k){
    if(!REGIONS[k]) return;
    ['pos', 'dir', 'zoom', 'off', 'nrm'].forEach(function(f){ if(rg[k][f] !== undefined) REGIONS[k][f] = rg[k][f]; });
  });
}

/* ------------------------------------------------------------------ */
/* Body regions (model: 1.82 m tall, faces +Z, anatomical LEFT = +X)   */
/* kind: sym = always left/right, opt = centre unless a side is given, */
/*       ctr = centre only                                             */
/* ------------------------------------------------------------------ */
var REGIONS = {
  head:      {label:'Head', kind:'ctr', pos:[0,1.74,-0.01], dir:[0,0.18,1], zoom:1.3},
  eye:       {label:'Eye', kind:'sym', pos:[0.036,1.683,0.05], dir:[0,0,1], zoom:1.2, nrm:'dir'},
  ear:       {label:'Ear', kind:'sym', pos:[0.05,1.655,-0.02], dir:[1,0,0], zoom:1.2},
  nose:      {label:'Nose', kind:'ctr', pos:[0,1.647,0.05], dir:[0,0,1], zoom:1.2},
  mouth:     {label:'Mouth / Teeth / Jaw', kind:'ctr', pos:[0,1.607,0.05], dir:[0,-0.1,1], zoom:1.2},
  face:      {label:'Face', kind:'sym', pos:[0.045,1.635,0.05], dir:[0.3,0,1], zoom:1.2},
  neck:      {label:'Neck', kind:'ctr', pos:[0,1.515,-0.02], dir:[0,0,1], zoom:1.3},
  throat:    {label:'Throat', kind:'ctr', pos:[0,1.535,-0.02], dir:[0,0,1], zoom:1.3},
  shoulder:  {label:'Shoulder', kind:'sym', pos:[0.17,1.4,-0.04], dir:[0.35,1,0.1], zoom:1.3},
  upper_arm: {label:'Upper Arm', kind:'sym', pos:[0.236,1.297,-0.045], dir:[0.35,0,0.94], zoom:1.3},
  elbow:     {label:'Elbow', kind:'sym', pos:[0.296,1.171,-0.032], dir:[0.6,0,0.8], zoom:1.3},
  forearm:   {label:'Forearm', kind:'sym', pos:[0.358,1.068,0], dir:[0.35,0,0.94], zoom:1.2},
  wrist:     {label:'Wrist', kind:'sym', pos:[0.42,0.965,0.037], dir:[0.2,0,1], zoom:1.3},
  hand:      {label:'Hand', kind:'sym', pos:[0.447,0.915,0.045], dir:[0.1,0,1], zoom:1.3},
  finger:    {label:'Finger / Thumb', kind:'sym', pos:[0.49,0.822,0.054], dir:[0.6,0,0.8], zoom:1.2},
  chest:     {label:'Chest', kind:'opt', pos:[0,1.31,0], dir:[0,0,1], zoom:1.7, off:0.075},
  upper_back:{label:'Upper Back', kind:'opt', pos:[0,1.31,0], dir:[0,0,-1], zoom:1.7, off:0.075},
  lower_back:{label:'Lower Back', kind:'opt', pos:[0,1.08,0], dir:[0,0,-1], zoom:1.7, off:0.07},
  abdomen:   {label:'Abdomen / Stomach', kind:'opt', pos:[0,1.1,0], dir:[0,0,1], zoom:1.7, off:0.07},
  pelvis:    {label:'Groin / Pelvis', kind:'ctr', pos:[0,0.9,0], dir:[0,-0.25,1], zoom:1.7},
  buttock:   {label:'Buttock', kind:'opt', pos:[0,0.9,0], dir:[0,0,-1], zoom:1.7, off:0.08},
  hip:       {label:'Hip', kind:'sym', pos:[0.1,0.95,0], dir:[0.55,0.1,0.83], zoom:1.6},
  thigh:     {label:'Thigh', kind:'sym', pos:[0.09,0.71,0.01], dir:[0.2,0,1], zoom:1.6},
  knee:      {label:'Knee', kind:'sym', pos:[0.106,0.503,0.007], dir:[0,0,1], zoom:1.2},
  shin:      {label:'Lower Leg / Shin', kind:'sym', pos:[0.118,0.3,0], dir:[0,0,1], zoom:1.4},
  calf:      {label:'Calf', kind:'sym', pos:[0.115,0.36,0], dir:[0,0,-1], zoom:1.4},
  ankle:     {label:'Ankle', kind:'sym', pos:[0.13,0.09,-0.03], dir:[0.5,0,0.8], zoom:1.3},
  foot:      {label:'Foot / Heel', kind:'sym', pos:[0.145,0.05,0.06], dir:[0,1,0.5], zoom:1.3},
  toe:       {label:'Toe', kind:'sym', pos:[0.17,0.03,0.15], dir:[0,1,0.4], zoom:1.2},
  general:   {label:'General / Whole body', kind:'ctr', pos:[0,1.2,0], dir:[0,0,1], zoom:3.2}
};

/* What lies under each body area: spot = [radius in metres, push from the
   anchor towards the surface]; b = bones, m = muscles and tendons, in plain words. */
var ANATOMY = {
  head:      {spot:[0.13,0.00], b:'Skull: forehead, top, side and back plates', m:'Forehead and temple muscles, scalp tendon', o:'Brain'},
  eye:       {spot:[0.045,0.07], b:'Eye socket: cheekbone and forehead bone', m:'Eye-closing muscle (orbicularis oculi)', o:'Eyeball'},
  ear:       {spot:[0.05,0.03], b:'Temple and ear bone (temporal)', m:'Temple muscle (temporalis)'},
  nose:      {spot:[0.04,0.08], b:'Nose bone (nasal), upper jaw', m:'Nose muscles', o:'Nose lining and passages'},
  mouth:     {spot:[0.055,0.06], b:'Teeth, upper jaw (maxilla), lower jaw (mandible)', m:'Lip and cheek muscles, jaw muscle (masseter)', o:'Tongue'},
  face:      {spot:[0.06,0.05], b:'Cheekbone, upper jaw, lower jaw', m:'Cheek, smile and jaw muscles'},
  neck:      {spot:[0.085,0.00], b:'Neck bones C1 to C7', m:'Side neck muscle (sternocleidomastoid), upper trapezius', o:'Throat, thyroid gland'},
  throat:    {spot:[0.06,0.05], b:'Throat bone (hyoid), voice box', m:'Throat muscles, side neck muscle', o:'Throat (pharynx), windpipe, food pipe'},
  shoulder:  {spot:[0.10,0.00], b:'Collarbone, shoulder blade, top of the upper arm bone', m:'Shoulder muscle (deltoid), rotator cuff'},
  upper_arm: {spot:[0.12,0.00], b:'Upper arm bone (humerus)', m:'Biceps, triceps'},
  elbow:     {spot:[0.075,0.00], b:'Ends of the upper arm bone, radius and ulna', m:'Biceps and triceps tendons, forearm muscles'},
  forearm:   {spot:[0.105,0.00], b:'Forearm bones: radius and ulna', m:'Wrist and finger muscles (flexors and extensors)'},
  wrist:     {spot:[0.05,0.00], b:'8 small wrist bones, ends of the radius and ulna', m:'Wrist band and finger tendons'},
  hand:      {spot:[0.07,0.00], b:'5 hand bones (metacarpals)', m:'Thumb pad, palm and little finger muscles'},
  finger:    {spot:[0.14,-0.02], b:'Finger bones: 3 in each finger, 2 in the thumb', m:'Finger tendons'},
  chest:     {spot:[0.17,0.07], b:'Ribs and breastbone (sternum)', m:'Chest muscle (pectoralis), rib muscles', o:'Lungs, heart, airways'},
  upper_back:{spot:[0.17,0.09], b:'Upper back bones T1 to T12, back of the ribs, shoulder blades', m:'Trapezius, rhomboids, latissimus dorsi'},
  lower_back:{spot:[0.12,0.06], b:'Lower back bones L1 to L5, base of the spine (sacrum)', m:'Spine muscles (erector spinae), latissimus dorsi', o:'Kidneys'},
  abdomen:   {spot:[0.15,0.09], b:'No bone in front: the spine lies behind', m:'Front and side belly muscles (abdominals)', o:'Stomach, liver, intestines, pancreas, spleen'},
  pelvis:    {spot:[0.12,0.03], b:'Hip bones (pelvis), base of the spine', m:'Inner thigh muscles, hip bending muscle', o:'Bladder'},
  buttock:   {spot:[0.13,0.07], b:'Hip bone, tailbone (coccyx)', m:'Buttock muscle (gluteus maximus)'},
  hip:       {spot:[0.11,0.02], b:'Hip bone (pelvis), top of the thigh bone', m:'Side hip muscle (gluteus medius), hip bending muscle'},
  thigh:     {spot:[0.17,0.00], b:'Thigh bone (femur)', m:'Front thigh (quadriceps), back thigh (hamstrings)'},
  knee:      {spot:[0.085,0.00], b:'Kneecap (patella), ends of the thigh and shin bones', m:'Front thigh tendon and kneecap bands'},
  shin:      {spot:[0.15,0.02], b:'Shin bone (tibia), outer leg bone (fibula)', m:'Shin muscle (tibialis anterior)'},
  calf:      {spot:[0.14,0.02], b:'Back of the shin bone (tibia) and fibula', m:'Calf muscles (gastrocnemius and soleus)'},
  ankle:     {spot:[0.065,0.00], b:'Ankle bone (talus), heel bone, ends of the tibia and fibula', m:'Achilles tendon, ankle bands'},
  foot:      {spot:[0.13,0.00], b:'Heel bone, mid-foot bones, 5 metatarsals', m:'Sole muscles and toe tendons'},
  toe:       {spot:[0.075,0.00], b:'Toe bones: 3 in each toe, 2 in the big toe', m:'Toe tendons'}
};
var MODES = [['skin', 'Full body', 'fa-person'], ['muscles', 'Muscles', 'fa-dumbbell'], ['bones', 'Skeleton', 'fa-bone'], ['xray', 'X-ray', 'fa-x-ray']];
var savedMode = {};        // keeps the chosen view when a page redraws its map
var MODE_LAYER = {muscles:'muscle', bones:'bone', xray:'inside'};
var MODE_WORD = {muscles:'muscle', bones:'bone', xray:'internal'};
var HEAT = ['#ffc93c', '#ff8a1f', '#f0341c'];   // few -> many reports
var SHORT = {mouth:'Mouth', abdomen:'Abdomen', pelvis:'Pelvis', finger:'Finger', shin:'Lower leg', foot:'Foot', general:'Whole body', upper_arm:'Upper arm', upper_back:'Upper back', lower_back:'Lower back'};
var HI_COLOR = '#ff7a00';  // affected area in the anatomy views

/* Which view shows a report besides Full body: bone and joint cases on the
   skeleton, muscle / tendon cases on the muscles, internal illness on the X-ray.
   Cuts, burns, rashes and other surface cases stay on the full body only. */
var BONE_RE = /\b(fractur\w*|broke|broken|dislocat\w*|bones?|joints?|arthr\w*|osteo\w*|gout|crush\w*|amputat\w*|tooth\w*|teeth|dental|molars?|spondyl\w*|dis[ck]s?|slipped\s*dis[ck])\b/;
var MUSCLE_RE = /\b(musc\w*|musculo\w*|strain\w*|sprain\w*|cramp\w*|spasm\w*|myalgia|stiff\w*|tendon\w*|tendin\w*|ligament\w*|pulled|twist\w*|sciatica|lumbago|bruis\w*|contusion\w*|swell\w*|swollen|body\s*(aches?|pains?)|back\s*(aches?|pains?))\b/;
var SKIN_RE = /\b(cuts?|lacerat\w*|abrasion\w*|graz\w*|scratch\w*|wounds?|burns?|burnt|scald\w*|rash\w*|itch\w*|skin|blister\w*|bites?|bitten|stings?|splinter\w*|punctur\w*|foreign\s*bod\w*|dust|debris|particles?|ulcers?|boils?|abscess\w*|dressing)\b/;
var INSIDE_RE = /\b(kidneys?|renal|urin\w*|uti|stones?|fever|flu|influenza|infect\w*|cough\w*|breath\w*|asthma\w*|hypertens\w*|diabet\w*|headaches?|migraine|dizz\w*|vertigo|concussion|gastr\w*|vomit\w*|nausea|diarr\w*)\b/;
var HOME_LAYER = {head:'inside', eye:'inside', ear:'inside', nose:'inside', throat:'inside', chest:'inside', abdomen:'inside', pelvis:'inside', general:'inside',
  mouth:'bone', elbow:'bone', wrist:'bone', hand:'bone', finger:'bone', hip:'bone', knee:'bone', ankle:'bone', foot:'bone', toe:'bone',
  face:'muscle', neck:'muscle', shoulder:'muscle', upper_arm:'muscle', forearm:'muscle', upper_back:'muscle', lower_back:'muscle', buttock:'muscle', thigh:'muscle', calf:'muscle', shin:'muscle'};
function layersOf(text, regions){
  if(!regions.length) return [];
  var t = String(text || '').toLowerCase().replace(/\b(no|not|without|denies|nil)\s+(any\s+|evidence\s+of\s+|signs?\s+of\s+)?[a-z]+/g, ' ');
  var trunk = regions.every(function(g){ return g.key === 'abdomen' || g.key === 'chest'; });
  var out = [];
  if(BONE_RE.test(t)) out.push('bone');
  if(MUSCLE_RE.test(t) && !(trunk && !/musc|strain|bruis|contus/.test(t))) out.push('muscle');   // stomach cramps are internal
  if(INSIDE_RE.test(t)) out.push('inside');
  if(!out.length && !SKIN_RE.test(t)){
    regions.forEach(function(g){ var l = HOME_LAYER[g.key]; if(l && out.indexOf(l) < 0) out.push(l); });
  }
  return out;
}

/* Keyword rules. Order matters: a matched phrase is blanked out so later,
   broader rules (e.g. "back", "arm") cannot match it again.             */
var RULES = [
  ['eye',       /\b(eyes?|ocular|cornea\w*|conjunctiv\w*|vision|retina\w*|eyelids?|arc\s*eye|welding\s*flash)\b/],
  ['ear',       /\b(ears?|hearing|tinnitus|earache|eardrum)\b/],
  ['nose',      /\b(nose|nasal|nosebleed|epistaxis|sinus\w*|rhinitis)\b/],
  ['mouth',     /\b(mouth|teeth|tooth\w*|dental|jaw|lips?|tongue|gums?)\b/],
  ['face',      /\b(face|facial|cheeks?|chin)\b/],
  ['head',      /\b(head|headache|head\s*ache|forehead|scalp|skull|migraine|dizz\w*|vertigo|concussion|faint\w*|syncope)\b/],
  ['throat',    /\b(throat|tonsil\w*|laryn\w*|pharyn\w*|hoarse\w*|swallow\w*)\b/],
  ['neck',      /\b(neck|cervical|nape|whiplash)\b/],
  ['upper_back',/\b(upper\s*back|thoracic|scapula\w*|shoulder\s*blades?)\b/],
  ['shoulder',  /\b(shoulders?|clavicle|collar\s*bone|rotator)\b/],
  ['forearm',   /\b(fore\s*arms?|radius|ulna)\b/],
  ['upper_arm', /\b(upper\s*arms?|arms?|biceps?|triceps?|humerus)\b/],
  ['elbow',     /\belbows?\b/],
  ['wrist',     /\bwrists?\b/],
  ['finger',    /\b(fingers?|thumbs?|fingertips?|index|nails?)\b/],
  ['hand',      /\b(hands?|palms?|knuckles?)\b/],
  ['chest',     /\b(chest|ribs?|rib\s*cage|breath\w*|cough\w*|asthma\w*|lungs?|respirat\w*|heart|cardiac|palpitation\w*|hypertension|blood\s*pressure|bp|sternum|pectoral)\b/],
  ['lower_back',/\b(lower\s*back|lumbar|lumbago|back|spine|spinal|sciatica|kidneys?|renal|flank|coccyx|tailbone)\b/],
  ['abdomen',   /\b(abdom\w*|stomach|belly|gastr\w*|vomit\w*|nausea|diarr\w*|colic|epigastr\w*|dyspepsia|constipat\w*|acidity|indigestion|gas|bloating|appendic\w*|liver)\b/],
  ['pelvis',    /\b(groin|pelvi\w*|genital\w*|hernia|urin\w*|bladder|uti|testic\w*|inguinal)\b/],
  ['buttock',   /\b(buttocks?|gluteal|glutes?)\b/],
  ['hip',       /\bhips?\b/],
  ['thigh',     /\b(thighs?|hamstrings?|quadricep\w*|femur)\b/],
  ['knee',      /\b(knees?|patella|kneecap|meniscus|acl)\b/],
  ['calf',      /\b(calf|calves)\b/],
  ['toe',       /\btoes?\b/],
  ['foot',      /\b(foot|feet|heel|soles?|plantar)\b/],
  ['ankle',     /\bankles?\b/],
  ['shin',      /\b(shins?|legs?|tibia|lower\s*leg)\b/],
  ['general',   /\b(fever|flu|influenza|cold|fatigue|weak\w*|heat\s*(stress|stroke|exhaustion|rash)?|heatstroke|dehydrat\w*|sun\s*stroke|allerg\w*|rash\w*|skin|itch\w*|body\s*(ache|aches|pain|pains)|malaise|musculo\w*|muscular|muscle\s*(aches?|pains?)|myalgia|diabet\w*|glucose|sugar|burns?|whole\s*body|multiple|general|unwell|sick|bruis\w*)\b/]
];
var SUPPRESS = { finger:'hand', toe:'foot' };   // more specific region wins
var NONE_RE = /^\s*(none|n\/?a|nil|no|not\s*applicable|not\s*reported|-+|#value!?)\s*$/i;

function sideOf(txt){
  var l = /\b(left|lt\.?)\b/.test(txt), r = /\b(right|rt\.?)\b/.test(txt);
  if(/\b(both|bilateral|b\/l)\b/.test(txt) || (l && r)) return 'B';
  if(l) return 'L';
  if(r) return 'R';
  return null;
}
/* text -> [{key, side}] (side: 'L' | 'R' | 'B' | null) */
function regionsFromText(text){
  text = String(text == null ? '' : text).toLowerCase().replace(/b\/l/g, 'bilateral');
  if(!text.trim() || NONE_RE.test(text)) return [];
  var wholeSide = sideOf(text);
  var wholeSingle = (wholeSide === 'L' || wholeSide === 'R') ? wholeSide : null;
  var clauses = text.split(/[,;|\/&\n]|\band\b|\bwith\b|\.\s/);
  var out = [], seen = {};
  clauses.forEach(function(c){
    if(!c.trim()) return;
    var cs = sideOf(c) || wholeSingle || (wholeSide === 'B' ? 'B' : null);
    var work = c, hits = [];
    RULES.forEach(function(rule){
      var re = new RegExp(rule[1].source, 'g'), m, any = false;
      while((m = re.exec(work))){
        any = true;
        work = work.slice(0, m.index) + new Array(m[0].length + 1).join(' ') + work.slice(m.index + m[0].length);
      }
      if(any) hits.push(rule[0]);
    });
    var specific = hits.filter(function(k){ return k !== 'general'; });
    if(specific.length) hits = specific;
    hits.forEach(function(k){
      if(SUPPRESS[k] && hits.indexOf(SUPPRESS[k]) >= 0) hits = hits.filter(function(x){ return x !== SUPPRESS[k]; });
    });
    hits.forEach(function(k){
      var id = k + '|' + (cs || '');
      if(seen[id]) return; seen[id] = 1;
      out.push({key:k, side:cs});
    });
  });
  var hasSpecific = out.some(function(o){ return o.key !== 'general'; });
  if(hasSpecific) out = out.filter(function(o){ return o.key !== 'general'; });
  return out.slice(0, 4);
}
function sideName(s){ return s === 'L' ? 'Left ' : s === 'R' ? 'Right ' : s === 'B' ? 'Both ' : ''; }
function regionLabel(key, side){
  var r = REGIONS[key]; if(!r) return key;
  return (r.kind === 'ctr' ? '' : sideName(side)) + r.label;
}

/* ------------------------------------------------------------------ */
/* Report builders                                                     */
/* ------------------------------------------------------------------ */
function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function tr(v){ return String(v == null ? '' : v).trim(); }
function dateOnly(v){ return tr(v).substring(0, 10); }
function short(s, n){ s = tr(s); return s.length > n ? s.substring(0, n - 1) + '…' : s; }

/* Marker colours follow the dashboard theme (bad / warning / good / other) */
function bmNear(a, b){
  var x = parseInt(String(a).slice(1), 16), y = parseInt(String(b).slice(1), 16);
  return Math.abs((x >> 16) - (y >> 16)) + Math.abs((x >> 8 & 255) - (y >> 8 & 255)) + Math.abs((x & 255) - (y & 255)) < 110;
}
function bmCol(k){
  var fb = {neg:'#ef5350', warn:'#ffa726', pos:'#66bb6a', alt:'#ab47bc', accent:'#26c6da'};
  try{
    var m = window.mblThemeMeta && window.mblThemeMeta();
    if(!m) return fb[k];
    // some themes use nearly the same colour for both; the groups must stay apart
    if(k === 'alt') return bmNear(m.palette[1], m.warn) || bmNear(m.palette[1], m.neg) ? '#4f9bd9' : m.palette[1];
    if(k === 'accent') return m.palette[0];
    return m[k] || fb[k];
  }catch(e){ return fb[k]; }
}
function bmHex(k){ return parseInt(bmCol(k).replace('#',''), 16); }
function clinicReports(rows){
  var out = (rows || []).map(function(r, i){
    var occ = tr(r['Occupational Illness Classification']);
    var non = tr(r['Non-Occupational Illness Classification']);
    var complaint = tr(r['Chief Complaint']);
    var fa = /^(y|yes)$/i.test(tr(r['First Aid Provided?']));
    var src = [complaint, non, occ].filter(Boolean).join(', ');
    var color = fa ? bmCol('neg') : (occ ? bmCol('warn') : bmCol('alt'));
    var cls = fa ? 'First aid case' : (occ ? 'Occupational illness' : 'Non-occupational / medication');
    var vitals = [];
    if(tr(r['Temperature (°C)'])) vitals.push('Temp ' + tr(r['Temperature (°C)']));
    if(tr(r['Blood Pressure'])) vitals.push('BP ' + tr(r['Blood Pressure']));
    if(tr(r['Pulse Rate (BPM)'])) vitals.push('Pulse ' + tr(r['Pulse Rate (BPM)']));
    if(tr(r['SpO₂ (%)'])) vitals.push('SpO₂ ' + tr(r['SpO₂ (%)']) + '%');
    if(tr(r['Blood Glucose (mg/dL)'])) vitals.push('Glucose ' + tr(r['Blood Glucose (mg/dL)']));
    var d = dateOnly(r['Date']) || dateOnly(r['Timestamp']);
    return {
      id: 'c' + i, i: i, color: color, cls: cls,
      title: tr(r['Patient / Employee Name']) || ('Visit #' + (i + 1)),
      sub: [d, short(complaint || non || occ, 46)].filter(Boolean).join(' · '),
      sortKey: tr(r['Timestamp']) || d,
      regions: regionsFromText(src),
      areaSource: src,
      fields: [
        ['Date / Time', [d, tr(r['Time'])].filter(Boolean).join('  ')],
        ['Patient', tr(r['Patient / Employee Name'])], ['Employee ID', tr(r['Employee ID'])],
        ['Company', tr(r['Company'])], ['Location', tr(r['Location / Area'])],
        ['Visit type', tr(r['Visit Type'])], ['Chief complaint', complaint],
        ['Vitals', vitals.join('  ·  ')],
        ['First aid', tr(r['First Aid Provided?'])],
        ['Treatment / medication', tr(r['Treatment / Medication Given'])],
        ['Occupational illness', occ], ['Non-occupational illness', non],
        ['Reporting nurse', tr(r['Reporting Nurse'])], ['Shift', tr(r['Shift'])]
      ],
      searchText: [r['Patient / Employee Name'], r['Employee ID'], r['Company'], complaint, non, occ, r['Location / Area']].join(' ').toLowerCase()
    };
  });
  out.sort(function(a, b){ return a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0; });
  return out;
}
function sevColor(sev){
  sev = tr(sev).toLowerCase();
  if(/crit|fatal|catastroph|major|high|severe|serious/.test(sev)) return bmCol('neg');
  if(/med|moder/.test(sev)) return bmCol('warn');
  if(/low|minor|negligible/.test(sev)) return bmCol('pos');
  return bmCol('accent');
}
function incidentReports(rows){
  var out = (rows || []).map(function(r, i){
    var bp = tr(r['Body Part']), inj = tr(r['Injury Type']);
    var injured = inj && !NONE_RE.test(inj);
    var regs = regionsFromText(bp), src = bp;
    if(!regs.length && injured){
      src = inj + ', ' + tr(r['Description / What Happened']);
      regs = regionsFromText(inj);
      if(!regs.length) regs = regionsFromText(tr(r['Description / What Happened']));
    }
    var d = dateOnly(r['Event Date']);
    return {
      id: 'i' + i, i: i, color: sevColor(r['Severity']), cls: 'Severity: ' + (tr(r['Severity']) || 'n/a'),
      title: [tr(r['Event Type']), tr(r['Incident Category'])].filter(Boolean).join(' · ') || ('Incident #' + (i + 1)),
      sub: [d, tr(r['Building / Area'])].filter(Boolean).join(' · '),
      sortKey: d + ' ' + tr(r['Event Time']),
      regions: regs, areaSource: src, typeText: inj + ' ' + src,
      noBodyNote: (!regs.length) ? (injured ? 'Injury recorded, but no body part could be matched' : 'No injury / body part recorded') : '',
      fields: [
        ['Record ID', tr(r['Record ID'])],
        ['Date / Time', [d, tr(r['Event Time'])].filter(Boolean).join('  ')],
        ['Event type', tr(r['Event Type'])], ['Category', tr(r['Incident Category'])],
        ['Building / Area', tr(r['Building / Area'])], ['Exact location', tr(r['Exact Location'])],
        ['Company', tr(r['Company'])], ['Severity', tr(r['Severity'])], ['Status', tr(r['Status'])],
        ['Injury type', inj], ['Body part', bp], ['No. injured', tr(r['No. Injured'])],
        ['Days lost', tr(r['Days Lost'])], ['LTI?', tr(r['LTI?'])],
        ['What happened', tr(r['Description / What Happened'])],
        ['Immediate action', tr(r['Immediate Action Taken'])],
        ['Root cause', tr(r['Root Cause'])],
        ['Corrective action', tr(r['Corrective / Preventive Action'])]
      ],
      searchText: [r['Record ID'], r['Event Type'], r['Incident Category'], r['Building / Area'], r['Company'], bp, inj, r['Description / What Happened']].join(' ').toLowerCase()
    };
  });
  out.sort(function(a, b){ return a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0; });
  return out;
}

/* ------------------------------------------------------------------ */
/* Styles (injected once)                                              */
/* ------------------------------------------------------------------ */
function ensureStyles(){
  if(document.getElementById('bmStyles')) return;
  var st = document.createElement('style'); st.id = 'bmStyles';
  st.textContent =
  '.bm-card{margin:16px 0;padding:0;overflow:hidden}' +
  '.bm-head{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:14px 16px 6px}' +
  '.bm-title{font-weight:700;font-size:15px;color:var(--text-primary);display:flex;align-items:center;gap:8px}' +
  '.bm-tools{display:flex;gap:6px;flex-wrap:wrap}' +
  '.bm-btn{font:600 11px/1 inherit;font-family:inherit;padding:8px 11px;border-radius:9px;cursor:pointer;color:var(--text-secondary);background:rgba(255,255,255,.06);border:1px solid var(--glass-border)}' +
  '.bm-btn:hover{color:var(--text-primary);border-color:rgba(var(--accent-rgb),.6)}' +
  '.bm-btn.on{color:#fff;background:rgba(var(--accent-rgb),.28);border-color:rgba(var(--accent-rgb),.7)}' +
  '.bm-hint{margin:0;padding:0 16px 12px;font-size:12px;line-height:1.5;color:var(--text-secondary)}' +
  '.bm-body{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:14px;padding:0 16px 16px}' +
  '@media(max-width:900px){.bm-body{grid-template-columns:1fr}}' +
  '.bm-stage{position:relative;height:580px;border-radius:14px;overflow:hidden;border:1px solid var(--glass-border);' +
    'background:radial-gradient(ellipse at 50% 38%,rgba(var(--accent-rgb),.20),rgba(0,0,0,.30) 70%);touch-action:none}' +
  '@media(max-width:900px){.bm-stage{height:440px}}' +
  '.bm-stage canvas{display:block;width:100%;height:100%;outline:none;cursor:grab}' +
  '.bm-stage canvas:active{cursor:grabbing}' +
  '.bm-over{position:absolute;pointer-events:none;font-size:11px;color:var(--text-muted)}' +
  '.bm-over.bl{left:12px;bottom:10px}' +
  '.bm-legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px 16px;margin-top:8px;padding:8px 11px;border-radius:10px;background:rgba(0,0,0,.2);font-size:11px;color:var(--text-secondary)}' +
  '.bm-scale{display:flex;align-items:center;gap:7px;margin-left:auto}.bm-scale u{display:block;width:74px;height:8px;border-radius:4px;background:linear-gradient(90deg,' + HEAT.join(',') + ')}' +
  '.bm-calls{position:absolute;inset:0;z-index:2;pointer-events:none;overflow:hidden}' +
  '.bm-calls svg{position:absolute;inset:0;width:100%;height:100%}' +
  '.bm-calls path{fill:none;stroke:var(--t-text-2,#8aa);stroke-width:1.1;opacity:.6}.bm-calls circle{fill:var(--t-surface,#fff);stroke:var(--t-text,#234);stroke-width:1.6}' +
  '.bm-calls g.far path{stroke-dasharray:3 3;opacity:.4}.bm-calls g.far circle{opacity:.45}' +
  '.bm-calls g.hot path{opacity:1;stroke-width:1.8;stroke:var(--t-accent,#29c)}' +
  '.bm-call{position:absolute;left:0;top:0;pointer-events:auto;cursor:pointer;display:flex;align-items:center;gap:7px;height:30px;padding:0 10px 0 3px;border-radius:15px;font:600 11.5px/1.1 inherit;font-family:inherit;white-space:nowrap;' +
    'color:var(--t-text,#fff);background:var(--t-surface,#12303a);border:1px solid var(--t-border,rgba(255,255,255,.25))}' +
  '.bm-call.rt{flex-direction:row-reverse;padding:0 3px 0 10px}' +
  '.bm-call:hover,.bm-call.on{border-color:var(--t-accent,#29c)}.bm-call:focus-visible{outline:2px solid var(--t-accent,#29c);outline-offset:1px}' +
  '.bm-ring{flex:0 0 24px;width:24px;height:24px;border-radius:50%;display:grid;place-items:center}' +
  '.bm-ring b{display:grid;place-items:center;width:18px;height:18px;border-radius:50%;font-size:10px;font-weight:700;background:var(--t-surface,#12303a);color:var(--t-text,#fff)}' +
  '.bm-ring.big{flex-basis:30px;width:30px;height:30px}.bm-ring.big b{width:23px;height:23px;font-size:10.5px}' +
  '.bm-more{position:absolute;right:12px;bottom:10px;font-size:11px;color:var(--text-muted)}' +
  '.bm-stage.xray .bm-call{background:#0b2130;border-color:#2b5a75;color:#e4f3fb}.bm-stage.xray .bm-call .bm-ring b{background:#0b2130;color:#e4f3fb}.bm-stage.xray .bm-call:hover,.bm-stage.xray .bm-call.on{border-color:#8fd0f0}' +
  '.bm-stage.xray .bm-calls path{stroke:#8fc4de}.bm-stage.xray .bm-calls circle{fill:#0b2130;stroke:#cfeaf8}.bm-stage.xray .bm-more{color:#a9c6d8}' +
  '.bm-btn .ct{font-weight:600;font-size:11px;opacity:.75}' +
  '.bm-bar{display:flex;height:8px;border-radius:4px;overflow:hidden;margin:2px 0 10px}.bm-bar i{display:block}' +
  '.bm-legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;vertical-align:-1px}' +
  '.bm-label{position:absolute;left:0;top:0;z-index:3;pointer-events:none;max-width:210px;padding:7px 10px;border-radius:10px;font-size:12px;line-height:1.35;' +
    'color:#fff;background:rgba(6,24,26,.92);border:1px solid rgba(255,255,255,.28);box-shadow:0 6px 22px rgba(0,0,0,.45);transition:opacity .2s;display:none}' +
  '.bm-label b{display:block;font-size:12px}' +
  '.bm-label span{opacity:.8}' +
  '.bm-label:after{content:"";position:absolute;left:50%;bottom:-6px;width:10px;height:10px;margin-left:-5px;transform:rotate(45deg);background:rgba(6,24,26,.92);border-right:1px solid rgba(255,255,255,.28);border-bottom:1px solid rgba(255,255,255,.28)}' +
  '.bm-tip{position:absolute;z-index:4;pointer-events:none;padding:4px 8px;border-radius:7px;font-size:11px;color:#fff;background:rgba(0,0,0,.8);display:none;white-space:nowrap}' +
  '.bm-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;color:var(--text-secondary);font-size:13px;z-index:2}' +
  '.bm-side{display:flex;flex-direction:column;gap:10px;min-width:0}' +
  '.bm-search{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--glass-border);background:rgba(255,255,255,.06);color:var(--text-primary);font-family:inherit;font-size:13px}' +
  '.bm-count{font-size:11px;color:var(--text-muted);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center}' +
  '.bm-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:99px;font-size:11px;font-weight:600;background:rgba(var(--accent-rgb),.22);color:var(--text-primary);border:1px solid rgba(var(--accent-rgb),.5);cursor:pointer}' +
  '.bm-list{display:flex;flex-direction:column;gap:6px;max-height:250px;overflow:auto;padding-right:3px}' +
  '.bm-item{display:flex;gap:10px;align-items:flex-start;text-align:left;width:100%;padding:9px 11px;border-radius:11px;cursor:pointer;font-family:inherit;color:var(--text-primary);background:rgba(var(--surface-rgb),.55);border:1px solid var(--glass-border)}' +
  '.bm-item:hover{border-color:rgba(var(--accent-rgb),.6)}' +
  '.bm-item.sel{border-color:var(--accent-cyan);background:rgba(var(--accent-rgb),.20);box-shadow:0 0 0 1px var(--accent-cyan) inset}' +
  '.bm-item.nobody{opacity:.62}' +
  '.bm-dot{flex:0 0 11px;height:11px;border-radius:50%;margin-top:4px}' +
  '.bm-it{min-width:0;flex:1}' +
  '.bm-it b{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.bm-it small{display:block;font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
  '.bm-it em{display:block;font-style:normal;font-size:11px;margin-top:2px;color:var(--accent-cyan)}' +
  '.bm-it em.none{color:var(--text-muted)}' +
  '.bm-detail{border:1px solid var(--glass-border);border-radius:12px;padding:12px 14px;background:rgba(var(--surface-rgb),.45);font-size:12px;max-height:260px;overflow:auto}' +
  '.bm-detail h4{margin:0 0 8px;font-size:13px;color:var(--text-primary);display:flex;align-items:center;gap:8px}' +
  '.bm-detail dl{margin:0;display:grid;grid-template-columns:130px 1fr;gap:5px 10px}' +
  '.bm-detail dt{color:var(--text-muted)} .bm-detail dd{margin:0;color:var(--text-primary);word-break:break-word}' +
  '@media(max-width:520px){.bm-detail dl{grid-template-columns:1fr}.bm-detail dt{margin-top:4px}}' +
  '.bm-left{min-width:0}' +
  '.bm-modes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:10px}' +
  '.bm-modes .bm-btn{display:flex;align-items:center;justify-content:center;gap:7px;min-height:40px;font-size:12px;padding:8px 6px}' +
  '.bm-btn:focus-visible{outline:2px solid var(--accent-cyan);outline-offset:2px}' +
  '@media(max-width:420px){.bm-modes .bm-btn i{display:none}}' +
  '@media(max-width:520px){.bm-stage{height:500px}.bm-scale{margin-left:0}.bm-modes{grid-template-columns:repeat(2,minmax(0,1fr))}' +
    '.bm-call{height:26px;font-size:10px;gap:4px;padding:0 7px 0 2px;border-radius:13px}.bm-call.rt{padding:0 2px 0 7px}.bm-ring{flex-basis:20px;width:20px;height:20px}.bm-ring b{width:15px;height:15px;font-size:9px}}' +
  'body[data-theme] .bm-stage.xray,.bm-stage.xray{background:radial-gradient(ellipse at 50% 42%,#0d2a3d 0%,#061119 62%,#03080c 100%) !important}' +
  '.bm-stage.xray .bm-over{color:#a9c6d8}' +
  '.bm-load{position:absolute;left:50%;top:14px;transform:translateX(-50%);z-index:5;padding:8px 13px;border-radius:9px;font-size:12px;color:#fff;background:rgba(0,0,0,.82);display:none;text-align:center;max-width:80%}' +
    '.bm-credit{display:none;margin:7px 2px 0;font-size:11px;color:var(--text-muted)}.bm-credit.on{display:block}.bm-credit a{color:inherit;text-decoration:underline}' +
  '.bm-empty{padding:14px;color:var(--text-muted);font-size:12px;text-align:center}';
  document.head.appendChild(st);
}

/* ------------------------------------------------------------------ */
/* Widget                                                              */
/* ------------------------------------------------------------------ */
var instances = {};
function disposeInstance(id){
  var inst = instances[id];
  if(inst){ try{ inst.dispose(); }catch(e){} delete instances[id]; }
}

function mount(containerId, cfg){
  var host = document.getElementById(containerId);
  if(!host) return;
  disposeInstance(containerId);
  ensureStyles();

  var reports = cfg.reports;
  var withBody = reports.filter(function(r){ return r.regions.length; }).length;
  reports.forEach(function(r){ r.layers = layersOf(r.typeText || r.areaSource, r.regions); });
  function modeCount(m){ return m === 'skin' ? reports.length : reports.filter(function(r){ return r.layers.indexOf(MODE_LAYER[m]) >= 0; }).length; }
  host.innerHTML =
    '<div class="glass-card bm-card animate-in">' +
      '<div class="bm-head"><div class="bm-title"><i class="fas fa-person" style="color:var(--accent-cyan)"></i> ' + esc(cfg.title) + '</div>' +
        '<div class="bm-tools">' +
          '<button class="bm-btn" data-v="front">Front</button><button class="bm-btn" data-v="back">Back</button>' +
          '<button class="bm-btn" data-v="left">Left</button><button class="bm-btn" data-v="right">Right</button>' +
          '<button class="bm-btn on" data-t="labels" aria-pressed="true" title="Show or hide the numbered labels">Labels</button>' +
          '<button class="bm-btn" data-t="spin" title="Slowly rotate the body">Auto-rotate</button>' +
          '<button class="bm-btn" data-v="reset"><i class="fas fa-undo"></i> Reset</button>' +
        '</div></div>' +
      '<p class="bm-hint">' + esc(cfg.hint) + '</p>' +
      '<div class="bm-body">' +
        '<div class="bm-left"><div class="bm-modes" role="group" aria-label="Body view">' + MODES.map(function(m){
          return '<button type="button" class="bm-btn' + (m[0] === 'skin' ? ' on' : '') + '" data-m="' + m[0] + '" aria-pressed="' + (m[0] === 'skin') + '"><i class="fas ' + m[2] + '" aria-hidden="true"></i>' + m[1] + ' <span class="ct">' + modeCount(m[0]) + '</span></button>'; }).join('') + '</div>' +
        '<div class="bm-stage"><div class="bm-msg">Loading 3D body…</div>' +
          '<div class="bm-over bl">Drag to rotate · scroll / pinch to zoom · click a label or body area</div>' +
          '<div class="bm-calls"><svg aria-hidden="true"></svg><div class="bm-more"></div></div>' +
          '<div class="bm-label"></div><div class="bm-tip"></div><div class="bm-load" role="status"></div></div>' +
          '<div class="bm-legend">' + cfg.legend.map(function(l){ return '<div><i style="background:' + l[0] + '"></i>' + esc(l[1]) + '</div>'; }).join('') +
            '<div class="bm-scale">Few <u></u> Many reports</div></div>' +
          '<div class="bm-credit">Anatomy: <a href="https://github.com/Z-Anatomy/Models-of-human-anatomy" target="_blank" rel="noopener">Z-Anatomy</a>, based on BodyParts3D (DBCLS), <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>, posed and simplified (<a href="models/CREDITS.md" target="_blank" rel="noopener">all credits</a>). For understanding only, not for diagnosis.</div></div>' +
        '<div class="bm-side">' +
          '<input class="bm-search" type="search" placeholder="Search reports…" aria-label="Search reports">' +
          '<div class="bm-count"><span class="bm-n"></span><span class="bm-filter"></span></div>' +
          '<div class="bm-list" role="listbox" aria-label="Reports"></div>' +
          '<div class="bm-detail"><div class="bm-empty">Select a report to see its details and the exact spot on the body.</div></div>' +
        '</div>' +
      '</div></div>';

  var stage = host.querySelector('.bm-stage');
  var msgEl = host.querySelector('.bm-msg');
  var labelEl = host.querySelector('.bm-label');
  var tipEl = host.querySelector('.bm-tip');
  var listEl = host.querySelector('.bm-list');
  var detailEl = host.querySelector('.bm-detail');
  var searchEl = host.querySelector('.bm-search');
  var nEl = host.querySelector('.bm-n');
  var filterEl = host.querySelector('.bm-filter');

  var state = { sel: null, q: '', region: null, labels: true, spin: false, mode: 'skin' };
  var byId = {}; reports.forEach(function(r){ byId[r.id] = r; });

  /* ---------- list / detail (work even without WebGL) ---------- */
  function regionText(r){
    return r.regions.map(function(g){ return regionLabel(g.key, g.side); }).join(' + ');
  }
  function inView(r){ return state.mode === 'skin' || r.layers.indexOf(MODE_LAYER[state.mode]) >= 0; }
  function visible(anyArea){
    return reports.filter(function(r){
      if(!inView(r)) return false;
      if(state.q && r.searchText.indexOf(state.q) < 0) return false;
      if(state.region && !anyArea){
        var f = state.region;
        return r.regions.some(function(g){
          if(g.key !== f.key) return false;
          if(REGIONS[g.key].kind === 'sym'){
            var s = g.side || 'R';
            return s === 'B' || s === f.side;
          }
          return true;
        });
      }
      return true;
    });
  }
  function renderList(){
    var list = visible();
    nEl.textContent = list.length + ' of ' + reports.length + ' reports · ' + (state.mode === 'skin' ? withBody + ' with a body area' : MODE_WORD[state.mode] + ' cases');
    filterEl.innerHTML = state.region
      ? '<span class="bm-chip" data-clear="1" title="Clear area filter">' + esc(regionLabel(state.region.key, state.region.side)) + ' <i class="fas fa-times"></i></span>' : '';
    if(!list.length){
      listEl.innerHTML = '<div class="bm-empty">' + (state.region
        ? 'No ' + (state.mode === 'skin' ? '' : MODE_WORD[state.mode] + ' ') + 'reports for ' + esc(regionLabel(state.region.key, state.region.side)) + '.'
        : (reports.length && !state.q) ? 'No ' + MODE_WORD[state.mode] + ' cases on record.'
        : (reports.length ? 'No reports match your search.' : esc(cfg.empty))) + '</div>';
      return;
    }
    listEl.innerHTML = list.map(function(r){
      return '<button type="button" class="bm-item' + (r.id === state.sel ? ' sel' : '') + (r.regions.length ? '' : ' nobody') + '" data-id="' + r.id + '" role="option" aria-selected="' + (r.id === state.sel) + '">' +
        '<span class="bm-dot" style="background:' + r.color + '"></span><span class="bm-it"><b>' + esc(r.title) + '</b><small>' + esc(r.sub) + '</small>' +
        (r.regions.length ? '<em><i class="fas fa-crosshairs"></i> ' + esc(regionText(r)) + '</em>' : '<em class="none">' + esc(r.noBodyNote || 'No body area matched') + '</em>') +
        '</span></button>';
    }).join('');
  }
  /* what a clicked area holds: split by type, what lies there, latest report */
  function areaSummary(){
    var g = state.region, list = visible(), A = ANATOMY[g.key], by = {};
    list.forEach(function(r){ (by[r.cls] = by[r.cls] || {n:0, c:r.color}).n++; });
    var h = '<h4>' + esc(regionLabel(g.key, g.side)) + ' · ' + list.length + (list.length === 1 ? ' report' : ' reports') + '</h4>';
    if(list.length) h += '<div class="bm-bar">' + Object.keys(by).map(function(c){ return '<i style="background:' + by[c].c + ';width:' + (by[c].n / list.length * 100) + '%"></i>'; }).join('') + '</div>';
    h += '<dl>' + Object.keys(by).map(function(c){ return '<dt>' + esc(c) + '</dt><dd>' + by[c].n + '</dd>'; }).join('');
    if(list.length) h += '<dt>Latest</dt><dd>' + esc(list[0].sub) + '</dd>';
    return h + hereRows([g]) + '</dl>';
  }
  function hereRows(regions){
    var h = '';
    [['Bones here', 'b'], ['Muscles here', 'm'], ['Organs here', 'o']].forEach(function(k){
      var t = []; regions.forEach(function(g){ var v = (ANATOMY[g.key] || {})[k[1]]; if(v && t.indexOf(v) < 0) t.push(v); });
      if(t.length) h += '<dt>' + k[0] + '</dt><dd>' + esc(t.join('; ')) + '</dd>';
    });
    return h;
  }
  function renderDetail(){
    var r = byId[state.sel];
    if(!r && state.region){ detailEl.innerHTML = areaSummary(); return; }
    if(!r){ detailEl.innerHTML = '<div class="bm-empty">Select a report to see its details and the exact spot on the body.</div>'; return; }
    var h = '<h4><span class="bm-dot" style="background:' + r.color + ';margin:0"></span>' + esc(r.title) + '</h4><dl>';
    h += '<dt>Body area</dt><dd>' + (r.regions.length ? esc(regionText(r)) + (r.areaSource ? ' <span style="color:var(--text-muted)">(from “' + esc(short(r.areaSource, 60)) + '”)</span>' : '') : esc(r.noBodyNote || 'Not recorded')) + '</dd>';
    r.regions.forEach(function(g){
      if(REGIONS[g.key].kind === 'sym' && !g.side) h += '<dt></dt><dd style="color:var(--text-muted)">Side not stated – shown on the right.</dd>';
    });
    if(r.regions.length) h += '<dt>Shown in</dt><dd>' + esc(MODES.filter(function(m){ return m[0] === 'skin' || r.layers.indexOf(MODE_LAYER[m[0]]) >= 0; }).map(function(m){ return m[1]; }).join(', ')) + '</dd>';
    h += hereRows(r.regions);
    r.fields.forEach(function(f){ if(f[1]) h += '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>'; });
    detailEl.innerHTML = h + '</dl>';
  }
  renderList();

  /* ---------- 3D ---------- */
  var disposed = false, raf = 0, ro = null, cleanup = [];
  var api = {};

  function init3D(THREE, gltf){
    if(disposed) return;
    var W = stage.clientWidth || 600, H = stage.clientHeight || 500;
    var renderer;
    try{
      renderer = new THREE.WebGLRenderer({antialias:true, alpha:true, powerPreference:'default'});
    }catch(e){ throw new Error('WebGL unavailable'); }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.domElement.setAttribute('aria-label', '3D human body. Drag to rotate, scroll to zoom.');
    renderer.domElement.tabIndex = 0;
    stage.insertBefore(renderer.domElement, stage.firstChild);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(32, W / H, 0.05, 40);
    var controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 0.7; controls.maxDistance = 6;
    controls.minPolarAngle = 0.15; controls.maxPolarAngle = Math.PI - 0.15;
    controls.autoRotateSpeed = 1.6;
    var HOME = {az:0, pol:Math.PI / 2 - 0.04, dist:W < 420 ? 4.7 : 4.3, t:new THREE.Vector3(0, 0.93, 0)};
    controls.target.copy(HOME.t);
    camera.position.set(0, 0.93 + HOME.dist * Math.cos(HOME.pol), HOME.dist * Math.sin(HOME.pol));
    controls.update();

    var hemi = new THREE.HemisphereLight(0xeef8ff, 0x3a4f5c, 0.95); scene.add(hemi);
    var key = new THREE.DirectionalLight(0xfff6ee, 0.95); key.position.set(1.5, 2.6, 3); scene.add(key);
    var rim = new THREE.DirectionalLight(bmHex('accent'), 0.8); rim.position.set(-2, 1.6, -2.6); scene.add(rim);
    var fill = new THREE.DirectionalLight(0xffffff, 0.35); fill.position.set(-2, 0.5, 2); scene.add(fill);

    /* ----- body ----- */
    var body = new THREE.Group(); scene.add(body);
    var V = function(a){ return new THREE.Vector3(a[0], a[1], a[2] || 0); };
    var pickable = [];                       // meshes that pins / clicks may land on
    var maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
    var parts = [];
    gltf.scene.traverse(function(o){ if(o.isMesh) parts.push(o); });
    parts.forEach(function(m){
      m.frustumCulled = false;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach(function(mt){
        if(mt.map) mt.map.anisotropy = maxAniso;
        if(mt.normalMap) mt.normalMap.anisotropy = maxAniso;
      });
      body.add(m);
      if(!/eyelash|teeth/i.test(m.name)) pickable.push(m);
    });
    /* the clothed body glows where reports are */
    var NS = 32, heatU = {hs:{value:[]}, hc:{value:[]}, hd:{value:[]}, hn:{value:0}};
    for(var hi0 = 0; hi0 < NS; hi0++){ heatU.hs.value.push(new THREE.Vector4()); heatU.hc.value.push(new THREE.Vector4()); heatU.hd.value.push(0); }
    function glow(sh){
      sh.uniforms.hs = heatU.hs; sh.uniforms.hc = heatU.hc; sh.uniforms.hd = heatU.hd; sh.uniforms.hn = heatU.hn;
      sh.vertexShader = 'varying vec3 vBmW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vBmW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vBmW; uniform vec4 hs[32]; uniform vec4 hc[32]; uniform float hd[32]; uniform int hn;\n' + sh.fragmentShader.replace('#include <tonemapping_fragment>',
        '{ float bw = 0.0; vec3 bc = vec3(0.0); for(int i = 0; i < 32; i++){ if(i >= hn) break; if(hd[i] * vBmW.x < 0.0) continue;' +
        ' float q = smoothstep(0.0, 1.0, clamp((1.25 - distance(vBmW, hs[i].xyz) / hs[i].w) / 0.8, 0.0, 1.0)) * hc[i].w; if(q > bw){ bw = q; bc = hc[i].rgb; } }' +
        ' float lm = dot(gl_FragColor.rgb, vec3(0.3, 0.6, 0.1)); gl_FragColor.rgb = mix(gl_FragColor.rgb, bc * (0.42 + 1.0 * lm), bw * 0.9); }\n#include <tonemapping_fragment>');
    }
    parts.forEach(function(m){
      if(/eye|teeth/i.test(m.name)) return;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach(function(mt){ mt.onBeforeCompile = glow; mt.needsUpdate = true; });
    });
    // ground
    var ringM = new THREE.MeshBasicMaterial({color:bmHex('accent'), transparent:true, opacity:0.55, side:THREE.DoubleSide});
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.475, 72), ringM); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; scene.add(ring);
    var disc = new THREE.Mesh(new THREE.CircleGeometry(0.46, 72), new THREE.MeshBasicMaterial({color:bmHex('accent'), transparent:true, opacity:0.10})); disc.rotation.x = -Math.PI / 2; scene.add(disc);
    body.updateMatrixWorld(true);

    /* ----- anatomy views (muscles / skeleton / X-ray) -----
       All three stand inside the same body, whose outline stays visible. */
    var mode = 'skin', wanted = 'skin', layers = {}, layerJobs = {};
    var loadEl = host.querySelector('.bm-load'), hintEl = host.querySelector('.bm-over.bl'), SKIN_HINT = hintEl.textContent;
    var rimSkin = rim.color.clone();
    var GLOW_VS = 'attribute float aHi; attribute vec3 aTint; varying float vHi; varying vec3 vT; varying vec3 vN; varying vec3 vE; void main(){ vHi = aHi; vT = aTint; vec4 e = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vE = -e.xyz; gl_Position = projectionMatrix * e; }';
    var shellM = new THREE.ShaderMaterial({
      uniforms:{c:{value:new THREE.Color()}, k:{value:0.4}, base:{value:0.03}},
      vertexShader:GLOW_VS.replace('attribute float aHi; attribute vec3 aTint; ', '').replace('vHi = aHi; vT = aTint; ', 'vHi = 0.0; vT = vec3(0.0); '),
      fragmentShader:'uniform vec3 c; uniform float k; uniform float base; varying vec3 vN; varying vec3 vE; void main(){ float f = 1.0 - abs(dot(normalize(vN), normalize(vE))); gl_FragColor = vec4(c, base + k * pow(f, 2.4)); }',
      transparent:true, depthWrite:false});
    var xrayM = new THREE.ShaderMaterial({
      uniforms:{dim:{value:1}},
      vertexShader:GLOW_VS,
      fragmentShader:'uniform float dim; varying float vHi; varying vec3 vT; varying vec3 vN; varying vec3 vE; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vE))), 1.6); vec3 b = vT * (0.10 + 0.72 * f) * dim; vec3 h = vT * (0.24 + 0.50 * f); gl_FragColor = vec4(mix(b, h, vHi), 1.0); }',
      transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide});
    /* organs: solid, softly lit from the front, so their colour stays readable behind the glowing ribs */
    var organM = new THREE.ShaderMaterial({
      uniforms:{dim:{value:1}}, vertexShader:GLOW_VS,
      fragmentShader:'uniform float dim; varying float vHi; varying vec3 vT; varying vec3 vN; varying vec3 vE; void main(){ float d = abs(dot(normalize(vN), normalize(vE))); vec3 b = vT * (0.45 + 0.75 * d) * dim; vec3 h = vT * (0.34 + 0.52 * d); gl_FragColor = vec4(mix(b, h, vHi), 1.0); }',
      side:THREE.DoubleSide});
    var solidM = {
      bones:new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.62, metalness:0, side:THREE.DoubleSide}),
      muscles:new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.5, metalness:0, side:THREE.DoubleSide})
    };
    var LIN = function(h){ return new THREE.Color(h).convertSRGBToLinear(); };
    var X_BONE = [0.31, 0.47, 0.57], X_ORGAN = {Brain:[0.30, 0.22, 0.34], Heart:[0.42, 0.13, 0.15], Main:[0.42, 0.13, 0.15], Lung:[0.12, 0.27, 0.36], Liver:[0.30, 0.15, 0.10], Stomach:[0.30, 0.21, 0.10], Large:[0.22, 0.15, 0.13], Small:[0.24, 0.15, 0.15], Kidney:[0.32, 0.13, 0.18]};
    var C_BONE = LIN('#eadfc2'), C_TENDON = LIN('#e8dccb'), C_MUSCLE = LIN('#a5332d'), C_HI = LIN(HI_COLOR), DIM = 0.84;
    var shell = new THREE.Group(); shell.visible = false; scene.add(shell);
    parts.forEach(function(m){
      if(/eye|teeth/i.test(m.name)) return;
      var g = new THREE.Mesh(m.geometry, shellM);
      g.matrixAutoUpdate = false; g.matrix.copy(m.matrixWorld); g.frustumCulled = false; g.renderOrder = 3; shell.add(g);
    });
    function buildLayer(kind, gltf){
      var root = gltf.scene.getObjectByName('anatomy'), grp = new THREE.Group(), sc = root.scale.x / 32767, o = root.position;
      root.children.forEach(function(m, mi){
        var a = m.geometry.attributes.position, t = m.geometry.attributes._tendon, n = a.count;
        var P = new Float32Array(n * 3), B = new Float32Array(n * 3), X = new Float32Array(n * 3), c = new THREE.Color();
        var xt = kind === 'organs' ? (X_ORGAN[m.userData.l.split(' ')[0]] || [0.20, 0.24, 0.24]) : X_BONE;
        var tone = 0.88 + 0.24 * ((mi * 0.618) % 1);               // neighbouring muscles get slightly different reds
        for(var i = 0; i < n; i++){
          P[i * 3] = a.getX(i) * sc + o.x; P[i * 3 + 1] = a.getY(i) * sc + o.y; P[i * 3 + 2] = a.getZ(i) * sc + o.z;
          if(kind === 'bones') c.copy(C_BONE); else c.copy(C_MUSCLE).multiplyScalar(tone).lerp(C_TENDON, t ? t.getX(i) / 32767 : 0);
          B[i * 3] = c.r; B[i * 3 + 1] = c.g; B[i * 3 + 2] = c.b;
          X[i * 3] = xt[0]; X[i * 3 + 1] = xt[1]; X[i * 3 + 2] = xt[2];
        }
        var g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(P, 3));
        g.setAttribute('color', new THREE.BufferAttribute(B.slice(), 3));
        g.setAttribute('aHi', new THREE.BufferAttribute(new Float32Array(n), 1));
        g.setAttribute('aTint', new THREE.BufferAttribute(X, 3));
        g.setIndex(m.geometry.index); g.computeVertexNormals(); g.computeBoundingSphere();
        var mesh = new THREE.Mesh(g, solidM[kind] || organM);
        if(kind === 'organs') mesh.renderOrder = -1;
        mesh.userData = {label:m.userData.l, areas:m.userData.r || [], side:m.userData.s, base:B, tint:xt, lit:false};
        grp.add(mesh);
      });
      grp.visible = false; scene.add(grp);
      return grp;
    }
    function needLayer(kind){
      if(layers[kind]) return Promise.resolve(layers[kind]);
      if(!layerJobs[kind]){
        layerJobs[kind] = loadAnatomy(kind).then(function(buf){ return parseModel(THREE, {buf:buf}); }).then(function(g){
          if(!disposed) layers[kind] = buildLayer(kind, g);
          return layers[kind];
        }).catch(function(e){ delete layerJobs[kind]; throw e; });
      }
      return layerJobs[kind];
    }
    /* the spots to colour: the selected report, the clicked area, or every area
       of this view by its number of reports. t = 0 (few) .. 1 (many) */
    var HC = HEAT.map(function(h){ return new THREE.Color(h); });
    function heatColor(t){ return t < 0.5 ? HC[0].clone().lerp(HC[1], t * 2) : HC[1].clone().lerp(HC[2], t * 2 - 1); }
    var groups = [];
    function countGroups(){
      var by = {}, max = 1;
      visible(true).forEach(function(r){
        var seen = {};
        r.regions.forEach(function(g){
          var sides = REGIONS[g.key].kind !== 'sym' ? [null] : g.side === 'B' ? ['L', 'R'] : [g.side || 'R'];
          sides.forEach(function(sd){
            var k = g.key + '|' + (sd || ''); if(seen[k]) return; seen[k] = 1;
            var q = by[k] = by[k] || {id:k, key:g.key, side:sd, list:[], open:false};
            q.list.push(r); if(sd && !g.side) q.open = true;               // some reports did not state the side
          });
        });
      });
      groups = Object.keys(by).map(function(k){ return by[k]; }).sort(function(a, b){ return b.list.length - a.list.length; });
      if(groups.length) max = groups[0].list.length;
      groups.forEach(function(g){ g.t = max > 1 ? Math.sqrt((g.list.length - 1) / (max - 1)) : 0.35; });
    }
    function spots(){
      var out = [], src;
      if(state.sel && byId[state.sel]) src = byId[state.sel].regions.map(function(g){ return {key:g.key, side:g.side, t:0.5, s:1}; });
      else if(state.region) src = [{key:state.region.key, side:state.region.side, t:0.5, s:1}];
      else src = groups.map(function(g){ return {key:g.key, side:g.side, t:g.t, s:0.78 + 0.22 * g.t}; });
      src.forEach(function(g){
        var R = REGIONS[g.key], A = ANATOMY[g.key]; if(!A) return;
        var sides = R.kind === 'sym' ? (g.side === 'B' ? ['L', 'R'] : [g.side || 'R']) : R.kind === 'opt' && g.side ? (g.side === 'B' ? ['L', 'R'] : [g.side]) : [null];
        sides.forEach(function(sd){
          var x = sd === 'L' ? 1 : -1, p = V(R.pos), d = V(R.dir).normalize();
          if(R.kind === 'sym'){ p.x *= x; d.x *= x; } else if(sd) p.x = x * R.off;
          var c = heatColor(g.t);
          out.push({key:g.key, side:sd, c:p.addScaledVector(d, A.spot[1]), r:A.spot[0], s:g.s, col:c, lin:c.clone().convertSRGBToLinear()});
        });
      });
      return out;
    }
    function paint(){
      var sp = spots(), v = new THREE.Vector3(), focus = !!(state.sel || state.region);
      heatU.hn.value = Math.min(NS, sp.length);
      sp.slice(0, NS).forEach(function(q, i){
        heatU.hs.value[i].set(q.c.x, q.c.y, q.c.z, q.r * 1.05); heatU.hc.value[i].set(q.lin.r, q.lin.g, q.lin.b, q.s);
        heatU.hd.value[i] = q.side && REGIONS[q.key].kind === 'sym' ? (q.side === 'L' ? 1 : -1) : 0;
      });
      if(mode === 'skin') return;
      var DM = focus ? DIM : 1, organAreas = {};
      if(mode === 'xray' && layers.organs) layers.organs.children.forEach(function(m){ m.userData.areas.forEach(function(a){ organAreas[a] = 1; }); });
      var bonesOnly = state.sel && byId[state.sel] && byId[state.sel].layers.indexOf('inside') < 0;   // a fracture seen on X-ray lights the bone
      ['bones', 'muscles', 'organs'].forEach(function(kind){
        if(!layers[kind] || !layers[kind].visible) return;
        if(solidM[kind]) solidM[kind].color.setScalar(DM);         // the rest steps back a little
        layers[kind].children.forEach(function(m){
          var u = m.userData;
          var mine = sp.filter(function(q){
            if(u.areas.indexOf(q.key) < 0 || (q.side && u.side !== 'c' && u.side !== q.side.toLowerCase())) return false;
            if(mode !== 'xray') return true;
            return kind === 'organs' ? !bonesOnly : (bonesOnly || !organAreas[q.key]);
          });
          if(!mine.length && !u.lit) return;
          var G = m.geometry.attributes, pos = G.position, col = G.color, hi = G.aHi, tn = G.aTint, any = false;
          for(var i = 0; i < pos.count; i++){
            v.fromBufferAttribute(pos, i); var w = 0, best = null;
            for(var k = 0; k < mine.length; k++){
              var q = kind === 'organs' ? 1 : Math.max(0, Math.min(1, (1.2 - v.distanceTo(mine[k].c) / mine[k].r) / 0.4));
              q = q * q * (3 - 2 * q) * mine[k].s; if(q > w){ w = q; best = mine[k]; }
            }
            hi.array[i] = w;
            var b = i * 3, L = w * 0.92, on = best ? best.lin : C_HI, gl = best ? best.col : C_HI; if(best) any = true;
            col.array[b] = u.base[b] + (on.r / DM - u.base[b]) * L;
            col.array[b + 1] = u.base[b + 1] + (on.g / DM - u.base[b + 1]) * L;
            col.array[b + 2] = u.base[b + 2] + (on.b / DM - u.base[b + 2]) * L;
            tn.array[b] = u.tint[0] + (gl.r - u.tint[0]) * w; tn.array[b + 1] = u.tint[1] + (gl.g - u.tint[1]) * w; tn.array[b + 2] = u.tint[2] + (gl.b - u.tint[2]) * w;
          }
          u.lit = any; col.needsUpdate = true; hi.needsUpdate = true; tn.needsUpdate = true;
        });
      });
      xrayM.uniforms.dim.value = focus ? 0.72 : 1; organM.uniforms.dim.value = focus ? 0.7 : 1;
    }
    function showMode(){
      var skin = mode === 'skin', x = mode === 'xray';
      parts.forEach(function(m){ m.visible = skin || (mode === 'muscles' && /eyeball/i.test(m.name)); });
      shell.visible = !skin;
      if(layers.bones){
        layers.bones.visible = !skin;
        layers.bones.children.forEach(function(m){ m.material = x ? xrayM : solidM.bones; });
      }
      if(layers.muscles) layers.muscles.visible = mode === 'muscles';
      if(layers.organs) layers.organs.visible = x;
      shellM.uniforms.c.value.set(x ? '#4fa9d6' : '#7f95a8');
      shellM.uniforms.k.value = x ? 0.55 : 0.42; shellM.uniforms.base.value = x ? 0.035 : 0.02;
      shellM.blending = x ? THREE.AdditiveBlending : THREE.NormalBlending; shellM.needsUpdate = true;
      rim.color.copy(skin ? rimSkin : new THREE.Color(0xffffff)); rim.intensity = skin ? 0.8 : 0.3;
      hemi.intensity = skin ? 0.95 : 0.62; key.intensity = skin ? 0.95 : 0.72; fill.intensity = skin ? 0.35 : 0.15;
      stage.classList.toggle('xray', x);
      host.querySelector('.bm-credit').classList.toggle('on', !skin);
      hintEl.textContent = skin ? SKIN_HINT : 'Point at or tap a part to see its name · drag to rotate · scroll / pinch to zoom';
      tipEl.style.display = 'none';
      if(state.mode !== mode){ state.mode = mode; renderList(); if(!state.sel) renderDetail(); }
      refresh();
    }
    function markMode(m){
      host.querySelectorAll('[data-m]').forEach(function(b){ var on = b.getAttribute('data-m') === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    }
    function setMode(m){
      wanted = m; markMode(m); savedMode[containerId] = m;
      var need = m === 'skin' ? [] : m === 'muscles' ? ['bones', 'muscles'] : m === 'xray' ? ['bones', 'organs'] : ['bones'];
      if(need.every(function(k){ return layers[k]; })){ loadEl.style.display = 'none'; mode = m; showMode(); return Promise.resolve(); }
      loadEl.textContent = 'Loading the ' + (m === 'muscles' ? 'muscles' : m === 'xray' ? 'X-ray' : 'skeleton') + '…'; loadEl.style.display = 'block';
      return Promise.all(need.map(needLayer)).then(function(){
        if(disposed || wanted !== m) return;
        loadEl.style.display = 'none'; mode = m; showMode();
      }).catch(function(err){
        if(disposed || wanted !== m) return;
        wanted = mode; savedMode[containerId] = mode; markMode(mode);
        loadEl.textContent = 'This view could not be loaded. Check the connection and press the button again.';
        setTimeout(function(){ if(!disposed && wanted === mode) loadEl.style.display = 'none'; }, 6000);
        if(window.console) console.warn('[bodymap]', err);
      });
    }
    /* name of the bone or muscle under the pointer */
    function partName(){
      if(mode === 'skin') return '';
      var set = layers.bones.children.concat(mode === 'muscles' ? layers.muscles.children : []);
      var h = mode === 'xray' && ray.intersectObjects(layers.organs.children, false)[0] || ray.intersectObjects(set, false)[0]; if(!h) return '';
      var u = h.object.userData;
      return u.label + (u.side === 'l' ? ' · left' : u.side === 'r' ? ' · right' : '');
    }
    function showTip(e, text){
      var rc = stage.getBoundingClientRect();
      tipEl.textContent = text; tipEl.style.display = 'block';
      tipEl.style.left = Math.max(6, Math.min(e.clientX - rc.left + 12, rc.width - tipEl.offsetWidth - 6)) + 'px';
      tipEl.style.top = Math.min(e.clientY - rc.top + 14, rc.height - 30) + 'px';
    }

    /* ----- surface helper ----- */
    var ray = new THREE.Raycaster();
    function surface(pos, dir, dirNormal){
      var d = dir.clone().normalize();
      ray.set(pos.clone().add(d.clone().multiplyScalar(0.9)), d.clone().negate());
      var hit = ray.intersectObjects(pickable, false)[0];
      if(!hit) return {p: pos.clone().add(d.clone().multiplyScalar(0.05)), n: d};
      var n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
      if(n.dot(d) < 0) n.negate();                       // mirrored / double-sided triangles
      if(dirNormal || n.dot(d) < 0.15) n.copy(d);        // tiny curved parts (eyes): use the authored direction
      return {p: hit.point.clone(), n: n};
    }
    function anchor(key, side, extra){
      var R = REGIONS[key];
      var s = side === 'L' ? 1 : -1;
      var pos = V(R.pos), dir = V(R.dir);
      if(R.kind === 'sym'){ pos.x *= s; dir.x *= s; }
      else if(R.kind === 'opt' && (side === 'L' || side === 'R')){ pos.x = s * R.off; }
      if(extra){ pos.add(extra); }
      return surface(pos, dir, R.nrm === 'dir');
    }
    function tangentOffset(n, k, total){
      if(total <= 1) return null;
      var up = Math.abs(n.y) > 0.85 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      var u = new THREE.Vector3().crossVectors(up, n).normalize(), v = new THREE.Vector3().crossVectors(n, u).normalize();
      var ang = k * 2.39996, rad = 0.026 * Math.sqrt(k + 0.5);
      return u.multiplyScalar(Math.cos(ang) * rad).add(v.multiplyScalar(Math.sin(ang) * rad));
    }

    /* click-lookup table of anchors (one per region/side) */
    var table = [];
    Object.keys(REGIONS).forEach(function(k){
      var R = REGIONS[k];
      if(R.kind === 'sym'){ ['L', 'R'].forEach(function(s){ var a = anchor(k, s); table.push({key:k, side:s, p:a.p, n:a.n}); }); }
      else { var a = anchor(k, null); table.push({key:k, side:null, p:a.p, n:a.n}); }
    });

    /* ----- target on the selected report's exact spot (replaces the pins) ----- */
    var targets = new THREE.Group(); scene.add(targets);
    var tRing = new THREE.RingGeometry(0.030, 0.0355, 48).rotateX(-Math.PI / 2), tDot = new THREE.CircleGeometry(0.009, 28).rotateX(-Math.PI / 2);
    var tTick = new THREE.PlaneGeometry(0.0045, 0.014).rotateX(-Math.PI / 2);
    var SMALL = {eye:0.6, ear:0.65, nose:0.6, mouth:0.7, finger:0.6, toe:0.6, wrist:0.8, ankle:0.85, hand:0.85, elbow:0.9, face:0.85};
    function spotsOf(rep){
      var out = [];
      rep.regions.forEach(function(g){
        var R = REGIONS[g.key], sides = [null];
        if(R.kind === 'sym') sides = g.side === 'B' ? ['L', 'R'] : [g.side || 'R'];
        else if(R.kind === 'opt' && g.side) sides = g.side === 'B' ? ['L', 'R'] : [g.side];
        sides.forEach(function(sd){ var a = anchor(g.key, sd); out.push({key:g.key, side:sd, p:a.p, n:a.n, zoom:R.zoom}); });
      });
      return out;
    }
    function drawTargets(rep, at){
      targets.children.slice().forEach(function(g){ targets.remove(g); g.userData.mat.dispose(); });
      at.forEach(function(a){
        var m = new THREE.MeshBasicMaterial({color:rep.color, side:THREE.DoubleSide, transparent:true, depthWrite:false});
        var g = new THREE.Group(); g.userData.mat = m;
        g.add(new THREE.Mesh(tRing, m), new THREE.Mesh(tDot, m));
        for(var i = 0; i < 4; i++){ var k = new THREE.Mesh(tTick, m); k.rotation.y = i * Math.PI / 2; k.position.set(Math.sin(i * Math.PI / 2) * 0.041, 0, Math.cos(i * Math.PI / 2) * 0.041); g.add(k); }
        g.traverse(function(o){ o.renderOrder = 6; });
        g.position.copy(a.p).addScaledVector(a.n, 0.008);
        g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), a.n);
        g.scale.setScalar(SMALL[a.key] || 1); targets.add(g);
      });
    }

    /* ----- numbered labels at the sides, joined to the body by a line ----- */
    var callsEl = host.querySelector('.bm-calls'), svg = callsEl.querySelector('svg'), moreEl = callsEl.querySelector('.bm-more');
    var calls = [], callsDirty = true, SVGNS = 'http://www.w3.org/2000/svg';
    function ringStyle(list){
      var by = {}, at = 0, seg = [];
      list.forEach(function(r){ by[r.color] = (by[r.color] || 0) + 1; });
      Object.keys(by).forEach(function(c){ var e = at + by[c] / list.length * 100; seg.push(c + ' ' + at + '% ' + e + '%'); at = e; });
      return 'background:conic-gradient(' + seg.join(',') + ')';
    }
    function drawCalls(){
      calls.forEach(function(c){ c.el.remove(); c.g.remove(); }); calls = [];
      callsDirty = true;
      if(!state.labels || state.sel) return;
      groups.forEach(function(g){
        var mine = state.region && state.region.key === g.key && (!g.side || state.region.side === g.side);
        if(state.region && !mine) return;
        var a = table.filter(function(t){ return t.key === g.key && t.side === g.side; })[0]; if(!a) return;
        var el = document.createElement('button'), n = g.list.length, nm = (g.open || !g.side ? '' : g.side === 'L' ? 'Left ' : 'Right ') + (SHORT[g.key] || REGIONS[g.key].label);
        nm = nm.charAt(0) + nm.slice(1).toLowerCase(); if(g.open) el.title = 'Some of these reports do not say left or right';
        el.type = 'button'; el.className = 'bm-call' + (mine ? ' on' : '');
        el.setAttribute('aria-label', nm + ', ' + n + (n === 1 ? ' report' : ' reports'));
        el.innerHTML = '<span class="bm-ring' + (n > 99 ? ' big' : '') + '" style="' + ringStyle(g.list) + '"><b>' + n + '</b></span><span>' + esc(nm) + '</span>';
        var sg = document.createElementNS(SVGNS, 'g'), ln = document.createElementNS(SVGNS, 'path'), dt = document.createElementNS(SVGNS, 'circle');
        dt.setAttribute('r', 3.2); sg.appendChild(ln); sg.appendChild(dt); svg.appendChild(sg); callsEl.appendChild(el);
        el.addEventListener('click', function(){ if(mine) clearFocus(); else openArea(g.key, g.side, a); });
        el.addEventListener('mouseenter', function(){ sg.classList.add('hot'); }); el.addEventListener('mouseleave', function(){ sg.classList.remove('hot'); });
        calls.push({el:el, g:sg, ln:ln, dt:dt, p:a.p, n:a.n, count:n, w:el.offsetWidth, h:el.offsetHeight, mid:!g.side, sd:0});
      });
    }
    var lastCam = new THREE.Matrix4(), cp = new THREE.Vector3(), cd = new THREE.Vector3();
    function layoutCalls(){
      if(!callsDirty && lastCam.equals(camera.matrixWorld)) return;
      callsDirty = false; lastCam.copy(camera.matrixWorld);
      var w = stage.clientWidth, h = stage.clientHeight, side = {l:[], r:[]}, mids = [], left = 0;
      cp.copy(controls.target); cp.x = 0; cp.z = 0; cp.project(camera); var mx = (cp.x * 0.5 + 0.5) * w;
      calls.forEach(function(c){
        cp.copy(c.p).project(camera); c.x = (cp.x * 0.5 + 0.5) * w; c.y = (-cp.y * 0.5 + 0.5) * h;
        cd.copy(camera.position).sub(c.p).normalize(); c.far = c.n.dot(cd) < -0.12;
        c.show = c.x > 0 && c.x < w && c.y > 0 && c.y < h;
        if(!c.show) return;
        if(c.mid && Math.abs(c.x - mx) < 26) mids.push(c); else { c.sd = 0; (c.x < mx ? side.l : side.r).push(c); }
      });
      // middle areas go to the emptier side and stay there while the body turns
      mids.sort(function(a, b){ return a.y - b.y; }).forEach(function(c){
        if(!c.sd || Math.abs(side.l.length - side.r.length) > 3) c.sd = side.l.length <= side.r.length ? -1 : 1;
        (c.sd < 0 ? side.l : side.r).push(c);
      });
      var gap = 4, top = 10, bot = h - 34;
      ['l', 'r'].forEach(function(k){
        var A = side[k]; if(!A.length) return;
        var rh = A[0].h + gap, cap = Math.min(w < 520 ? 7 : 10, Math.floor((bot - top) / rh));
        A.sort(function(a, b){ return b.count - a.count; });
        A.splice(cap).forEach(function(c){ c.show = false; left++; });
        A.sort(function(a, b){ return a.y - b.y; });
        A.forEach(function(c, i){ c.ly = Math.max(top, c.y - c.h / 2, i ? A[i - 1].ly + rh : 0); });
        for(var i = A.length - 1, lim = bot; i >= 0; i--){ A[i].ly = Math.min(A[i].ly, lim - A[i].h); lim = A[i].ly - gap; }
        A.forEach(function(c){
          var rt = k === 'r', x = rt ? w - 8 - c.w : 8, ex = rt ? x : x + c.w, ey = c.ly + c.h / 2, bx = ex + (rt ? -12 : 12);
          c.el.classList.toggle('rt', !rt);
          c.el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + c.ly.toFixed(1) + 'px)'; c.el.style.opacity = c.far ? 0.62 : 1;
          c.g.classList.toggle('far', c.far);
          c.ln.setAttribute('d', 'M' + ex.toFixed(1) + ' ' + ey.toFixed(1) + 'H' + bx.toFixed(1) + 'L' + c.x.toFixed(1) + ' ' + c.y.toFixed(1));
          c.dt.setAttribute('cx', c.x.toFixed(1)); c.dt.setAttribute('cy', c.y.toFixed(1));
        });
      });
      calls.forEach(function(c){ c.el.style.visibility = c.show ? 'visible' : 'hidden'; c.g.style.visibility = c.show ? 'visible' : 'hidden'; });
      moreEl.textContent = left ? '+' + left + ' smaller areas (they glow too)' : '';
    }
    /* recount, recolour and relabel after any change of view, search or choice */
    function refresh(){ countGroups(); paint(); drawCalls(); }
    function openArea(key, side, a){
      state.sel = null; labelFor = null; drawTargets(null, []);
      setRegion({key:key, side:side}); renderDetail();
      flyTo({az:Math.atan2(a.n.x, a.n.z), pol:Math.PI / 2 - Math.asin(Math.max(-0.6, Math.min(0.6, a.n.y))) * 0.55, dist:Math.max(1.4, REGIONS[key].zoom + 0.3), t:new THREE.Vector3(a.p.x * 0.7, a.p.y, a.p.z * 0.5)});
    }
    function clearFocus(){
      state.sel = null; state.region = null; labelFor = null; drawTargets(null, []);
      refresh(); renderList(); renderDetail(); flyTo(viewSpec('reset'));
    }

    /* ----- camera tween ----- */
    var tween = null;
    controls.addEventListener('start', function(){ tween = null; });
    function flyTo(spec, dur){
      var off = camera.position.clone().sub(controls.target);
      var sp = new THREE.Spherical().setFromVector3(off);
      tween = {t0:performance.now(), dur:dur || 900, az0:sp.theta, pol0:sp.phi, d0:sp.radius, t0v:controls.target.clone(), to:spec};
    }
    function ease(t){ return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function stepTween(now){
      if(!tween) return;
      var k = Math.min(1, (now - tween.t0) / tween.dur), e = ease(k), to = tween.to;
      var dAz = to.az - tween.az0; dAz = Math.atan2(Math.sin(dAz), Math.cos(dAz));
      var th = tween.az0 + dAz * e, ph = tween.pol0 + (to.pol - tween.pol0) * e, rd = tween.d0 + (to.dist - tween.d0) * e;
      controls.target.lerpVectors(tween.t0v, to.t, e);
      camera.position.set(
        controls.target.x + rd * Math.sin(ph) * Math.sin(th),
        controls.target.y + rd * Math.cos(ph),
        controls.target.z + rd * Math.sin(ph) * Math.cos(th));
      if(k >= 1) tween = null;
    }
    function viewSpec(name){
      if(name === 'front') return {az:0, pol:HOME.pol, dist:HOME.dist, t:HOME.t};
      if(name === 'back')  return {az:Math.PI, pol:HOME.pol, dist:HOME.dist, t:HOME.t};
      if(name === 'left')  return {az:Math.PI / 2, pol:HOME.pol, dist:HOME.dist, t:HOME.t};
      if(name === 'right') return {az:-Math.PI / 2, pol:HOME.pol, dist:HOME.dist, t:HOME.t};
      return {az:0, pol:HOME.pol, dist:HOME.dist, t:HOME.t};
    }
    function focusPins(pins){
      var c = new THREE.Vector3(), n = new THREE.Vector3(), z = 0;
      pins.forEach(function(p){ c.add(p.p); n.add(p.n); z = Math.max(z, p.zoom); });
      c.multiplyScalar(1 / pins.length); n.normalize();
      var spread = 0;
      pins.forEach(function(p){ spread = Math.max(spread, p.p.distanceTo(c)); });
      var el = Math.asin(Math.max(-0.6, Math.min(0.6, n.y)));
      flyTo({az:Math.atan2(n.x, n.z), pol:Math.PI / 2 - el * 0.55, dist:Math.max(z, Math.min(3.6, z + spread * 3)),
             t:new THREE.Vector3(c.x * 0.7, c.y, c.z * 0.5)});
    }

    /* ----- selection ----- */
    function select(id, fly){
      state.sel = id;
      var rep = byId[id], at = rep ? spotsOf(rep) : [];
      drawTargets(rep, at); refresh();
      renderList(); renderDetail();
      var it = listEl.querySelector('.bm-item.sel');
      if(it && it.scrollIntoView) it.scrollIntoView({block:'nearest', behavior:'smooth'});
      labelFor = at[0] || null;
      if(fly !== false){ if(at.length) focusPins(at); else flyTo(viewSpec('front')); }
    }
    var labelFor = null;
    function setRegion(r){ state.region = r; refresh(); renderList(); }

    /* ----- UI wiring ----- */
    host.querySelectorAll('[data-v]').forEach(function(b){
      b.addEventListener('click', function(){
        var v = b.getAttribute('data-v');
        if(v === 'reset'){ clearFocus(); return; }
        flyTo(viewSpec(v));
      });
    });
    host.querySelectorAll('[data-m]').forEach(function(b){
      b.addEventListener('click', function(){ setMode(b.getAttribute('data-m')); });
    });
    host.querySelector('[data-t="labels"]').addEventListener('click', function(e){
      state.labels = !state.labels; e.currentTarget.classList.toggle('on', state.labels); e.currentTarget.setAttribute('aria-pressed', state.labels); drawCalls();
    });
    host.querySelector('[data-t="spin"]').addEventListener('click', function(e){
      state.spin = !state.spin; e.currentTarget.classList.toggle('on', state.spin); controls.autoRotate = state.spin; tween = null;
    });
    listEl.addEventListener('click', function(e){
      var b = e.target.closest('.bm-item'); if(!b) return;
      var id = b.getAttribute('data-id');
      select(id, true);
    });
    filterEl.addEventListener('click', function(e){ if(e.target.closest('[data-clear]')) clearFocus(); });
    searchEl.addEventListener('input', function(){ state.q = searchEl.value.trim().toLowerCase(); renderList(); refresh(); });

    /* ----- pointer picking ----- */
    var down = null, mouse = new THREE.Vector2();
    var dom = renderer.domElement;
    function setMouse(e){
      var rc = dom.getBoundingClientRect();
      mouse.set(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
      ray.setFromCamera(mouse, camera);
    }
    function pickBody(){
      var hit = ray.intersectObjects(pickable, false)[0];
      if(!hit) return null;
      var n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      var best = null, bd = 1e9;
      table.forEach(function(t){
        var d = t.p.distanceTo(hit.point) + (t.n.dot(n) < 0 ? 0.35 : 0);
        if(d < bd){ bd = d; best = t; }
      });
      return best;
    }
    dom.addEventListener('pointerdown', function(e){ down = {x:e.clientX, y:e.clientY}; });
    dom.addEventListener('pointerup', function(e){
      if(!down) return;
      var moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null;
      if(moved > 5) return;
      setMouse(e);
      var t = pickBody(), nm = partName();
      if(nm) showTip(e, nm); else tipEl.style.display = 'none';
      if(t){
        if(state.region && state.region.key === t.key && state.region.side === t.side) clearFocus();
        else openArea(t.key, t.side, t);
      } else if(state.region || state.sel) clearFocus();
    });
    dom.addEventListener('pointermove', function(e){
      if(e.pointerType === 'touch' || e.buttons) { tipEl.style.display = 'none'; return; }
      setMouse(e);
      var nm = partName();
      if(nm){ showTip(e, nm); dom.style.cursor = 'help'; }
      else { tipEl.style.display = 'none'; dom.style.cursor = ''; }
    });
    dom.addEventListener('pointerleave', function(){ tipEl.style.display = 'none'; });

    /* ----- resize ----- */
    function resize(){
      var w = stage.clientWidth, h = stage.clientHeight;
      if(!w || !h) return;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); callsDirty = true;
    }
    if(window.ResizeObserver){ ro = new ResizeObserver(resize); ro.observe(stage); }
    else { window.addEventListener('resize', resize); cleanup.push(function(){ window.removeEventListener('resize', resize); }); }

    /* ----- frame loop ----- */
    var tmp = new THREE.Vector3(), camDir = new THREE.Vector3();
    function frame(now){
      if(disposed) return;
      if(!host.isConnected || !stage.isConnected){ delete instances[containerId]; api.dispose(); return; }
      raf = requestAnimationFrame(frame);
      stepTween(now);
      controls.update();
      layoutCalls();
      // label follows the selected report
      if(labelFor && state.sel){
        camDir.copy(camera.position).sub(labelFor.p).normalize();
        var facing = labelFor.n.dot(camDir);
        tmp.copy(labelFor.p).project(camera);
        var w = stage.clientWidth, h = stage.clientHeight;
        var x = (tmp.x * 0.5 + 0.5) * w, y = (-tmp.y * 0.5 + 0.5) * h - 30;
        var lw = labelEl.offsetWidth || 150, lh = labelEl.offsetHeight || 40;
        var cx = Math.max(lw / 2 + 6, Math.min(w - lw / 2 - 6, x)), cy = Math.max(lh + 14, Math.min(h - 8, y));
        labelEl.style.display = 'block';
        labelEl.style.transform = 'translate(' + (cx - lw / 2) + 'px,' + (cy - lh - 8) + 'px)';
        labelEl.style.opacity = facing > -0.1 ? 1 : 0.28;
        if(labelEl.getAttribute('data-for') !== state.sel){
          var rep = byId[state.sel];
          labelEl.innerHTML = '<b>' + esc(rep.title) + '</b><span>' + esc(regionText(rep)) + '</span>' + (facing <= -0.1 ? '' : '');
          labelEl.setAttribute('data-for', state.sel);
        }
      } else { labelEl.style.display = 'none'; labelEl.removeAttribute('data-for'); }
      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(frame);
    msgEl.style.display = 'none';
    refresh();
    if(savedMode[containerId] && savedMode[containerId] !== 'skin') setMode(savedMode[containerId]);

    api.setMode = setMode; api.mode = function(){ return mode; }; api.layers = layers;
    api.select = function(id, fly){ select(id, fly); };
    api.setRegion = setRegion;
    api.view = function(n){ flyTo(viewSpec(n)); };
    api.calls = function(){ return calls; }; api.groups = function(){ return groups; };
    api.camera = camera; api.controls = controls; api.THREE = THREE; api.renderer = renderer;
    api.dispose = function(){
      if(disposed) return; disposed = true;
      cancelAnimationFrame(raf);
      try{ ro && ro.disconnect(); }catch(e){}
      cleanup.forEach(function(f){ try{ f(); }catch(e){} });
      try{ controls.dispose(); }catch(e){}
      scene.traverse(function(o){
        if(o.geometry) o.geometry.dispose();
        if(o.material){ (Array.isArray(o.material) ? o.material : [o.material]).forEach(function(m){
          ['map', 'normalMap', 'roughnessMap', 'aoMap'].forEach(function(k){ if(m[k]) m[k].dispose(); });
          m.dispose();
        }); }
      });
      [shellM, xrayM, organM, solidM.bones, solidM.muscles, tRing, tDot, tTick].forEach(function(m){ m.dispose(); });
      try{ renderer.dispose(); renderer.forceContextLoss(); }catch(e){}
      if(renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    };
  }

  /* list works before / without 3D: clicking just shows details */
  function fallbackSelect(e){
    var b = e.target.closest('.bm-item'); if(!b) return;
    state.sel = b.getAttribute('data-id'); renderList(); renderDetail();
  }
  listEl.addEventListener('click', fallbackSelect);   // replaced by 3D wiring once ready (both run; harmless)

  var inst = {
    dispose: function(){ if(api.dispose) api.dispose(); else disposed = true; },
    api: api
  };
  instances[containerId] = inst;

  loadThree().then(function(THREE){
    return loadModelData().then(function(data){
      applyManifest(data.meta);
      return parseModel(THREE, data);
    }).then(function(gltf){ return {THREE:THREE, gltf:gltf}; });
  }).then(function(a){
    if(disposed || instances[containerId] !== inst) return;
    try{ init3D(a.THREE, a.gltf); }
    catch(err){
      msgEl.innerHTML = '<div><i class="fas fa-cube" style="font-size:28px;opacity:.5"></i><br><br>The 3D view needs WebGL, which isn’t available here.<br>The report list and details still work.</div>';
      if(window.console) console.warn('[bodymap]', err);
    }
  }).catch(function(err){
    msgEl.innerHTML = '<div><i class="fas fa-wifi" style="font-size:28px;opacity:.5"></i><br><br>Couldn’t load the 3D body (vendor/three.min.js, vendor/GLTFLoader.js, bodymap-model.json or models/human_body.glb).<br>The report list and details still work.</div>';
    if(window.console) console.warn('[bodymap]', err);
  });
  return inst;
}

/* ------------------------------------------------------------------ */
/* Public entry points                                                 */
/* ------------------------------------------------------------------ */
window.mblBodyMapMountClinic = function(){
  var rows = (window.APP_DATA && APP_DATA.clinic && APP_DATA.clinic.rows) || (typeof APP_DATA !== 'undefined' && APP_DATA.clinic && APP_DATA.clinic.rows) || [];
  return mount('clinicBodyMapSection', {
    title: '3D Body Map — Clinic Reports',
    hint: 'Each body area glows by its number of clinic reports. Click a label or a body area to list its reports, or a report to see its exact spot. Full body shows all reports; Muscles, Skeleton and X-ray show only the muscle, bone and internal cases.',
    empty: 'No clinic reports yet.',
    legend: [[bmCol('neg'), 'First aid case'], [bmCol('warn'), 'Occupational illness'], [bmCol('alt'), 'Non-occupational / medication']],
    reports: clinicReports(rows)
  });
};
window.mblBodyMapMountIncidents = function(sk){
  var host = document.getElementById('incBodyMapSection');
  if(!host) return;
  if(sk !== 'incidents'){ disposeInstance('incBodyMapSection'); host.innerHTML = ''; return; }
  var rows = (typeof APP_DATA !== 'undefined' && APP_DATA.incidents && APP_DATA.incidents.rows) || [];
  return mount('incBodyMapSection', {
    title: '3D Body Map — Incident Tracker',
    hint: 'Each body area glows by its number of injuries. Click a label or a body area to list its incidents, or an incident to see its exact spot. Full body shows all incidents; Muscles, Skeleton and X-ray show only the muscle, bone and internal cases.',
    empty: 'No incidents on record yet.',
    legend: [[bmCol('neg'), 'High / critical severity'], [bmCol('warn'), 'Medium severity'], [bmCol('pos'), 'Low severity']],
    reports: incidentReports(rows)
  });
};
window.mblBodyMap = { layersOf: layersOf, regionsFromText: regionsFromText, instances: instances, dispose: disposeInstance };
})();
