// Shared helpers for the Discord sign-in functions.
// Files in /api that start with "_" are not exposed as routes on Vercel.

const crypto = require('crypto');

const DISCORD_API = 'https://discord.com/api/v10';
const SESSION_COOKIE = 'theproject_session';
const STATE_COOKIE = 'theproject_oauth_state';
const SESSION_DAYS = 7;
const ROLE_REFRESH_MS = 5 * 60 * 1000; // re-check Discord roles at most every 5 minutes

// Values are trimmed: a tab or space pasted along with a value in Vercel would otherwise break sign-in.
function env(name, optional) {
  const v = (process.env[name] || '').trim();
  if (!v && !optional) throw new Error('Missing environment variable ' + name);
  return v || '';
}

/* ---------- cookies ---------- */
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function cookie(name, value, maxAgeSec) {
  const parts = [name + '=' + encodeURIComponent(value), 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeSec !== null) parts.push('Max-Age=' + maxAgeSec);
  if (process.env.NODE_ENV !== 'development') parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(name) {
  return cookie(name, '', 0);
}

/* ---------- signed session token (HMAC-SHA256) ---------- */
function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(crypto.createHmac('sha256', env('SESSION_SECRET')).update(body).digest());
  return body + '.' + mac;
}

function verify(token) {
  if (!token || token.indexOf('.') < 0) return null;
  const [body, mac] = token.split('.');
  const expect = b64url(crypto.createHmac('sha256', env('SESSION_SECRET')).update(body).digest());
  const a = Buffer.from(mac || ''), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
  catch (e) { return null; }
  if (!data || !data.exp || Date.now() > data.exp) return null;
  return data;
}

/* ---------- sessions: a signed session id in the cookie, the session itself in Redis (same model as Akon v2 / Elevare) ----------
   The Discord token never leaves the server. One active session per account (a new sign-in ends the old one), the session is
   tied to the browser it started in, it ends after SESSION_IDLE_MINUTES (default 30) without activity, and the cookie is gone
   when Chrome is closed. guard() loads and checks the session before every route, so readSession() stays a plain lookup. */
