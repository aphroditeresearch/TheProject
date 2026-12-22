// The Akon v2 / Elevare security core (shared core 1.2.0), ported to The Project.
// Same rules, same alert kinds, same limits and the same admin tools; the only difference is the video:
// TPx's lessons are private Vercel Blob files, so instead of a VdoCipher key each play gets its own short-lived
// signed link (api/progress.js { action:'play' }), issued only after the same checks a VdoCipher key gets.
//
// What lives here: bans (Admin, BANNED_USERS in Vercel, api/_security.js), probation, related accounts,
// holds at the door (watchlist, alt accounts on a banned browser or network, brand-new Discord accounts),
// the security log with per-member evidence, staff-chat alerts, automatic timeouts for repeated ripping
// signals, VPN flags, viewer / sign-in / play codes, help requests, the one-click leak response and the
// health report + daily summary.
const crypto = require('crypto');
const L = require('./_lib');

const P = L.KEY_PREFIX;
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const parse = (raw) => { try { return JSON.parse(raw); } catch (e) { return null; } };
const ID = /^\d{5,25}$/;
// one Redis command on a prefixed key: r('SADD', 'blocked', uid)
async function r(cmd, key, ...args) { return L.kv([cmd, key].concat(args.map(String))); }
function env(name, def) { const v = String(process.env[name] || '').trim(); return v || (def === undefined ? '' : def); }
function list(name) { return env(name).split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean); }
function ip(req) { return (req && L.clientIp(req)) || 'unknown'; }
function hdr(req, name, n) { try { return decodeURIComponent(String(((req && req.headers) || {})[name] || '')).slice(0, n); } catch (e) { return ''; } }
function adminId(uid) { return L.adminIds().indexOf(String(uid || '')) >= 0; }
// the session's member as the core names them
function who(s) { return s && s.user ? { uid: String(s.user.id), name: s.user.displayName || s.user.username || '', username: s.user.username || '', admin: L.isStaff(s) } : null; }

/* ---------- the code-side security lists (api/_security.js) ---------- */
function security() {
  let x = {}; try { x = require('./_security.js'); } catch (e) { x = {}; }
  return { banned: (x.banned || []).map(String), probation: x.probation || {}, linked: x.linked || [], countAlso: x.countAlso || [] };
}

/* ---------- bans ---------- */
// Banned: Admin > Block, BANNED_USERS in Vercel (can't be undone from the site, survives the database being
// cleared), or api/_security.js `banned`.
function envBanned(uid) { return list('BANNED_USERS').indexOf(String(uid)) >= 0; }
function codeBanned(uid) { return security().banned.indexOf(String(uid)) >= 0; }
async function isBlocked(uid) {
  if (!uid) return false;
  if (probationOf(uid)) { try { await probationSetup(String(uid)); } catch (e) {} }
  if (envBanned(uid)) return true;
  if (codeBanned(uid)) { try { await r('SADD', 'blocked', String(uid)); } catch (e) {} return true; }
  if (!L.kvConfigured()) return false;
  try { return Number(await r('SISMEMBER', 'blocked', String(uid))) === 1; } catch (e) { return false; }
}

/* ---------- probation: a member let back in on strict terms ---------- */
//   country: only from this country (2-letter code) · noVpn: any VPN / hosting network refused
//   timeoutHours: length of their automatic timeout (everyone else: 1) · restart: a label; the first time they
//   connect under it their block is lifted and their progress wiped (change it to wipe again)
function probationOf(uid) { return security().probation[String(uid || '')] || null; }
async function probationSetup(uid) {
  const p = probationOf(uid);
  if (!p || !p.restart || !L.kvConfigured()) return;
  const fk = 'prob:' + uid + ':' + p.restart;
  if (await r('GET', fk)) return;
  await r('SREM', 'blocked', uid);
  await r('SREM', 'vpnok', uid);
  await r('DEL', 'progress:' + uid);
  await r('DEL', 'unlocks:' + uid);
  await r('SET', fk, String(Date.now()));
  await hist(uid, { type: 'session', event: 'probation-start', uid, name: 'country ' + (p.country || 'any') + (p.noVpn ? ', no VPN' : '') + ', progress reset', t: Date.now() });
}
async function probationRefuse(req, uid) {
  const p = probationOf(uid);
  if (!p) return null;
  const cc = String((req.headers || {})['x-vercel-ip-country'] || '').toUpperCase();
  if (p.country && cc !== String(p.country).toUpperCase()) return 'country';
  if (p.noVpn) { const n = await netInfo(ip(req)); if (!n || n.vpn) return 'vpn'; }   // strict: unknown network = refused
  return null;
}
// related accounts (family / household): no account-sharing alerts between them
async function linkedTo(uid) {
  uid = String(uid || '');
  const out = new Set(((await r('SMEMBERS', 'link:' + uid)) || []).map(String));
  security().linked.forEach((p) => { if (p.map(String).indexOf(uid) >= 0) p.forEach((x) => { if (String(x) !== uid) out.add(String(x)); }); });
  return out;
}

