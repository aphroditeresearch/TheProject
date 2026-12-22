// GET  /api/progress → this member's completions { key: completedAt }
// POST /api/progress { key, completedAt } → save one (completedAt null clears it)
// POST /api/progress { action:'play', key, device, take, hw } → a short-lived link to one lesson's video
// POST /api/progress { action:'beat', device, s } → the playing device's heartbeat (every 60 s while a video is open)
//
// Playing a video works like a VdoCipher key on Akon v2 / Elevare (shared core 1.2.0): the member's Discord access is
// re-checked right then, the lesson must be open for them, one device plays at a time, each account may use
// DEVICE_LIMIT computers (default 3) per 30 days, DAILY_VIDEO_LIMIT different videos a day (default 30), 40 plays per
// 10 minutes, and every play is logged with a play code (S-…) that's printed in the video's watermark. Sharing,
// country hopping, binge and "links taken but never played" patterns raise alerts (see api/_sec.js).
const crypto = require('crypto');
const { readSession, isAdmin, kvConfigured, loadProgress, saveProgress, json, clientIp, embeddedBrowser } = require('./_lib');
const { gateFor, contentWithDefaults, unitsOf } = require('./_gate');
const { PRIVATE_HOST, makeSigner } = require('./_blob');
const SEC = require('./_sec');

const KEY = /^(ch[\w]{1,24}-[\w]{1,40}|hw:[\w-]{1,64}|bd:[\w-]{1,64}|ml:[\w-]{1,64})$/;
const LESSON = /^(ch[\w-]{1,80}|bd:[\w-]{1,64}|ml:[\w-]{1,64})$/;
const MOD = require('./_modules');
const DEVICE_TTL = 120;   // seconds; the page beats every 60 s
// a YouTube link's video id (YouTube lessons get the same checks; the id is handed out per play, never in the lesson list)
function ytId(u) { const m = String(u || '').match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/|youtube-nocookie\.com\/embed\/)([\w-]{11})/i); return m ? m[1] : ''; }

// the computer, as every browser on it reports it (so the device limit counts computers, not browsers)
function machine(h, req) {
  if (!h || typeof h !== 'object') return null;
  const ua = String(req.headers['user-agent'] || '');
  const os = /Windows/.test(ua) ? 'win' : /Mac OS X|Macintosh/.test(ua) ? 'mac' : /CrOS/.test(ua) ? 'cros' : /Android/.test(ua) ? 'android' : /iPhone|iPad/.test(ua) ? 'ios' : /Linux/.test(ua) ? 'linux' : 'other';
  const n = (v) => Math.max(0, Math.min(100000, parseInt(v, 10) || 0));
  const w = n(h.sw), hh = n(h.sh);
  if (!w || !hh) return null;
  const base = [os, Math.max(w, hh) + 'x' + Math.min(w, hh), n(h.dpr), n(h.cd), String(h.tz || '').slice(0, 40)].join('|');
  const gpu = String(h.gpu || '').toLowerCase().replace(/\(0x[0-9a-f]+\)/g, '').replace(/direct3d.*$|vs_\d.*$|opengl.*$|metal.*$/g, '')
    .replace(/[^a-z0-9]+/g, ' ').replace(/\b(angle|google|inc)\b/g, '').trim().slice(0, 80);
  return { base, gpu };
}
// the lesson's video file, by key (a lesson, a lesson part, or bd:<breakdown id>)
function findVideo(content, key) {
  if (/^ml:/.test(key)) { const f = MOD.findLesson(content, key); return f ? { video: f.lesson.video || '', title: 'Module ' + (f.module.num || f.module.title) + ' \u00b7 ' + f.lesson.title, mod: f } : null; }
  if (/^bd:/.test(key)) { const b = (content.breakdowns || []).find((x) => 'bd:' + x.id === key); return b ? { video: b.video || '', title: b.title || 'Breakdown' } : null; }
  for (const ch of content.curriculum || []) for (const l of ch.lessons || []) for (const u of unitsOf(l)) {
    if (u.id === key) return { video: u.video || '', title: (u === l ? l.title : l.title + ' \u00b7 ' + u.title) || 'Lesson' };
  }
  return null;
}
const day = () => new Date().toISOString().slice(0, 10);
const country = (req) => String(req.headers['x-vercel-ip-country'] || '').slice(0, 4);
const city = (req) => { try { return decodeURIComponent(String(req.headers['x-vercel-ip-city'] || '')).slice(0, 40); } catch (e) { return ''; } };

