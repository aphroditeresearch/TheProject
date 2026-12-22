'use strict';
// The notebook side of the journal (brought over from Elevare): categories group #channels, and each
// channel holds the member's entries in order.
//   - Lectures: one channel per lesson, filled by the notes a member posts under the video (each stamped
//     with the moment in the video, so it can jump back there).
//   - Hindsight: channels of hindsight markups (an old chart marked up in TradingView, with notes).
//   - Daily Thesis: #daily-plan holds game plans (before the session) and check-ins (after), with a streak.
//   - Anything else the member makes: their own categories and channels of free notes and screenshots.
// Only plain text is stored. Screenshots are files in the member's own Blob folder (members/<id>/journal/).
// A mentor replies under any entry through the coaching threads (item "n:<channel>.<entry>").
const crypto = require('crypto');
const { kv, kvPipeline } = require('./_lib');
const MOD = require('./_modules');
const { cleanFile } = require('./_blob');

const P = 'theproject:';
const MAX = { cats: 30, chans: 120, entries: 600, text: 8000, files: 6, name: 32, cat: 24 };
const IX = (u) => 'nb:' + u;                       // the member's categories and channels
const CH = (u, c) => 'nbe:' + u + ':' + c;          // one channel's entries (lecture channels: "L-<lesson id>")
const LN = (u) => 'nbn:' + u;                        // lesson key -> { n, up } (notes under each lesson)
const WHO = (k) => 'nbw:' + k;                       // who has notes on a lesson (for mentors)
const HS = 'Hindsight', DT = 'Daily Thesis', NOTES = 'Notes';
const BIAS = ['bull', 'bear', 'neutral'], FOLLOW = ['yes', 'partly', 'no'];
const ID = /^[a-f0-9]{12}$/, LKEY = /^ml:[\w-]{1,64}$/;

const rid = () => crypto.randomBytes(6).toString('hex');
const parse = (r, d) => { try { return r ? JSON.parse(r) : d; } catch (e) { return d; } };
const line = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const okDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(Date.parse(d + 'T00:00:00Z'));
function slug(s) { return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX.name) || 'notes'; }
function cleanText(s) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, MAX.text).replace(/\s+$/, '');
}
async function getJson(key, def) { return parse(await kv(['GET', key]), def); }
async function setJson(key, v) { await kv(['SET', key, JSON.stringify(v)]); }
async function mgetJson(keys) {
  if (!keys.length) return [];
  const out = await kvPipeline(keys.map((k) => ['GET', P + k]));
  return out.map((r) => parse(r, null));
}

// ---------- the index ----------
function starter() {
  return { v: 1, cats: [DT, HS, NOTES], mk: [HS], chans: [
    { id: rid(), cat: DT, name: 'daily-plan', t: 'plan', n: 0, up: 0 },
    { id: rid(), cat: HS, name: 'hindsight-markups', t: 'hs', n: 0, up: 0 },
    { id: rid(), cat: NOTES, name: 'general', t: 'note', n: 0, up: 0 }] };
}
async function loadIndex(uid, create) {
  let ix = await getJson(IX(uid), null);
  if (!ix && create) { ix = starter(); await migrateLessonNotes(uid); await setJson(IX(uid), ix); }
  return ix;
}
// the old single notes box under each lecture (lnotes) becomes the first note in that lesson's channel
async function migrateLessonNotes(uid) {
  const flat = await kv(['HGETALL', 'lnotes:' + uid]);
  if (!Array.isArray(flat) || !flat.length) return;
  for (let i = 0; i < flat.length; i += 2) {
    const key = flat[i], n = parse(flat[i + 1], null);
    if (!LKEY.test(key) || !n || !String(n.text || '').trim()) continue;
    const at = Date.parse(n.at) || Date.now();
    const list = await getJson(CH(uid, chanOfKey(key)), []);
    if (list.length) continue;
    await setJson(CH(uid, chanOfKey(key)), [{ id: rid(), at, x: cleanText(n.text) }]);
    await kv(['HSET', LN(uid), key, JSON.stringify({ n: 1, up: at })]);
    await kv(['SADD', WHO(key), uid]);
  }
}
const chanOfKey = (key) => 'L-' + String(key).slice(3);
const keyOfChan = (ch) => 'ml:' + String(ch).slice(2);

async function lessonCounts(uid) {
  const flat = await kv(['HGETALL', LN(uid)]); const out = {};
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) out[flat[i]] = parse(flat[i + 1], { n: 0, up: 0 });
  return out;
}