/* ---------- security log + staff-chat alerts ---------- */
// Everything goes to Admin > Security. Events that show intent to copy or rip content also go to the staff-chat
// webhook (DISCORD_STAFF_WEBHOOK), once per member per kind every 10 minutes, tagging ALERT_PING (role or user ids).
const RIP_KINDS = {
  'devtools': 'Opened developer tools (page shut)',
  'printscreen': 'Pressed PrintScreen',
  'screenshot-keys': 'Used the screenshot keys',
  'automation': 'Automated/bot browser',
  'session-mismatch': 'Login cookie used from another browser (possible account sharing or theft)',
  'auth-failures': 'Repeatedly tried lessons they can\u2019t access',
  'locked-probe': 'Tried to force-play a locked lesson',
  'admin-probe': 'Tried to use the admin tools',
  'rate-limit': 'Requested videos at a scraping rate',
  'geo-anomaly': 'Played from different countries the same day (VPN hopping or shared account)',
  'binge': 'Started many different videos in a short time (typical of ripping)',
  'timeout': 'Timed out for 10 minutes after repeated developer tools use',
  'shared-device': 'Two different accounts used the same browser (account sharing)',
  'device-limit': 'Tried to watch on more devices than allowed (account sharing)',
  'recorder-extension': 'A screen recorder extension added its controls to the page while watching',
  'no-gpu': 'Turned off hardware acceleration (the usual first step to record protected video)',
  'embedded-browser': 'Used a built-in app browser posing as Chrome (how video downloaders sign in)',
  'vm': 'Tried to watch inside a virtual machine (lets the real computer record it)',
  'keys-no-watch': 'Took video links again and again without playing them (how downloaders work)',
  'daily-limit': 'Hit the daily limit of different videos (bulk ripping pattern)',
  'auto-timeout': 'Timed out for 1 hour: too many ripping alerts in a short time',
  'probation-refused': 'Member on probation tried from a VPN or outside their approved country',
  'held': 'Held for review at sign-in (possible leaker or alt account)',
  'leak-response': 'Leak response: member blocked and evidence frozen',
};
const LABELS = Object.assign({}, RIP_KINDS, {
  'flags': 'Kept trying blocked actions', 'upload-limit': 'Uploaded too many files too fast (blocked)', 'login-limit': 'Too many sign-in attempts from one address (blocked)',
  'bad-origin': 'Request from another website was blocked', 'test': 'Test alert from the admin panel', 'session-replaced': 'Old session used after a newer sign-in (signed out)',
  'vpn': 'Used a VPN / hosting network', 'shared-ip': 'Several accounts from one network', 'new-account': 'Brand-new Discord account', 'blocked-login': 'Blocked member tried to sign in',
  'role-removed': 'Lost access in Discord (signed out)', 'ip-anomaly': 'Played from 3+ networks today', 'vm-likely': 'Browser looks like a virtual machine (hints only)',
  'extension': 'An extension added something to the page', 'device-takeover': 'Switched the playing device', 'help': 'Asked for help',
});
// Excessive ripping alerts: RIP_TIMEOUT_AFTER (default 3) different-looking ones within RIP_TIMEOUT_WINDOW minutes
// (default 60) = 1-hour timeout, signed out everywhere, video stopped. Each kind counts once per 10 minutes.
// Everyday things (screenshot keys, a locked lesson, request floods) and admins never count. 0 turns it off.
const COUNTS = { 'keys-no-watch': 1, 'geo-anomaly': 1, 'devtools': 1, 'blocked-action': 1, 'binge': 1, 'daily-limit': 1, 'automation': 1, 'vm': 1, 'embedded-browser': 1, 'recorder-extension': 1 };
const RIP_ACTIONS = /^(Save page|View page source|Developer tools shortcut|Print)/;
function ripIntent(kind, detail) {
  if (RIP_KINDS[kind]) return RIP_KINDS[kind];
  if (kind === 'blocked-action' && RIP_ACTIONS.test(String(detail || ''))) return 'Tried: ' + detail;
  return null;
}
function staffWebhook() {
  const h = env('DISCORD_STAFF_WEBHOOK') || env('ALERT_WEBHOOK');
  return /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(h) ? h : '';
}
function pingLine() {
  const v = env('ALERT_PING');
  if (!v || v === 'none') return { text: '', roles: [], users: [] };
  const roles = [], users = [];
  v.split(',').map((x) => x.trim()).filter(Boolean).forEach((x) => { if (/^user:/.test(x)) users.push(x.slice(5)); else roles.push(x.replace(/^role:/, '')); });
  return { roles, users, text: roles.map((x) => '<@&' + x + '>').concat(users.map((u) => '<@' + u + '>')).join(' ') };
}
async function hook(body) {
  const h = staffWebhook(); if (!h) return false;
  try { const res = await fetch(h, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return res.ok; } catch (e) { return false; }
}
// who: { uid, name, admin } (a member) or null; req for network / browser
async function alert(kind, w, detail, req) {
  if (!L.kvConfigured()) return null;
  w = w || {};
  const h = (req && req.headers) || {};
  const entry = {
    t: Date.now(), at: new Date().toISOString(), kind: str(kind, 40),
    uid: w.uid ? String(w.uid) : null, id: w.uid ? String(w.uid) : '', name: str(w.name, 80) || null,
    detail: str(detail, 300), ip: req ? ip(req) : (w.ip || null),
    country: str(h['x-vercel-ip-country'], 4), city: hdr(req, 'x-vercel-ip-city', 40), ua: str(h['user-agent'], 200) || null,
  };
  try {
    await L.kvPipeline([['LPUSH', P + 'alerts', JSON.stringify(entry)], ['LTRIM', P + 'alerts', '0', '1999']]);
    await hist(entry.uid, Object.assign({ type: 'alert' }, entry));
  } catch (e) { /* never break the request because logging failed */ }
  const why = ripIntent(entry.kind, entry.detail);
  if (why && !w.admin && !adminId(entry.uid)) { try { await countRip(entry, req); } catch (e) {} }
  if (!why || !staffWebhook()) return entry;
  try { if ((await r('SET', 'hook:' + (entry.uid || entry.ip) + ':' + entry.kind, '1', 'NX', 'EX', 600)) !== 'OK') return entry; } catch (e) {}
  const ping = pingLine();
  await hook({
    username: 'The Project Security',
    content: (ping.text ? ping.text + ' ' : '') + '\u26a0\ufe0f Possible content ripping on The Project',
    allowed_mentions: { parse: [], roles: ping.roles, users: ping.users },
    embeds: [{ title: why, color: 0xE5484D, timestamp: entry.at,
      fields: [
        { name: 'Member', value: (entry.name || 'Unknown') + (entry.uid ? ' (<@' + entry.uid + '>)' : ''), inline: true },
        { name: 'Discord ID', value: entry.uid || 'not signed in', inline: true },
        { name: 'Network', value: entry.ip || 'unknown', inline: true },
        { name: 'Detail', value: (entry.detail || entry.kind).slice(0, 300) },
        { name: 'Browser', value: (entry.ua || 'unknown').slice(0, 200) },
      ],
      footer: { text: 'Event: ' + entry.kind + ' \u00b7 Admin > Security has the full history' } }],
  });
  return entry;
}
async function countRip(entry, req) {
  const after = parseInt(env('RIP_TIMEOUT_AFTER', '3'), 10);
  if (!after || after < 1 || !entry.uid) return;
  if (!COUNTS[entry.kind] && security().countAlso.indexOf(entry.kind) < 0) return;
  if ((await r('SET', 'ripc:' + entry.uid + ':' + entry.kind, '1', 'NX', 'EX', 600)) !== 'OK') return;
  const win = Math.max(5, parseInt(env('RIP_TIMEOUT_WINDOW', '60'), 10) || 60) * 60000, now = Date.now(), lk = 'ripz:' + entry.uid;
  await r('LPUSH', lk, now + ':' + entry.kind); await r('LTRIM', lk, 0, 49); await r('EXPIRE', lk, Math.ceil(win / 1000));
  const recent = ((await r('LRANGE', lk, 0, 49)) || []).filter((x) => now - parseInt(String(x), 10) < win);
  if (recent.length < after) return;
  await r('DEL', lk);
  const pb = probationOf(entry.uid);
  const secs = pb && pb.timeoutHours ? Math.round(pb.timeoutHours * 3600) : 3600;
  await timeoutMember(entry.uid, secs, true, 'Several protection checks went off in a short time');
  const kinds = {};
  recent.forEach((x) => { const k = String(x).split(':').slice(1).join(':'); kinds[k] = (kinds[k] || 0) + 1; });
  await alert('auto-timeout', { uid: entry.uid, name: entry.name }, recent.length + ' ripping alerts within ' + Math.round(win / 60000) + ' min (' +
    Object.keys(kinds).map((k) => k + (kinds[k] > 1 ? ' x' + kinds[k] : '')).join(', ') + '). Signed out everywhere, video stopped, no video for ' +
    (secs >= 7200 ? secs / 3600 + ' hours (probation)' : '1 hour') + '.', req);
}
// Timeout: every API call answers 423 until it's over. signOut also ends every session and the live video.
async function timeoutMember(uid, secs, signOut, why) {
  uid = String(uid);
  const left = Number(await r('TTL', 'timeout:' + uid));
  if (!(left > secs)) {
    const t = { until: new Date(Date.now() + secs * 1000).toISOString(), reason: str(why || 'Abusing the website', 120), at: new Date().toISOString() };
    await r('SET', 'timeout:' + uid, JSON.stringify(t), 'EX', secs);
  }
  await r('SADD', 'timedout', uid);
  await r('HINCRBY', 'flags:' + uid, 'timeouts', 1);
  await r('DEL', 'dev:' + uid);
  if (!signOut) return;
  await r('DEL', 'active:' + uid);
  await r('HDEL', 'live', uid);
}
// clears a member's rate limits and strike counters (Lift timeout / Reset devices in Admin)
async function clearLimits(uid) {
  for (const k of ['rl:req:', 'rl:fail:', 'rl:play:', 'rl:flag:', 'ripz:', 'dtc:', 'probref:', 'rlhit:', 'rl:flagburst:', 'rl:dtburst:']) await r('DEL', k + uid);
}
// repeated refused lessons raise an alert
async function authFail(w, what, req) {
  const k = 'rl:fail:' + w.uid, n = Number(await r('INCR', k));
  if (n === 1) await r('EXPIRE', k, 600);
  if (n === 5) await alert('auth-failures', w, '5 refused requests in 10 min (last: ' + what + ')', req);
}
// what a member's requests were (a 1-in-10 sample, last 40, kept 10 minutes), so a flood can be traced
async function noteReq(uid, req) {
  try { const u = String(req.url || '').split('?'); const what = req.method + ' ' + u[0] + (u[1] ? '?' + u[1].slice(0, 30) : '');
    await r('LPUSH', 'rq:' + uid, what); await r('LTRIM', 'rq:' + uid, 0, 39); await r('EXPIRE', 'rq:' + uid, 600); } catch (e) {}
}
async function topReqs(uid) {
  const l = (await r('LRANGE', 'rq:' + uid, 0, 39)) || [], c = {};
  l.forEach((x) => { c[x] = (c[x] || 0) + 1; });
  return Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, 3).map((x) => x + ' x' + c[x]).join(', ');
}