async function play(req, res, s, b) {
  const admin = isAdmin(s), w = SEC.who(s), uid = w.uid, r = SEC.r;
  if (embeddedBrowser(req)) { await SEC.alert('embedded-browser', w, String(req.headers['sec-ch-ua'] || '').slice(0, 120), req); return json(res, 403, { error: 'browser' }); }
  const device = String(b.device || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(device)) return json(res, 400, { error: 'device' });
  const dk = 'dev:' + uid, cur = await r('GET', dk);

  // ---- heartbeat: the playing device keeps its slot, and says the play code really played ----
  if (b.action === 'beat') {
    if (!(await require('./_lib').rateLimit('beat:' + uid, 30, 600))) return json(res, 429, { error: 'slow' });
    if (cur && cur !== device) return json(res, 409, { error: 'taken' });
    await r('SET', dk, device, 'EX', DEVICE_TTL);
    if (/^S-[A-Z0-9]{8}$/.test(String(b.s || ''))) { await r('SADD', 'pb:' + uid, String(b.s).slice(2)); await r('EXPIRE', 'pb:' + uid, 86400); }
    try { const lv = JSON.parse(await r('HGET', 'live', uid) || 'null'); if (lv) { lv.t = Date.now(); await r('HSET', 'live', uid, JSON.stringify(lv)); } } catch (e) {}
    return json(res, 200, { ok: true });
  }

  const key = String(b.key || '');
  if (!LESSON.test(key)) return json(res, 400, { error: 'bad_key' });
  if (!(await require('./_lib').rateLimit('play:' + uid, 40, 600))) { await SEC.alert('rate-limit', w, 'too many plays', req); return json(res, 429, { error: 'slow' }); }
  if (cur && cur !== device && !b.take) return json(res, 409, { error: 'other_device' });
  if (cur && cur !== device && b.take) await SEC.alert('device-takeover', w, 'switched device', req);

  // Discord access, checked right now (if Discord can't confirm, no video)
  const fa = await SEC.freshAccess(s, req);
  if (fa) return json(res, 403, { error: fa === 'discord' ? 'discord' : 'no_access' });

  const content = await contentWithDefaults();
  const it = findVideo(content, key);
  const yt = it ? ytId(it.video) : '';
  if (!it || !it.video || (!yt && !PRIVATE_HOST.test(it.video))) { await SEC.authFail(w, 'unknown lesson ' + key, req); return json(res, 404, { error: 'not_found' }); }
  if (!admin && it.mod) {
    // a module lesson: the member's role (checked with Discord just now) opens the module; inside it, lessons go in order
    const okMod = MOD.lessonOpen(it.mod, MOD.levelOf(s._freshRoles || s.roles, false), await loadProgress(uid), false);
    if (!okMod) { await SEC.authFail(w, 'locked lesson', req); await SEC.alert('locked-probe', w, 'tried to play a locked lesson (' + key + ')', req); return json(res, 403, { error: MOD.tierOpen(it.mod.module.tier, MOD.levelOf(s._freshRoles || s.roles, false)) ? 'locked' : 'upgrade' }); }
  } else if (!admin) {
    const { access } = await gateFor(s, false);
    const a = access.all[key];
    if (!a || !a.open) { await SEC.authFail(w, 'locked lesson', req); await SEC.alert('locked-probe', w, 'tried to play a locked lesson (' + key + ')', req); return json(res, 403, { error: 'locked' }); }
  }

  // daily cap on different videos (DAILY_VIDEO_LIMIT, default 30, 0 = off)
  const cap = parseInt(SEC.env('DAILY_VIDEO_LIMIT', '30'), 10);
  if (cap > 0 && !admin) {
    const dv = 'dv:' + uid + ':' + day();
    if (Number(await r('SISMEMBER', dv, key)) !== 1 && Number(await r('SCARD', dv)) >= cap) { await SEC.alert('daily-limit', w, 'hit the limit of ' + cap + ' different videos today', req); return json(res, 429, { error: 'daily_limit', limit: cap }); }
    await r('SADD', dv, key); await r('EXPIRE', dv, 2 * 86400);
  }

  // authorised devices: DEVICE_LIMIT computers (default 3) within 30 days; browsers on one computer count once
  const lim = parseInt(SEC.env('DEVICE_LIMIT', '3'), 10), dvs = 'devs:' + uid;
  const flat = (await r('HGETALL', dvs)) || [], known = {};
  for (let i = 0; i + 1 < flat.length; i += 2) { let x = null; try { x = JSON.parse(flat[i + 1]); } catch (e) {} if (x && Date.now() - x.last < 30 * 86400000) known[flat[i]] = x; else await r('HDEL', dvs, flat[i]); }
  const hw = machine(b.hw, req), here = SEC.ip(req);
  let group = known[device] ? (known[device].g || device) : '';
  if (!group && hw) for (const id of Object.keys(known)) {
    const k = known[id]; if (!k.hw || k.hw.base !== hw.base) continue;
    if (hw.gpu && k.hw.gpu ? hw.gpu === k.hw.gpu : k.ip === here) { group = k.g || id; if (!hw.gpu) hw.gpu = k.hw.gpu; break; }
  }
  const groups = new Set(Object.keys(known).map((id) => known[id].g || id));
  if (!group && lim > 0 && !admin && groups.size >= lim) { await SEC.alert('device-limit', w, 'new device refused (' + lim + ' already in use)', req); return json(res, 403, { error: 'device_limit', limit: lim }); }
  await r('HSET', dvs, device, JSON.stringify({ first: known[device] ? known[device].first : Date.now(), last: Date.now(), g: group || device, hw: hw || (known[device] && known[device].hw) || null, ip: here, ua: String(req.headers['user-agent'] || '').slice(0, 160) }));
  await r('SET', dk, device, 'EX', DEVICE_TTL);

  // an alert raised during this request may have just timed them out
  const tNow = Number(await r('TTL', 'timeout:' + uid));
  if (tNow > 0 && !admin) return json(res, 423, { error: 'timeout', why: SEC.reason('timeout'), help: true });

  // the link itself: an uploaded video is signed for this one play, good for VIDEO_LINK_MINUTES (default 180);
  // a YouTube lesson gets its video id
  const mins = Math.max(15, Math.min(360, parseInt(SEC.env('VIDEO_LINK_MINUTES', '180'), 10) || 180));
  let url = '';
  if (!yt) {
    const sign = await makeSigner(req, mins);
    if (!sign) return json(res, 503, { error: 'storage' });
    url = await sign(it.video);
  }

  // leak tracing: who played what, when, from where (the play code is in the watermark)
  const psid = crypto.randomBytes(4).toString('hex').toUpperCase(), code = SEC.memberCode(uid), t = Date.now();
  const row = { t, sid: 'S-' + psid, code, uid, name: w.name, item: key, title: it.title, ip: here, ua: String(req.headers['user-agent'] || '').slice(0, 160), country: country(req), city: city(req), device };
  await r('LPUSH', 'plays', JSON.stringify(row)); await r('LTRIM', 'plays', 0, 19999);
  await r('HSET', 'live', uid, JSON.stringify({ t, t0: t, name: w.name, code, item: key, title: it.title, device, ip: here, sid: 'S-' + psid, country: country(req) }));
  await SEC.hist(uid, Object.assign({ type: 'play' }, row));
  await SEC.noteNet(w, req, 'watching ' + it.title);

  if (!admin) {
    const rel = await SEC.linkedTo(uid);
    // the same browser used by two different accounts = account sharing
    await r('SADD', 'dvu:' + device, uid); await r('EXPIRE', 'dvu:' + device, 90 * 86400);
    const dOthers = ((await r('SMEMBERS', 'dvu:' + device)) || []).filter((x) => x !== uid && !rel.has(String(x)));
    if (dOthers.length) await SEC.alert('shared-device', w, 'same browser as ' + dOthers.slice(0, 5).join(', '), req);
    // one account playing from 3+ networks in a day
    const trusted = await SEC.vpnTrusted(uid);
    if (Number(await r('SADD', 'ips:' + uid + ':' + day(), here)) === 1) {
      await r('EXPIRE', 'ips:' + uid + ':' + day(), 172800);
      const n = Number(await r('SCARD', 'ips:' + uid + ':' + day()));
      if (n >= 3 && !trusted) await SEC.alert('ip-anomaly', w, n + ' different networks today', req);
    }
    // country hopping: 2+ countries in a day
    if (country(req) && !trusted && Number(await r('SADD', 'cc:' + uid + ':' + day(), country(req))) === 1) {
      await r('EXPIRE', 'cc:' + uid + ':' + day(), 172800);
      const nc = Number(await r('SCARD', 'cc:' + uid + ':' + day()));
      if (nc >= 2) await SEC.alert('geo-anomaly', w, 'played from ' + nc + ' countries today: ' + ((await r('SMEMBERS', 'cc:' + uid + ':' + day())) || []).join(', '), req);
    }
    // binge: 8+ different videos started in 20 minutes
    if (Number(await r('SADD', 'binge:' + uid, key)) === 1) {
      const nb = Number(await r('SCARD', 'binge:' + uid));
      if (nb === 1) await r('EXPIRE', 'binge:' + uid, 1200);
      if (nb === 8) await SEC.alert('binge', w, '8 different videos started within 20 minutes', req);
    }
    // links taken but never played: 5 of the last 10 (older than 2 minutes) never reported playing
    const recent = (await r('LRANGE', 'ps:' + uid, 0, 9)) || [], watched = (await r('SMEMBERS', 'pb:' + uid)) || [];
    const old = recent.map((x) => x.split('|')).filter((x) => Date.now() - Number(x[1]) > 120000);
    const silent = old.filter((x) => watched.indexOf(x[0]) < 0).length;
    if (old.length >= 5 && silent >= 5 && (await r('SET', 'nowatch:' + uid, '1', 'NX', 'EX', 86400)) === 'OK') await SEC.alert('keys-no-watch', w, silent + ' of the last ' + old.length + ' video links were never played', req);
    await r('LPUSH', 'ps:' + uid, psid + '|' + Date.now()); await r('LTRIM', 'ps:' + uid, 0, 19); await r('EXPIRE', 'ps:' + uid, 86400);
  }
  return json(res, 200, yt ? { yt, session: 'S-' + psid, code } : { url, session: 'S-' + psid, code, minutes: mins });
}