const SESSION_TTL = SESSION_DAYS * 86400;
function fingerprint(req) {
  const ua = String((req.headers || {})['user-agent'] || '').replace(/[\d._]+/g, '');
  return crypto.createHash('sha256').update(ua).digest('base64url').slice(0, 16);
}
function cookieSid(req) {
  const t = verify(parseCookies(req)[SESSION_COOKIE]);
  return t && t.sid && /^[a-f0-9]{48}$/.test(t.sid) ? t.sid : null;
}
async function loadSession(req) {
  if (req._sessLoaded) return req._sess || null;
  req._sessLoaded = true; req._sess = null;
  const sid = cookieSid(req); if (!sid || !kvConfigured()) return null;
  try { const v = await kv(['GET', 'sess:' + sid]); const s = v ? JSON.parse(v) : null; if (s && s.user && s.user.id && s.sid === sid) req._sess = s; } catch (e) {}
  return req._sess;
}
function readSession(req) { return (req && req._sess && req._sess.user && req._sess.user.id) ? req._sess : null; }
// starts a session (sign-in) or saves changes to the current one; returns the Set-Cookie value
async function writeSession(res, data, req) {
  const s = Object.assign({}, data);
  const fresh = !s.sid;
  if (fresh){ s.sid = crypto.randomBytes(24).toString('hex'); s.t0 = Date.now(); s.seen = Date.now(); s.fp = req ? fingerprint(req) : null; }
  delete s.exp;
  await kv(['SET', 'sess:' + s.sid, JSON.stringify(s), 'EX', String(SESSION_TTL)]);
  if (fresh){ await kv(['SET', 'active:' + s.user.id, s.sid, 'EX', String(SESSION_TTL)]); await sessLog('signin', s, req); }
  if (req) req._sess = s;
  return cookie(SESSION_COOKIE, sign({ sid: s.sid, exp: Date.now() + SESSION_TTL * 1000 }), null);
}
async function destroySession(req, why) {
  const s = await loadSession(req); const sid = s ? s.sid : cookieSid(req);
  if (sid && kvConfigured()){ try { await kv(['DEL', 'sess:' + sid]); } catch (e) {} }
  if (s && why) await sessLog(why, s, req);
  req._sess = null;
  return clearCookie(SESSION_COOKIE);
}
// sign-in / sign-out history (Admin → Settings)
async function sessLog(event, s, req) {
  if (!kvConfigured()) return;
  try {
    const h = (req && req.headers) || {};
    const e = { t: Date.now(), event, uid: s && s.user && s.user.id, name: s && s.user && (s.user.displayName || s.user.username), ip: req ? clientIp(req) : null,
      ua: String(h['user-agent'] || '').slice(0, 160), country: String(h['x-vercel-ip-country'] || '').slice(0, 4),
      city: (() => { try { return decodeURIComponent(String(h['x-vercel-ip-city'] || '')).slice(0, 40); } catch (x) { return ''; } })() };
    await kvPipeline([['LPUSH', KEY_PREFIX + 'sessions', JSON.stringify(e)], ['LTRIM', KEY_PREFIX + 'sessions', '0', '4999']]);
  } catch (e) {}
}
async function loadSessLog(n) {
  if (!kvConfigured()) return [];
  try { const [l] = await kvPipeline([['LRANGE', KEY_PREFIX + 'sessions', '0', String((n || 100) - 1)]]); return (l || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean); }
  catch (e) { return []; }
}
// the community rules every member agrees to before getting in (same gate as Akon v2 / Elevare). Raise RULES_V when they change.
// The text is the shared core's (Akon v2 / Elevare) word for word; {CODE} becomes the member's viewer code.
const RULES_V = 2;
const RULES_TEXT = [
  'What you see here stays here. Do not record, screenshot, download, share, resell or re-upload any lesson, in full or in part.',
  'Your account is yours alone. Do not share your login, and do not show lessons to others on your screen, in person or in calls.',
  'Every video is watermarked with your viewer code {CODE} and every view is logged with your account, time and network.',
  'Breaking these rules means a permanent ban from The Project and its Discord, and the owner may take further action.',
  'Respect the community: what is shared here stays here.',
  'Sign-ins, network, device and viewing activity are logged for security and may be used as evidence if these rules are broken.',
].join('\n');
async function agreement(uid) {
  if (!kvConfigured() || !uid) return null;
  try { const v = await kv(['HGET', 'agreements', String(uid)]); const a = v ? JSON.parse(v) : null; return a && a.v === RULES_V ? a : null; } catch (e) { return null; }
}
// members an admin has blocked from the site
async function isBlocked(uid) { return require('./_sec').isBlocked(uid); }
/* ---------- Discord ---------- */
function redirectUri(req) {
  const fixed = env('DISCORD_REDIRECT_URI', true).replace(/\/+$/, '');
  if (fixed) return /\/api\/callback$/.test(fixed) ? fixed : fixed + '/api/callback';   // "https://site.com" works too
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  return proto + '://' + req.headers.host + '/api/callback';
}

async function discord(path, accessToken) {
  const r = await fetch(DISCORD_API + path, { headers: { Authorization: 'Bearer ' + accessToken } });
  if (r.status === 404) return { status: 404 };
  if (!r.ok) return { status: r.status, error: await r.text() };
  return { status: 200, data: await r.json() };
}

function avatarUrl(user, member, guildId) {
  if (member && member.avatar) {
    const ext = member.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.${ext}?size=256`;
  }
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=256`;
  }
  return null;
}