/* ---------- network lookup (IPinfo Lite; flag only) ---------- */
const VPN_NET = new RegExp('m247|datacamp|cdn77|packethub|tefincom|proton|mullvad|31173|nord|express ?vpn|surfshark|private internet|kape|windscribe|tunnelbear|' +
  'ipvanish|hide\\.me|cyberghost|purevpn|digitalocean|ovh|hetzner|linode|akamai|vultr|choopa|leaseweb|amazon|aws|google|microsoft|azure|oracle|alibaba|tencent|contabo|' +
  'clouvider|zenlayer|hosting|datacenter|data center|g-core|gcore|ionos|scaleway|quadranet|psychz|hostwinds|cloudflare|servers|colocation|vpn', 'i');
async function netInfo(addr) {
  const token = env('IPINFO_TOKEN');
  if (!token || !addr || addr === 'unknown' || /^(127\.|10\.|192\.168\.|::1$)/.test(addr)) return null;
  try { const hit = await r('GET', 'net:' + addr); if (hit) return JSON.parse(hit); } catch (e) {}
  try {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 2500);
    const res = await fetch(env('IPINFO_API', 'https://api.ipinfo.io') + '/lite/' + encodeURIComponent(addr) + '?token=' + encodeURIComponent(token), { signal: ctl.signal });
    clearTimeout(tm);
    if (!res.ok) return null;
    const d = await res.json(), org = str(d.as_name, 80);
    const info = { asn: str(d.asn, 12), org, vpn: VPN_NET.test(org + ' ' + (d.as_domain || '')) && !/google fiber/i.test(org) };
    await r('SET', 'net:' + addr, JSON.stringify(info), 'EX', 7 * 86400);
    return info;
  } catch (e) { return null; }
}
async function vpnTrusted(uid) { return !!uid && Number(await r('SISMEMBER', 'vpnok', String(uid))) === 1; }
async function noteNet(w, req, where) {
  const n = await netInfo(ip(req));
  if (n && n.vpn && w && w.uid && !(await vpnTrusted(w.uid))) {
    if ((await r('SET', 'vpnseen:' + w.uid + ':' + n.asn, '1', 'NX', 'EX', 86400)) === 'OK') await alert('vpn', w, where + ' via ' + n.asn + ' ' + n.org, req);
  }
  return n;
}