// what the page needs to draw the journal's channel list
async function index(uid, create) {
  const ix = (await loadIndex(uid, create)) || { cats: [], mk: [], chans: [] };
  const plan = ix.chans.find((c) => c.t === 'plan');
  const plans = plan ? await getJson(CH(uid, plan.id), []) : [];
  return { cats: ix.cats, mk: ix.mk || [], chans: ix.chans, lessons: await lessonCounts(uid), plan: planStats(plans) };
}

// ---------- the daily plan ----------
function prevTradingDay(d) {
  const t = new Date(d + 'T12:00:00Z');
  do { t.setUTCDate(t.getUTCDate() - 1); } while (t.getUTCDay() === 0 || t.getUTCDay() === 6);
  return t.toISOString().slice(0, 10);
}
function nyDay() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function planStats(list) {
  const plans = {}, checks = {};
  list.forEach((e) => { if (e.gp) plans[e.gp.d] = 1; if (e.ci) checks[e.ci.d] = e.ci.f; });
  const today = nyDay();
  let cur = plans[today] ? today : prevTradingDay(today), streak = 0;
  while (plans[cur]) { streak++; cur = prevTradingDay(cur); }
  let best = 0, run = 0, prev = null;
  Object.keys(plans).sort().forEach((d) => { run = prev && prevTradingDay(d) === prev ? run + 1 : 1; best = Math.max(best, run); prev = d; });
  const follow = { yes: 0, partly: 0, no: 0 }; Object.keys(checks).forEach((d) => { follow[checks[d]]++; });
  return { streak, best: Math.max(best, streak), plans: Object.keys(plans).length, today, todayPlan: !!plans[today], todayCheck: checks[today] || null, follow };
}
function cleanPlan(g) {
  if (!g || typeof g !== 'object' || !okDay(g.d) || !BIAS.includes(g.bias)) return null;
  const out = { d: String(g.d), bias: g.bias, dol: line(g.dol, 160), lv: line(g.lv, 300) };
  const hm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
  if (hm(g.ws) && hm(g.we) && g.ws < g.we) { out.ws = g.ws; out.we = g.we; }
  const mx = Number(g.mx); if (isFinite(mx) && mx >= 1 && mx <= 20) out.mx = Math.round(mx);
  out.nw = (Array.isArray(g.nw) ? g.nw : []).slice(0, 12).map((n) => ({ t: line(n && n.t, 120), at: isFinite(Number(n && n.at)) ? Math.floor(Number(n.at)) : 0 })).filter((n) => n.t);
  return out;
}
function cleanCheck(c) { return c && typeof c === 'object' && okDay(c.d) && FOLLOW.includes(c.f) ? { d: String(c.d), f: c.f } : null; }
function cleanMarkup(m) {
  if (!m || typeof m !== 'object' || !okDay(m.d)) return null;
  const out = { d: String(m.d) };
  const ins = line(m.ins, 12).toUpperCase().replace(/[^A-Z0-9!/.]/g, ''); if (ins) out.ins = ins;
  const set = line(m.set, 32); if (set) out.set = set;
  if (['bull', 'bear'].includes(m.dir)) out.dir = m.dir;
  return out;
}

// ---------- lectures ----------
// a lesson the member's role opens (the notes stay readable after a downgrade; only new ones need the role)
function lessonOk(content, key, level, admin) {
  if (!LKEY.test(String(key || ''))) return null;
  const f = MOD.findLesson(content, key);
  if (!f) return null;
  if (!admin && !MOD.tierOpen(f.module.tier, level)) return null;
  return f;
}
async function bumpLesson(uid, key, list) {
  if (list.length) {
    await kv(['HSET', LN(uid), key, JSON.stringify({ n: list.length, up: list[list.length - 1].at })]);
    await kv(['SADD', WHO(key), uid]);
  } else { await kv(['HDEL', LN(uid), key]); await kv(['SREM', WHO(key), uid]); }
}