module.exports = async (req, res) => {
  const s = readSession(req);
  if (!s) return json(res, 401, { error: 'signed_out' });

  if (req.method === 'GET') {
    try { return json(res, 200, { progress: await loadProgress(s.user.id) }); }
    catch (e) { return json(res, 502, { error: 'storage' }); }
  }

  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return json(res, 405, { error: 'method' }); }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (body && (body.action === 'play' || body.action === 'beat')) {
    if (!kvConfigured()) return json(res, 503, { error: 'no_storage' });
    try { return await play(req, res, s, body); }
    catch (e) { console.error('play', e); return json(res, 502, { error: 'player' }); }
  }
  const key = body && body.key;
  const at = body && body.completedAt;
  if (typeof key !== 'string' || !KEY.test(key)) return json(res, 400, { error: 'bad_key' });
  if (at !== null && (typeof at !== 'string' || isNaN(Date.parse(at)))) return json(res, 400, { error: 'bad_date' });

  if (!kvConfigured()) return json(res, 202, { saved: false, reason: 'no_storage' });
  // a lesson can only be completed once it's unlocked for this member
  if (/^ml:/.test(key) && at !== null) {
    try {
      const f = MOD.findLesson(await contentWithDefaults(), key);
      if (!f || !MOD.lessonOpen(f, MOD.levelOf(s.roles, isAdmin(s)), await loadProgress(s.user.id), isAdmin(s))) { await SEC.authFail(SEC.who(s), 'complete locked ' + key, req); return json(res, 403, { error: 'locked' }); }
    } catch (e) { return json(res, 502, { error: 'storage' }); }
  }
  if (/^(ch|bd:)/.test(key)) {
    try {
      const { access } = await gateFor(s, isAdmin(s));
      if (access.all[key] && !access.all[key].open) { await SEC.authFail(SEC.who(s), 'complete locked ' + key, req); return json(res, 403, { error: 'locked' }); }
    } catch (e) { return json(res, 502, { error: 'storage' }); }
  }
  try {
    // record the server's own clock for new completions so the date can't be backdated
    await saveProgress(s.user.id, key, at === null ? null : new Date().toISOString());
    return json(res, 200, { saved: true });
  } catch (e) { return json(res, 502, { error: 'storage' }); }
};

module.exports = require('./_lib').guard(module.exports, 'json');