/* ---------- codes printed in the watermarks ---------- */
const A32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function code6(salt, v) { const h = crypto.createHmac('sha256', env('SESSION_SECRET') + salt).update(String(v)).digest(); let o = ''; for (let i = 0; i < 6; i++) o += A32[h[i] % 32]; return o; }
function memberCode(uid) { return code6(':code', uid); }       // the viewer code, same for every sign-in
function signinCode(sid) { return code6(':signin', sid); }     // one sign-in (P-…), can't be used to take the session over

/* ---------- per-member evidence trail ---------- */
async function hist(uid, entry) {
  if (!uid || !L.kvConfigured()) return;
  try { await L.kvPipeline([['LPUSH', P + 'hist:' + uid, JSON.stringify(entry)], ['LTRIM', P + 'hist:' + uid, '0', '2999']]); } catch (e) {}
}

/* ---------- catching leakers and alt accounts at the door ---------- */
// A sign-in is held for review (never let in, never auto-banned) when the Discord ID is on the watchlist, the
// browser was used before by a banned or watchlisted account, the network was used by a banned account in the
// last 90 days (ALT_IP=0 turns this off), or the Discord account is younger than ALT_NEW_DAYS days (default 14; 0 off).
const DEVICE_COOKIE = 'theproject_dev';
const ALT_TTL = 90 * 86400;
function deviceId(req) { const d = L.parseCookies(req)[DEVICE_COOKIE] || ''; return /^[a-f0-9]{24}$/.test(d) ? d : ''; }
// the long-lived browser id (set at sign-in); returns [id, Set-Cookie or null]
function ensureDevice(req) {
  const d = deviceId(req); if (d) return [d, null];
  const n = crypto.randomBytes(12).toString('hex');
  return [n, L.cookie(DEVICE_COOKIE, n, 2 * 365 * 86400)];
}
async function trackSeen(uid, req, dev) {
  const d = dev || deviceId(req), p = L.clientIp(req);
  const put = async (k, v) => { await r('SADD', k, v); await r('EXPIRE', k, ALT_TTL); };
  if (d) { await put('seen:dev:' + d, uid); await put('udevs:' + uid, d); }
  if (p) { await put('seen:ip:' + p, uid); await put('uips:' + uid, p); }
}
async function nameOf(uid) {
  try { const m = parse(await r('HGET', 'members', uid)); if (m) return m.displayName || m.username || uid; } catch (e) {}
  try { return (parse(await r('HGET', 'users', uid)) || {}).name || uid; } catch (e) { return uid; }
}
async function watchOf(uid) { return parse(await r('HGET', 'watch', uid)); }
function createdAt(uid) { try { return Number((BigInt(uid) >> 22n) + 1420070400000n); } catch (e) { return null; } }
async function screenSignIn(uid, req, dev) {
  const reasons = [];
  const w = await watchOf(uid);
  if (w) reasons.push('On the watchlist' + (w.note ? ': ' + w.note : ''));
  if (Number(await r('SISMEMBER', 'altok', uid)) === 1) return reasons;   // approved before
  const bad = async (x) => (await isBlocked(x)) ? 'banned' : (await watchOf(x)) ? 'watchlisted' : '';
  const d = dev || deviceId(req);
  if (d) {
    for (const x of ((await r('SMEMBERS', 'seen:dev:' + d)) || []).filter((x) => x !== uid)) {
      const why = await bad(x);
      if (why) { reasons.push('Same browser as ' + why + ' account ' + (await nameOf(x)) + ' (' + x + ')'); break; }
    }
  }
  if (env('ALT_IP', '1') !== '0' && L.clientIp(req)) {
    for (const x of ((await r('SMEMBERS', 'seen:ip:' + L.clientIp(req))) || []).filter((x) => x !== uid)) {
      if (await isBlocked(x)) { reasons.push('Same network as banned account ' + (await nameOf(x)) + ' (' + x + ')'); break; }
    }
  }
  const days = parseInt(env('ALT_NEW_DAYS', '14'), 10), created = createdAt(uid);
  if (days > 0 && created && Date.now() - created < days * 86400000) reasons.push('Discord account only ' + Math.max(0, Math.floor((Date.now() - created) / 86400000)) + ' days old');
  return reasons;
}
async function holdMember(w, reasons, req) {
  await r('SET', 'hold:' + w.uid, JSON.stringify({ t: Date.now(), name: w.name || '', reasons, ip: req ? ip(req) : '' }));
  await r('SADD', 'holds', w.uid);
  await r('DEL', 'active:' + w.uid);   // any session ends now
  await r('DEL', 'dev:' + w.uid);
  await r('HDEL', 'live', w.uid);
  await alert('held', w, reasons.join(' \u00b7 '), req);
}
// after a ban: every account that used the same browser is held too
async function holdLinked(uid, req) {
  const held = [];
  for (const d of ((await r('SMEMBERS', 'udevs:' + uid)) || [])) {
    for (const x of ((await r('SMEMBERS', 'seen:dev:' + d)) || [])) {
      if (x === uid || held.indexOf(x) >= 0 || (await isBlocked(x)) || (await r('GET', 'hold:' + x))) continue;
      await r('SREM', 'altok', x);
      await holdMember({ uid: x, name: await nameOf(x) }, ['Same browser as banned account ' + (await nameOf(uid)) + ' (' + uid + ')'], req);
      held.push(x);
    }
  }
  return held;
}
async function isHeld(uid) { return !!(uid && L.kvConfigured() && (await r('GET', 'hold:' + uid))); }