// ---------- reading ----------
async function readChannel(uid, ch) { const l = await getJson(CH(uid, ch), []); return Array.isArray(l) ? l : []; }
// every member's notes on one lesson (mentors)
async function lessonAll(key, names) {
  const uids = (await kv(['SMEMBERS', WHO(key)])) || [];
  const lists = await mgetJson(uids.map((u) => CH(u, chanOfKey(key))));
  return uids.map((u, i) => ({ uid: u, name: (names[u] && names[u].name) || 'Member', avatar: (names[u] && names[u].avatar) || null, entries: lists[i] || [] }))
    .filter((m) => m.entries.length).sort((a, b) => b.entries[b.entries.length - 1].at - a.entries[a.entries.length - 1].at);
}
// the whole journal as one list (export, search)
async function everything(uid) {
  const ix = await loadIndex(uid, false);
  const counts = await lessonCounts(uid);
  const chans = (ix ? ix.chans : []).filter((c) => c.n).map((c) => ({ id: c.id, cat: c.cat, name: c.name, t: c.t }));
  Object.keys(counts).forEach((k) => chans.push({ id: chanOfKey(k), key: k, cat: 'Lectures', t: 'lecture' }));
  const lists = await mgetJson(chans.map((c) => CH(uid, c.id)));
  return chans.map((c, i) => Object.assign(c, { entries: lists[i] || [] })).filter((c) => c.entries.length);
}

// files on an entry: the member's own journal folder only, at most MAX.files
function cleanFiles(list, uid) { return (Array.isArray(list) ? list : []).map((f) => cleanFile(f, uid, 'journal')).filter(Boolean).slice(0, MAX.files); }