function bannerUrl(user) {
  if (!user.banner) return null;
  const ext = user.banner.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/banners/${user.id}/${user.banner}.${ext}?size=600`;
}

// Build the profile the page shows from Discord's user + server-member objects.
function profileFrom(user, member, guildId) {
  return {
    id: user.id,
    username: user.username,
    displayName: (member && member.nick) || user.global_name || user.username,
    avatar: avatarUrl(user, member, guildId),
    banner: bannerUrl(user),
    joinedAt: (member && member.joined_at) || null,
    email: (user.email && user.verified !== false) ? user.email : null,
  };
}

/* ---------- optional progress storage (Upstash Redis / Vercel KV REST API) ---------- */
function kvConfigured() {
  return !!((process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) &&
            (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN));
}

// Every key this site writes starts with "theproject:", so it never reads or overwrites 00 Cleared's
// data (lessons, members, progress), even if both sites end up on the same Upstash database.
const KEY_PREFIX = 'theproject:';
async function kv(command) {
  command = [command[0], KEY_PREFIX + command[1]].concat(command.slice(2));
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
  if (!r.ok) throw new Error('KV error ' + r.status);
  return (await r.json()).result;
}

// Raw Redis access for backups: several commands in one request, keys passed exactly as given (no prefix added).
async function kvPipeline(commands) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  const r = await fetch(url.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
  if (!r.ok) throw new Error('KV error ' + r.status);
  return (await r.json()).map((x) => { if (x && x.error) throw new Error(x.error); return x && x.result; });
}

// Simple fixed-window rate limit in Redis: at most `limit` hits per `windowSec` for this key. Fails open if Redis is down.
async function rateLimit(key, limit, windowSec) {
  if (!kvConfigured()) return true;
  try {
    const k = KEY_PREFIX + 'rl:' + key;
    const [n] = await kvPipeline([['INCR', k]]);
    if (Number(n) === 1) await kvPipeline([['EXPIRE', k, String(windowSec)]]);   // the window starts with the first hit
    else if (Number(n) > limit) {   // a counter that lost its expiry would block forever: it heals itself
      const [ttl] = await kvPipeline([['TTL', k]]);
      if (Number(ttl) === -1 || Number(ttl) > windowSec) await kvPipeline([['EXPIRE', k, String(windowSec)]]);
    }
    return Number(n) <= limit;
  } catch (e) { return true; }
}

/* ---------- staff alerts: suspicious activity is listed for admins ---------- */
// Every alert is kept (last 200) for Admin → Settings. One alert per person per kind
// every 30 minutes, so a spammer can't flood the channel.
const STAFF_HOOK = /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const ALERT_TEXT = {
  'flags': 'Kept trying blocked actions',
  'devtools': 'Opened dev tools on the site',
  'rate-limit': 'Sent requests too fast (blocked)',
  'upload-limit': 'Uploaded too many files too fast (blocked)',
  'login-limit': 'Too many sign-in attempts from one address (blocked)',
  'admin-probe': 'Tried to use admin-only actions without being an admin',
  'bad-origin': 'Request from another website was blocked',
  'test': 'Test alert from the admin panel',
  'timeout': 'Timed out for 5 minutes (automatic)',
  'session-mismatch': 'Session cookie used from a different browser (signed out)',
  'session-replaced': 'Old session used after a newer sign-in (signed out)',
};
// Every alert goes to the security log (Admin → Security) and the member's evidence trail. Ripping signals also post to
// the staff-chat webhook (DISCORD_STAFF_WEBHOOK) and count toward the automatic timeout: see api/_sec.js.
function staffHook() { return require('./_sec').staffWebhook(); }
async function staffAlert(kind, who, detail, everySec, req) {
  if (!kvConfigured()) return false;
  try {
    who = who || {};
    const subject = who.id || ('ip:' + (who.ip || 'unknown'));
    const [first] = await kvPipeline([['SET', KEY_PREFIX + 'alerted:' + kind + ':' + subject, '1', 'EX', String(everySec || 600), 'NX']]);
    if (first !== 'OK') return false;   // already logged recently
    await require('./_sec').alert(kind, { uid: who.id || null, name: who.name || '', ip: who.ip || null, admin: !!(who.id && adminIds().includes(String(who.id))) }, detail, req);
    return true;
  } catch (e) { return false; }
}
/* ---------- automatic timeouts: heavy abuse locks a member out of the site for a few minutes ---------- */
// While timed out, every API call answers 423 { error:'timeout', until, reason } (admins are never timed out).
const TIMEOUT_SECS = 600;
async function timeoutOf(uid) {
  if (!kvConfigured() || !uid) return null;
  try { const [v] = await kvPipeline([['GET', KEY_PREFIX + 'timeout:' + uid]]); const t = v ? JSON.parse(v) : null; return t && Date.parse(t.until) > Date.now() ? t : null; }
  catch (e) { return null; }
}
async function timeoutUser(who, reason, secs) {
  if (!kvConfigured() || !who || !who.id) return null;
  const s = secs || TIMEOUT_SECS;
  try {
    await require('./_sec').timeoutMember(who.id, s, false, reason);
    const t = await timeoutOf(who.id);
    await staffAlert('timeout', who, String(reason || 'Abusing the website') + '. Locked out until ' + (t ? t.until.slice(11, 16) : '?') + ' UTC.', 60);
    return t;
  } catch (e) { return null; }
}
async function loadAlerts(n) {
  if (!kvConfigured()) return [];
  try { const [l] = await kvPipeline([['LRANGE', KEY_PREFIX + 'alerts', '0', String((n || 50) - 1)]]); return (l || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean); }
  catch (e) { return []; }
}

async function loadProgress(userId) {
  if (!kvConfigured()) return {};
  const flat = await kv(['HGETALL', 'progress:' + userId]);
  const out = {};
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
  else if (flat && typeof flat === 'object') Object.assign(out, flat);
  return out;
}

async function saveProgress(userId, key, completedAt) {
  if (!kvConfigured()) return false;
  if (completedAt) await kv(['HSET', 'progress:' + userId, key, completedAt]);
  else await kv(['HDEL', 'progress:' + userId, key]);
  return true;
}

/* ---------- client IP (first address Vercel's proxy forwarded) ---------- */
function clientIp(req) {
  const h = req.headers || {};
  const fwd = (String(h['x-vercel-forwarded-for'] || h['x-real-ip'] || '').split(',')[0].trim()) || String(h['x-forwarded-for'] || '').split(',')[0].trim();
  return /^[0-9a-fA-F:.]{3,45}$/.test(fwd) ? fwd : null;
}

/* ---------- admins + members ---------- */
// Discord user IDs allowed into the admin panel (comma-separated in ADMIN_DISCORD_IDS).
function adminIds() {
  return (env('ADMIN_DISCORD_IDS', true) || '1313595031466021026,484654761757507584,1195730656043487295').split(',').map((x) => x.trim()).filter(Boolean);
}
// an admin account (by Discord ID): always lets them sign in, skips the rules gate and timeouts
function isStaff(session) { return !!(session && session.user && adminIds().includes(session.user.id)); }
// admin tools: an admin account, and, when REQUIRE_ADMIN_MFA=1 (as on Akon v2 / Elevare), Discord two-factor turned on
function isAdmin(session) { return isStaff(session) && (process.env.REQUIRE_ADMIN_MFA !== '1' || session.mfa === true || process.env.NODE_ENV === 'development'); }

// Remember who has signed in, for the admin Members view.
async function recordMember(profile, roles) {
  if (!kvConfigured()) return;
  const row = Object.assign({}, profile, { roles: roles || [], lastSeen: new Date().toISOString() });
  await kv(['HSET', 'members', profile.id, JSON.stringify(row)]);
}
async function listMembers() {
  if (!kvConfigured()) return [];
  const flat = await kv(['HGETALL', 'members']);
  const out = [];
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) { try { out.push(JSON.parse(flat[i + 1])); } catch (e) {} }
  return out;
}

async function loadFlags(userId) {
  if (!kvConfigured()) return {};
  const flat = await kv(['HGETALL', 'flags:' + userId]);
  const out = {};
  if (Array.isArray(flat)) for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
  return out;
}

/* ---------- site content (announcements, homework, breakdowns, lessons) ---------- */
// Which Discord role unlocks each chapter. Chapters added in the admin panel carry their own role.
const CHAPTER_ROLES = { ch2: '1554996401979654165' /* Illuminated */, ch3: '1546326926099222538' /* Enlightened */ };

async function loadContent() {
  if (!kvConfigured()) return null;
  const raw = await kv(['GET', 'content']);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
async function saveContent(content) {
  await kv(['SET', 'content', JSON.stringify(content)]);
}

/* ---------- responses ---------- */
function redirect(res, location, cookies) {
  if (cookies && cookies.length) res.setHeader('Set-Cookie', cookies);
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

// the live deployment: open pages compare it on every answer and move onto a new one by themselves
const PAGE_V = String(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 40);
function json(res, status, body, cookies) {
  if (PAGE_V) res.setHeader('X-Page-V', PAGE_V);
  if (cookies && cookies.length) res.setHeader('Set-Cookie', cookies);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// Wraps a route so a missing Vercel setting or an unexpected error never shows Vercel's
// "500 FUNCTION_INVOCATION_FAILED" page. Page routes send the member back to the site with a
// message; data routes answer with JSON. The full error goes to Vercel → Logs.
// requests without an Origin header (Vercel Blob callbacks, cron, old browsers) are allowed; ones from a different site are not
function sameOrigin(req) {
  const o = req.headers && req.headers.origin;
  if (!o || o === 'null') return !o;
  let host = ''; try { host = new URL(o).host; } catch (e) { return false; }
  const own = String((req.headers['x-forwarded-host'] || req.headers.host || '')).split(',')[0].trim();
  return !!own && host === own;
}
// Only the real site may serve members. Preview deployments share the production secrets, so they're refused unless
// ALLOW_PREVIEW=1 or they're the PREVIEW_BRANCH (default "v2", the mock-up branch). With SITE_HOSTS set
// (e.g. "05project.com,www.05project.com") any other host is refused too.
// the action of a JSON POST, whether the platform gave the body parsed or as text
function bodyAction(req) { let b = req.body; if (Buffer.isBuffer(b)) b = b.toString('utf8'); if (typeof b === 'string'){ try { b = JSON.parse(b); } catch (e) { b = null; } } return b && typeof b === 'object' ? b.action : undefined; }
function hostOk(req) {
  if (process.env.VERCEL_ENV === 'preview' && process.env.ALLOW_PREVIEW !== '1' && process.env.VERCEL_GIT_COMMIT_REF !== (process.env.PREVIEW_BRANCH || 'v2')) return false;
  const hosts = String(process.env.SITE_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length) return true;
  return hosts.includes(String((req.headers || {}).host || '').split(':')[0].toLowerCase());
}
// Embedded browsers (DRM downloaders, scrapers) dressed up as Chrome: real Chrome and Brave name themselves in Sec-CH-UA.
function embeddedBrowser(req) {
  const h = req.headers || {}, ch = String(h['sec-ch-ua'] || ''), ua = String(h['user-agent'] || '');
  if (/HeadlessChrome|Electron\/|QtWebEngine|CefSharp/.test(ua)) return true;
  // Akon's stricter rule (refuse any Chromium that doesn't name itself Google Chrome or Brave) is on with STRICT_BROWSER=1.
  // Off by default: Chrome-based browsers like Arc, Dia or Comet name themselves "Chromium" and would be locked out mid sign-in.
  if (process.env.STRICT_BROWSER !== '1') return false;
  return !!ch && /Chrome\/\d/.test(ua) && !/"Google Chrome"|"Brave"/.test(ch);
}
// what a free member may use: sign-in, the session, the lesson list (not the news), playing and completing their lessons,
// notes under lessons, agreeing to the rules, asking for help and the page's own reports
function freeOk(req) {
  const u = String(req.url || '');
  if (/^\/api\/(session|login|callback|progress)\b/.test(u)) return true;
  if (/^\/api\/content\b/.test(u)) return !/[?&]news=/.test(u);
  if (/^\/api\/member\b/.test(u)) return req.method === 'GET' ? (/[?&]lnotes=1\b/.test(u) || /[?&]nbv=ml:/.test(u)) : ['agree', 'help', 'flag', 'lesson-note', 'nb'].includes(bodyAction(req));
  return false;
}
const PUBLIC_ROUTES = /^\/api\/(login|callback)\b/;   // signing in and out
function guard(handler, kind) {
  return async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      if (!hostOk(req)) return kind === 'page' ? (res.statusCode = 403, res.end('Not available here.')) : json(res, 403, { error: 'host' });
      // a form or script on another website can't make changes here using a member's sign-in
      if (req.method && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOrigin(req)) {
        const s0 = await loadSession(req);
        await staffAlert('bad-origin', s0 ? { id: s0.user.id, name: s0.user.displayName || s0.user.username, ip: clientIp(req) } : { ip: clientIp(req) }, 'From ' + String(req.headers.origin).slice(0, 120));
        return json(res, 403, { error: 'bad_origin' });
      }
      // JSON only: plain HTML forms from other sites can't send this
      if (req.method === 'POST' && kind !== 'page' && !/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { error: 'type' });
      if (embeddedBrowser(req)) {
        const s0 = await loadSession(req);
        await staffAlert('embedded-browser', s0 ? { id: s0.user.id, name: s0.user.displayName || s0.user.username, ip: clientIp(req) } : { ip: clientIp(req) }, String(req.headers['sec-ch-ua'] || req.headers['user-agent'] || '').slice(0, 160), 600, req);
        return kind === 'page' ? redirect(res, '/?error=browser') : json(res, 403, { error: 'browser' });
      }
      const s = await loadSession(req);
      if (s && !PUBLIC_ROUTES.test(req.url || '')) {
        const SEC = require('./_sec'), me = { id: s.user.id, name: s.user.displayName || s.user.username, ip: clientIp(req) };
        const end = async (code, error, why, extra) => json(res, code, Object.assign({ error }, extra || {}), [await destroySession(req, why)]);
        if (await isBlocked(s.user.id)) return end(403, 'blocked', 'blocked', { reason: SEC.reason('blocked') });
        if (s.fp && s.fp !== fingerprint(req)) { await staffAlert('session-mismatch', me, 'Session cookie used from a different browser.', 600, req); return end(401, 'expired', 'mismatch'); }
        // asking for help, checking the session and signing out still answer while held, on probation or timed out
        const ROUTE0 = String(req.url || ''), helpOnly = /^\/api\/(session|login|callback)\b/.test(ROUTE0) || (/^\/api\/member\b/.test(ROUTE0) && bodyAction(req) === 'help');
        if (!isStaff(s) && !helpOnly) {
          const pr = await SEC.probationRefuse(req, s.user.id);
          if (pr) {
            if (await rateLimit('probref:' + s.user.id, 1, 600)) await staffAlert('probation-refused', me, pr === 'vpn' ? 'refused: VPN / proxy / unknown network' : 'refused: outside ' + SEC.probationOf(s.user.id).country, 600, req);
            return json(res, 403, { error: 'probation', why: pr, reason: SEC.reason('probation'), help: true });
          }
          if (await SEC.isHeld(s.user.id)) return json(res, 403, { error: 'review', reason: SEC.reason('review'), help: true });
        }
        const idle = Math.max(5, Number(process.env.SESSION_IDLE_MINUTES || 30) || 30) * 60000;
        if (s.seen && Date.now() - s.seen > idle) return end(401, 'idle', 'idle');
        let active = null; try { active = await kv(['GET', 'active:' + s.user.id]); } catch (e) {}
        if (active && active !== s.sid) { await staffAlert('session-replaced', me, 'An old session was used after a newer sign-in.', 600, req); return end(401, 'elsewhere', 'replaced'); }
        // 600 requests per 10 minutes; one alert per 10 minutes saying what they were (never counts toward a timeout)
        if (!(await rateLimit('req:' + s.user.id, 600, 600))) { await staffAlert('rate-limit', me, 'Over 600 requests in 10 minutes; most recent: ' + (await SEC.topReqs(s.user.id)), 600, req); return json(res, 429, { error: 'slow' }); }
        if (Math.random() < 0.1) await SEC.noteReq(s.user.id, req);   // a sample is enough to trace a flood
        // not agreed to the rules yet: only the session check, the agreement itself and signing out answer
        const ROUTE = String(req.url || '');
        if (!isStaff(s) && !/^\/api\/(session|login|callback)\b/.test(ROUTE) && !(/^\/api\/member\b/.test(ROUTE) && bodyAction(req) === 'agree') && !(await agreement(s.user.id))) return json(res, 403, { error: 'agree' });
        // free members (Grounded): their modules, notes, help and the session; every paid feature answers "upgrade"
        if (!isStaff(s) && !require('./_modules').isPaid(s.roles, false) && !freeOk(req)) return json(res, 403, { error: 'upgrade' });
        if (!s.seen || Date.now() - s.seen > 60000) { s.seen = Date.now(); try { await kv(['SET', 'sess:' + s.sid, JSON.stringify(s), 'EX', String(SESSION_TTL)]); } catch (e) {} }
        // timed out: nothing works for a few minutes (signing in, signing out and the session check still answer, so the page can say so)
        if (kind !== 'page' && !helpOnly && !isStaff(s)) { const t = await timeoutOf(s.user.id); if (t) return json(res, 423, Object.assign({ error: 'timeout', why: require('./_sec').reason('timeout'), help: true }, t)); }
      } else if (!s && cookieSid(req) && !PUBLIC_ROUTES.test(req.url || '')) {
        res.setHeader('Set-Cookie', clearCookie(SESSION_COOKIE));   // a session that has ended (signed out, replaced or expired)
      }
      return await handler(req, res);
    } catch (e) {
      console.error('[the-project]', req.url, (e && e.stack) || e);
      const m = /Missing environment variable (\w+)/.exec((e && e.message) || '');
      if (res.headersSent) { try { res.end(); } catch (_) {} return; }
      if (kind === 'page') return redirect(res, m ? '/?error=setup&missing=' + m[1] : '/?error=server');
      return json(res, 500, m ? { error: 'setup', missing: m[1] } : { error: 'server' });
    }
  };
}
module.exports = {
  guard, RULES_V, RULES_TEXT, agreement, hostOk, embeddedBrowser, fingerprint, loadSession, destroySession, sessLog, loadSessLog, isBlocked, SESSION_TTL, timeoutOf, timeoutUser, TIMEOUT_SECS,
  DISCORD_API, SESSION_COOKIE, STATE_COOKIE, ROLE_REFRESH_MS, SESSION_DAYS,
  env, parseCookies, cookie, clearCookie, sign, verify, readSession, writeSession, kvPipeline, KEY_PREFIX, rateLimit, staffAlert, loadAlerts, staffHook,
  redirectUri, discord, profileFrom, kvConfigured, kv, loadProgress, saveProgress, redirect, json,
  adminIds, isAdmin, isStaff, recordMember, listMembers, CHAPTER_ROLES, loadContent, saveContent, clientIp, loadFlags,
};