/* ---------- student care: where they stand, plain reasons, asking for help ---------- */
const REASONS = {
  timeout: 'Several protection checks went off in a short time (for example a screen recorder, developer tools or a virtual machine), so the site is paused for a while. This lifts by itself.',
  blocked: 'This account has been stopped by the admins.',
  probation: 'This account can only be used from its approved country and home internet.',
  review: 'A new account on a browser or network already used by another member is waiting for an admin to approve it.',
};
function reason(code) { return REASONS[code] || ''; }
async function standing(uid) {
  const after = parseInt(env('RIP_TIMEOUT_AFTER', '3'), 10) || 0;
  if (!after) return { strikes: 0, of: 0 };
  const win = Math.max(5, parseInt(env('RIP_TIMEOUT_WINDOW', '60'), 10) || 60) * 60000, now = Date.now();
  const recent = ((await r('LRANGE', 'ripz:' + uid, 0, 49)) || []).filter((x) => now - parseInt(String(x), 10) < win);
  return { strikes: recent.length, of: after, minutes: Math.round(win / 60000) };
}
function now36() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
async function post(text) {
  const h = env('DAILY_WEBHOOK') || staffWebhook();
  if (!h) return false;
  try { const res = await fetch(h, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: String(text).slice(0, 1990), allowed_mentions: { parse: [] } }) }); return res.ok; }
  catch (e) { return false; }
}
// POST /api/member { action:'help', text }: works while timed out, on probation or held (3 a day)
async function help(s, b, req) {
  const w = who(s), text = str(b && b.text, 1000).trim();
  if (text.length < 3) return [400, { error: 'text' }];
  if (!(await L.rateLimit('help:' + w.uid, 3, 86400))) return [429, { error: 'slow' }];
  const tl = Number(await r('TTL', 'timeout:' + w.uid));
  const state = (await isHeld(w.uid)) ? 'held for review' : tl > 0 ? 'timeout ' + Math.ceil(tl / 60) + ' min' : 'ok';
  const entry = { id: now36(), t: Date.now(), uid: w.uid, name: w.name, code: memberCode(w.uid), text, state, page: str(b.page, 60) };
  await r('LPUSH', 'help', JSON.stringify(entry)); await r('LTRIM', 'help', 0, 499);
  await hist(w.uid, Object.assign({ type: 'help' }, entry));
  await post('\ud83c\udd98 **Help request** from ' + entry.name + ' (' + w.uid + ', ' + state + ')\n> ' + text.replace(/\n/g, '\n> '));
  return [200, { ok: true }];
}
async function helpList() { return ((await r('LRANGE', 'help', 0, 99)) || []).map(parse).filter(Boolean); }
async function helpDone(adminName, id) {
  const raw = (await r('LRANGE', 'help', 0, 499)) || [];
  for (let i = 0; i < raw.length; i++) { const h = parse(raw[i]); if (h && h.id === id) { h.done = { t: Date.now(), by: adminName }; await r('LSET', 'help', i, JSON.stringify(h)); return true; } }
  return false;
}