// ---------- writing ----------
// op: post | edit | del | cat | renamecat | delcat | chan | rename | delchan | order
// ctx: { uid, content, level, admin }
async function write(ctx, b) {
  const uid = ctx.uid, op = String(b.op || '');
  const lecture = /^L-[\w-]{1,64}$/.test(String(b.ch || '')) || LKEY.test(String(b.key || ''));
  if (lecture && ['post', 'edit', 'del'].includes(op)) {
    const key = LKEY.test(String(b.key || '')) ? String(b.key) : keyOfChan(b.ch);
    if (op === 'post' && !lessonOk(ctx.content, key, ctx.level, ctx.admin)) return { status: 403, error: 'locked' };
    const ch = chanOfKey(key), list = await readChannel(uid, ch);
    const r = entryOp(list, b, uid, true);
    if (r.error) return r;
    await setJson(CH(uid, ch), list); await bumpLesson(uid, key, list);
    return { entry: r.entry, gone: r.gone, ch, n: list.length };
  }
  const ix = await loadIndex(uid, true);
  const save = () => setJson(IX(uid), ix);
  const chan = (id) => ix.chans.find((c) => c.id === id);
  if (op === 'post' || op === 'edit' || op === 'del') {
    const c = chan(String(b.ch || ''));
    if (!c) return { status: 404, error: 'no_channel' };
    const list = await readChannel(uid, c.id);
    if (op === 'post' && list.length >= MAX.entries) return { status: 409, error: 'channel_full' };
    const r = entryOp(list, b, uid, false, c);
    if (r.error) return r;
    await setJson(CH(uid, c.id), list);
    c.n = list.length; c.up = list.length ? list[list.length - 1].at : 0; await save();
    return { entry: r.entry, gone: r.gone, ch: c.id, n: c.n, plan: c.t === 'plan' ? planStats(list) : undefined };
  }
  if (op === 'cat') {
    const name = line(b.name, MAX.cat); if (!name) return { status: 400, error: 'name' };
    if (ix.cats.length >= MAX.cats) return { status: 409, error: 'too_many' };
    if (ix.cats.some((x) => x.toLowerCase() === name.toLowerCase())) return { status: 409, error: 'exists' };
    ix.cats.push(name); if (b.mk) (ix.mk = ix.mk || []).push(name); await save(); return { ok: true };
  }
  if (op === 'renamecat') {
    const from = String(b.from || ''), name = line(b.name, MAX.cat), i = ix.cats.indexOf(from);
    if (i < 0) return { status: 404, error: 'no_category' }; if (!name) return { status: 400, error: 'name' };
    if (ix.cats.some((x, j) => j !== i && x.toLowerCase() === name.toLowerCase())) return { status: 409, error: 'exists' };
    ix.cats[i] = name; ix.chans.forEach((c) => { if (c.cat === from) c.cat = name; });
    ix.mk = (ix.mk || []).map((x) => (x === from ? name : x)); await save(); return { ok: true };
  }
  if (op === 'delcat') {
    const from = String(b.name || ''); if (ix.cats.indexOf(from) < 0) return { status: 404, error: 'no_category' };
    if (ix.chans.some((c) => c.cat === from && c.t === 'plan')) return { status: 409, error: 'keep_plan' };
    const gone = ix.chans.filter((c) => c.cat === from).map((c) => c.id);
    for (const id of gone) await kv(['DEL', CH(uid, id)]);
    ix.chans = ix.chans.filter((c) => c.cat !== from); ix.cats = ix.cats.filter((x) => x !== from); ix.mk = (ix.mk || []).filter((x) => x !== from);
    await save(); return { ok: true };
  }
  if (op === 'chan') {
    const cat = String(b.cat || ''); if (ix.cats.indexOf(cat) < 0) return { status: 404, error: 'no_category' };
    if (ix.chans.length >= MAX.chans) return { status: 409, error: 'too_many' };
    const name = slug(b.name);
    const c = { id: rid(), cat, name, t: (ix.mk || []).includes(cat) ? 'hs' : 'note', n: 0, up: 0 };
    ix.chans.push(c); await save(); return { chan: c };
  }
  if (op === 'rename') {
    const c = chan(String(b.ch || '')); if (!c) return { status: 404, error: 'no_channel' };
    c.name = slug(b.name); await save(); return { chan: c };
  }
  if (op === 'delchan') {
    const c = chan(String(b.ch || '')); if (!c) return { status: 404, error: 'no_channel' };
    if (c.t === 'plan') return { status: 409, error: 'keep_plan' };
    await kv(['DEL', CH(uid, c.id)]); ix.chans = ix.chans.filter((x) => x !== c); await save(); return { ok: true };
  }
  if (op === 'order') {   // { cats:[names], chans:[ids] } in the new order
    const cats = (Array.isArray(b.cats) ? b.cats : []).map(String);
    if (cats.length === ix.cats.length && cats.every((x) => ix.cats.includes(x))) ix.cats = cats;
    const ids = (Array.isArray(b.chans) ? b.chans : []).map(String);
    if (ids.length === ix.chans.length && ids.every((id) => chan(id))) ix.chans = ids.map(chan);
    if (b.move && chan(String(b.move.ch)) && ix.cats.includes(String(b.move.cat))) {
      const c = chan(String(b.move.ch)); if (c.t !== 'plan') { c.cat = String(b.move.cat); c.t = (ix.mk || []).includes(c.cat) ? 'hs' : 'note'; }
    }
    await save(); return { ok: true };
  }
  return { status: 400, error: 'bad_op' };
}
// one entry: post (text, screenshots, and the kind's own record), edit its text, or delete it
function entryOp(list, b, uid, lecture, c) {
  const op = String(b.op);
  if (op === 'post') {
    const e = { id: ID.test(String(b.id || '')) && !list.some((x) => x.id === b.id) ? String(b.id) : rid(), at: Date.now() };
    const x = cleanText(b.x); if (x) e.x = x;
    const f = cleanFiles(b.f, uid); if (f.length) e.f = f;
    if (lecture) { const vt = Number(b.vt); if (isFinite(vt) && vt > 0 && vt < 86400) e.vt = Math.floor(vt); }
    if (!lecture && c && c.t === 'plan') {
      if (b.gp) { e.gp = cleanPlan(b.gp); if (!e.gp) return { status: 400, error: 'bad_plan' }; }
      else if (b.ci) { e.ci = cleanCheck(b.ci); if (!e.ci) return { status: 400, error: 'bad_check' }; }
    }
    if (!lecture && c && c.t === 'hs' && b.mk) { e.mk = cleanMarkup(b.mk); if (!e.mk) return { status: 400, error: 'bad_markup' }; }
    if (!e.x && !e.f && !e.gp && !e.ci && !e.mk && !e.vt) return { status: 400, error: 'empty' };
    if (e.mk && !e.f) return { status: 400, error: 'need_screenshot' };
    list.push(e); return { entry: e };
  }
  const i = list.findIndex((x) => x.id === String(b.id || ''));
  if (i < 0) return { status: 404, error: 'not_found' };
  if (op === 'edit') {
    const e = list[i], x = cleanText(b.x);
    if (Array.isArray(b.f)) { const f = cleanFiles(b.f, uid); if (f.length) e.f = f; else delete e.f; }
    if (x) e.x = x; else delete e.x;
    if (!e.x && !e.f && !e.gp && !e.ci && !e.mk && !e.vt) { list.splice(i, 1); return { gone: true }; }
    e.ed = Date.now(); return { entry: e };
  }
  list.splice(i, 1); return { gone: true };
}
// does this entry exist (coaching threads under it)? item "n:<channel>.<entry>"
async function entryExists(uid, item) {
  const m = /^n:([\w-]{1,70})\.([a-f0-9]{12})$/.exec(item); if (!m) return false;
  return (await readChannel(uid, m[1])).some((e) => e.id === m[2]);
}

module.exports = { index, readChannel, write, lessonAll, everything, entryExists, chanOfKey, LKEY };