/* ---------- one-click leak response ---------- */
// q is anything off a leaked copy: the viewer code (@ABC123), a play code (S-XXXXXXXX), a sign-in code (P-…) or a Discord ID
async function findMember(q0) {
  let q = String(q0 || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 40);
  if (/^\d{5,25}$/.test(String(q0 || '').trim())) return { uid: String(q0).trim(), via: 'Discord ID' };
  if (/^[0-9A-F]{8}$/.test(q)) q = 'S-' + q;
  if (/^P-/.test(q)) { const x = parse(await r('HGET', 'sics', q)); if (x && x.uid) return { uid: x.uid, via: 'sign-in code ' + q }; }
  if (/^S-/.test(q)) { for (const raw of ((await r('LRANGE', 'plays', 0, 19999)) || [])) { const p = parse(raw); if (p && p.sid === q) return { uid: p.uid, via: 'play code ' + q, play: p }; } }
  const code = q.replace(/^@/, '');
  for (const flat of [(await r('HKEYS', 'users')) || [], (await r('HKEYS', 'members')) || []]) {
    for (const id of flat) if (memberCode(id) === code) return { uid: id, via: 'viewer code @' + code };
  }
  return null;
}
async function evidence(uid) {
  const mine = async (key, n) => ((await r('LRANGE', key, 0, n)) || []).map(parse).filter((x) => x && String(x.uid || x.id) === String(uid));
  return {
    user: Object.assign({}, parse(await r('HGET', 'members', uid)) || {}, parse(await r('HGET', 'users', uid)) || {}),
    plays: (await mine('plays', 19999)).slice(0, 200),
    alerts: (await mine('alerts', 1999)).slice(0, 200),
    history: ((await r('LRANGE', 'hist:' + uid, 0, 299)) || []).map(parse).filter(Boolean),
  };
}
async function leak(s, b, req) {
  const f = await findMember(b.q);
  if (!f) return [404, { error: 'not_found' }];
  const uid = String(f.uid), me = who(s);
  if (uid === me.uid) return [400, { error: 'self' }];
  if (adminId(uid)) return [400, { error: 'admin' }];
  const ev = await evidence(uid);
  await r('SADD', 'blocked', uid);
  for (const k of ['dev:', 'active:', 'hold:']) await r('DEL', k + uid);
  await r('SREM', 'holds', uid); await r('HDEL', 'live', uid);
  await L.sessLog('revoked', { user: { id: uid, displayName: 'leak response by ' + me.name } }, req);
  let held = []; try { held = (await holdLinked(uid, req)) || []; } catch (e) { held = []; }
  const id = now36();
  const entry = { id, t: Date.now(), uid, name: ev.user.displayName || ev.user.name || '', username: ev.user.username || '', code: memberCode(uid), via: f.via,
    q: str(b.q, 40), note: str(b.note, 300), by: me.name || me.uid, held, plays: ev.plays.length, alerts: ev.alerts.length };
  await r('SET', 'leak:' + id, JSON.stringify(Object.assign({ entry }, ev)), 'EX', 400 * 86400);
  await r('LPUSH', 'leaks', JSON.stringify(entry)); await r('LTRIM', 'leaks', 0, 199);
  await alert('leak-response', me, 'blocked ' + uid + ' (' + f.via + ')' + (held.length ? '; held ' + held.length + ' linked account(s)' : '') + (entry.note ? ' - ' + entry.note : ''), req);
  await post('\ud83d\udea8 **Leak response** by ' + entry.by + ': ' + (entry.name || uid) + ' (' + uid + ', @' + entry.code + ') blocked, signed out everywhere, video stopped. Found by ' +
    f.via + '. Evidence frozen: ' + entry.plays + ' plays, ' + entry.alerts + ' alerts.' + (held.length ? ' ' + held.length + ' linked account(s) held for review.' : ''));
  return [200, { ok: true, leak: entry }];
}
async function leakUndo(s, id, req) {
  const raw = (await r('LRANGE', 'leaks', 0, 199)) || [];
  for (let i = 0; i < raw.length; i++) {
    const e = parse(raw[i]);
    if (e && e.id === id) { await r('SREM', 'blocked', e.uid); e.undone = { t: Date.now(), by: who(s).name }; await r('LSET', 'leaks', i, JSON.stringify(e)); await alert('unblocked', who(s), 'leak response undone for ' + e.uid, req); return true; }
  }
  return false;
}

/* ---------- health + daily summary ---------- */
async function ping() {
  const t0 = Date.now();
  try { await L.kvPipeline([['PING']]); return { ok: true, ms: Date.now() - t0 }; }
  catch (e) { return { ok: false, ms: Date.now() - t0, error: str(e.message || e, 120) }; }
}
const NEEDED = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID', 'SESSION_SECRET'];
const USEFUL = ['DISCORD_STAFF_WEBHOOK', 'ALERT_PING', 'IPINFO_TOKEN', 'CRON_SECRET', 'SITE_HOSTS', 'BANNED_USERS'];
async function report() {
  const db = await ping();
  const out = { t: Date.now(), core: '1.2.0 (TPx port)', db, checks: [], day: {} };
  const check = (ok, name, fix) => out.checks.push({ ok: !!ok, name, fix: ok ? '' : fix });
  check(db.ok, 'Database answers' + (db.ok ? ' (' + db.ms + ' ms)' : ''), 'Check the Upstash settings in Vercel and the Upstash dashboard.');
  if (db.ok && db.ms > 1500) check(false, 'Database is slow (' + db.ms + ' ms)', 'Check the Upstash region and plan.');
  NEEDED.forEach((n) => check(!!env(n), n + ' is set', 'Add ' + n + ' in Vercel > Settings > Environment Variables.'));
  check(!!staffWebhook(), 'Staff-chat alerts connected', 'Add DISCORD_STAFF_WEBHOOK (the staff-chat webhook URL) in Vercel.');
  out.settings = USEFUL.map((n) => ({ name: n, set: !!env(n) }));
  if (!db.ok) return out;
  const since = Date.now() - 86400000;
  const recent = async (key, n) => ((await r('LRANGE', key, 0, n)) || []).map(parse).filter((x) => x && Number(x.t || Date.parse(x.at)) >= since);
  const alerts = await recent('alerts', 1999), kinds = {};
  alerts.forEach((a) => { kinds[a.kind] = (kinds[a.kind] || 0) + 1; });
  const plays = await recent('plays', 4999), open = (await helpList()).filter((h) => !h.done);
  out.day = { plays: plays.length, watchers: new Set(plays.map((p) => p.uid)).size, alerts: alerts.length, kinds,
    timeouts: alerts.filter((a) => a.kind === 'auto-timeout' || a.kind === 'timeout').length, leaks: (await recent('leaks', 199)).length };
  out.now = { timedOut: Number(await r('SCARD', 'timedout')) || 0, blocked: Number(await r('SCARD', 'blocked')) || 0, held: Number(await r('SCARD', 'holds')) || 0, helpOpen: open.length };
  const stuck = (kinds['play-error'] || 0) + (kinds['play-stuck'] || 0);
  check(stuck < 10, 'Players working (' + stuck + ' trouble report(s) in 24 h)', 'Many students hit player trouble: filter the security log by play-error.');
  check((kinds['rate-limit'] || 0) < 5, 'Request limits quiet (' + (kinds['rate-limit'] || 0) + ' hit(s) in 24 h)', 'Students are being slowed down: see the rate-limit alerts for which page.');
  check(open.length === 0, 'No unanswered help requests', open.length + ' student(s) asked for help.');
  out.ok = out.checks.every((c) => c.ok);
  return out;
}
function summary(x) {
  const lines = ['\ud83d\udccb **Daily summary - The Project** (' + new Date(x.t).toISOString().slice(0, 10) + ')', (x.ok ? '\u2705 All checks pass' : '\u26a0\ufe0f Needs attention')];
  if (x.day && x.day.plays != null) {
    lines.push('Last 24 h: ' + x.day.watchers + ' student(s) watched ' + x.day.plays + ' video(s); ' + x.day.alerts + ' security event(s), ' + x.day.timeouts + ' timeout(s), ' + x.day.leaks + ' leak response(s).');
    const top = Object.keys(x.day.kinds).sort((a, b) => x.day.kinds[b] - x.day.kinds[a]).slice(0, 6).map((k) => k + ' ' + x.day.kinds[k]);
    if (top.length) lines.push('Top events: ' + top.join(', '));
    lines.push('Right now: ' + x.now.timedOut + ' timed out, ' + x.now.blocked + ' blocked, ' + x.now.held + ' waiting for review, ' + x.now.helpOpen + ' open help request(s).');
  }
  x.checks.filter((c) => !c.ok).forEach((c) => lines.push('\u2022 ' + c.name + ' - ' + c.fix));
  return lines.join('\n');
}
// once a day from Vercel Cron; posts at most once a day whoever calls it
async function daily() {
  const day = new Date().toISOString().slice(0, 10);
  if ((await r('SET', 'daily:' + day, '1', 'NX', 'EX', 30 * 3600)) !== 'OK') return { ok: true, already: true };
  const x = await report(), sent = await post(summary(x));
  await r('SET', 'daily:last', JSON.stringify({ t: Date.now(), ok: x.ok, sent }));
  return { ok: true, sent };
}

/* ---------- Discord access re-check (before every video, like a VdoCipher key) ---------- */
// null = still allowed, else the error. If Discord can't confirm, the play is refused (safe side).
async function freshAccess(s, req) {
  if (L.isStaff(s)) return null;
  if (!s.at) return 'no_access';
  const m = await L.discord('/users/@me/guilds/' + L.env('DISCORD_GUILD_ID') + '/member', s.at);
  if (m.status === 404) { await alert('role-removed', who(s), 'left the Discord server', req); return 'no_access'; }
  if (m.status !== 200) return 'discord';
  const roles = m.data.roles || [];
  const need = L.env('MEMBER_ROLE_ID', true);
  const blockedWhy = (need && roles.indexOf(need) < 0 && !require('./_modules').canSignIn(roles, false)) ? 'no_access' : await require('./_gate').signInBlock(s.user.id, roles, false);
  if (blockedWhy) { await alert('role-removed', who(s), 'access role gone', req); return blockedWhy; }
  s._freshRoles = roles;   // the roles right now (a member who just upgraded gets their new modules at once)
  return null;
}

module.exports = {
  r, env, who, ip, security, envBanned, codeBanned, isBlocked, probationOf, probationRefuse, linkedTo,
  RIP_KINDS, LABELS, ripIntent, alert, countRip, timeoutMember, clearLimits, authFail, noteReq, topReqs, staffWebhook, hook,
  netInfo, vpnTrusted, noteNet, memberCode, signinCode, hist, DEVICE_COOKIE, deviceId, ensureDevice, trackSeen, nameOf, watchOf, createdAt,
  screenSignIn, holdMember, holdLinked, isHeld, reason, standing, help, helpList, helpDone, findMember, evidence, leak, leakUndo,
  ping, report, summary, daily, post, freshAccess,
};
