'use strict';
// Telegram -> site, two ways:
// 1. A public channel (e.g. WatcherGuru): its public page t.me/s/<name> is read
//    at most every 20 s for the whole site (when members' bells check in) and
//    new posts are copied in, with a link back to each original.
// 2. Your own group: a bot sits in the group; Telegram sends every new
// message here (webhook). Only posts by the group's admins are kept: text,
// links and photos (albums become one post). Members see them in the bell
// (api/notify.js) with a pop-up when one arrives.
//
// Setup (Admin > Telegram): put TELEGRAM_BOT_TOKEN in Vercel, add the bot to
// the group as an admin, press Connect, then post "/link CODE" in the group.
// Only that linked group is ever read.
const crypto = require('crypto');
// The Project v2: this file comes from Elevare's Watcher. The small adapter below
// maps Elevare's helpers onto The Project's own (session, database, guard), so the
// rest of the file is unchanged. Keys get The Project's "theproject:" prefix.
const P = require('./_lib');
const L = {
  SITE_NAME: 'The Project',
  K: (k) => P.KEY_PREFIX + k,
  kv: async (...cmd) => (await P.kvPipeline([cmd.map((x) => String(x))]))[0],
  env: (name, def) => process.env[name] || (def === undefined ? '' : def),
  configured: () => P.kvConfigured(),
  json: (res, status, body) => P.json(res, status, body),
  rateLimit: (key, limit, win) => P.rateLimit(key, limit, win),
  safeEq: (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); },
  readBody: async (req) => { let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } } return b && typeof b === 'object' ? b : {}; },
  guard: (req, res, methods) => { if ((methods || ['POST']).indexOf(req.method) < 0) { P.json(res, 405, { error: 'method' }); return false; } return true; },
  requireMember: async (req, res) => { const s = P.readSession(req); if (!s) { P.json(res, 401, { error: 'signed_out' }); return null; } return { uid: s.user.id, admin: P.isAdmin(s) }; },
};

const KEEP = 30 * 86400;            // posts and photos stay 30 days
const FEED_MAX = 400;               // the Watcher tab scrolls back through these
const PHOTO_MAX = 520000;           // bytes; keeps each photo one small Redis value

const token = () => L.env('TELEGRAM_BOT_TOKEN', '');
const web = () => L.env('TELEGRAM_WEB', 'https://t.me');
const base = () => L.env('TELEGRAM_API', 'https://api.telegram.org');
// Telegram sends this back on every webhook call, so nobody else can post here.
const hookSecret = () => crypto.createHmac('sha256', L.env('SESSION_SECRET', '') + ':tg')
  .update('webhook').digest('hex').slice(0, 40);

async function tg(method, params) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(base() + '/bot' + token() + '/' + method, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params || {})
    });
    const d = await r.json().catch(() => ({}));
    if (!d.ok) { const e = new Error('telegram ' + method + ': ' + (d.description || r.status)); e.tg = d; throw e; }
    return d.result;
  } finally { clearTimeout(t); }
}

function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

// Telegram's text links ("click here" pointing somewhere) become "click here (url)".
function plain(m) {
  let text = String(m.text || m.caption || '');
  const ents = (m.entities || m.caption_entities || [])
    .filter(e => e && e.type === 'text_link' && /^https?:\/\//i.test(String(e.url || '')))
    .sort((a, b) => b.offset - a.offset);
  for (const e of ents) {
    const end = e.offset + e.length;
    text = text.slice(0, end) + ' (' + e.url + ')' + text.slice(end);
  }
  return text.replace(/\r/g, '').trim().slice(0, 4500);
}

async function admins(chatId) {
  const k = L.K('tg:adm');
  const have = parse(await L.kv('GET', k));
  if (have && have.chat === String(chatId)) return have.ids;
  const list = await tg('getChatAdministrators', { chat_id: chatId });
  const ids = (list || []).map(a => String(a.user && a.user.id));
  await L.kv('SET', k, JSON.stringify({ chat: String(chatId), ids }), 'EX', 300);
  return ids;
}

async function savePhoto(m, pid) {
  const sizes = (m.photo || []).filter(p => !p.file_size || p.file_size <= PHOTO_MAX);
  if (!sizes.length) return;
  const best = sizes.sort((a, b) => (b.width * b.height) - (a.width * a.height))[0];
  const ik = L.K('tg:pi:' + pid);
  if (await L.kv('HGET', ik, String(m.message_id))) return;      // edit: photo kept
  const f = await tg('getFile', { file_id: best.file_id });
  if (!f || !f.file_path) return;
  const r = await fetch(base() + '/file/bot' + token() + '/' + f.file_path);
  if (!r.ok) return;
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > PHOTO_MAX) return;
  const type = /\.png$/i.test(f.file_path) ? 'image/png' :
    /\.webp$/i.test(f.file_path) ? 'image/webp' : 'image/jpeg';
  const id = pid + '-' + m.message_id;
  await L.kv('SET', L.K('tg:img:' + id), 'data:' + type + ';base64,' + buf.toString('base64'),
    'EX', KEEP);
  await L.kv('HSET', ik, String(m.message_id), id);
  await L.kv('EXPIRE', ik, KEEP);
}

// Put one post together (text and photos come in as separate messages for
// an album) and cache it for the bell.
async function rebuild(pid) {
  const head = parse(await L.kv('GET', L.K('tg:p:' + pid)));
  if (!head) return;
  const flat = a => { const o = {}; for (let i = 0; i + 1 < (a || []).length; i += 2) o[a[i]] = a[i + 1]; return o; };
  const texts = flat(await L.kv('HGETALL', L.K('tg:pt:' + pid)));
  const imgs = flat(await L.kv('HGETALL', L.K('tg:pi:' + pid)));
  const order = o => Object.keys(o).sort((a, b) => a - b).map(k => o[k]);
  const post = Object.assign({}, head, {
    text: order(texts).filter(Boolean).join('\n\n'), imgs: order(imgs)
  });
  await L.kv('SET', L.K('tg:pc:' + pid), JSON.stringify(post), 'EX', KEEP);
}

async function onUpdate(u) {
  const m = u.message || u.edited_message || u.channel_post || u.edited_channel_post;
  if (!m || !m.chat) return;
  const edit = !!(u.edited_message || u.edited_channel_post);
  const text = plain(m);

  // "/link CODE" from Admin > Telegram ties the site to this group
  const lk = /^\/link(?:@\w+)?\s+([A-Za-z0-9]{6,12})$/.exec(text);
  if (lk) {
    const code = await L.kv('GET', L.K('tg:code'));
    if (code && lk[1].toUpperCase() === code) {
      await L.kv('SET', L.K('tg:chat'), JSON.stringify({ id: String(m.chat.id),
        title: String(m.chat.title || 'Telegram').slice(0, 80), t: Date.now() }));
      await L.kv('DEL', L.K('tg:code'));
      await L.kv('DEL', L.K('tg:adm'));
      try {
        await tg('sendMessage', { chat_id: m.chat.id,
          text: 'Linked to ' + L.SITE_NAME + '. Posts from this group’s admins now show on the site.' });
      } catch (e) {}
    }
    return;
  }
  const chat = parse(await L.kv('GET', L.K('tg:chat')));
  if (!chat || String(m.chat.id) !== chat.id) return;

  // only the group's admins (or the channel itself)
  let ok = !!(u.channel_post || u.edited_channel_post);
  if (!ok && m.sender_chat && String(m.sender_chat.id) === chat.id) ok = true;  // anonymous admin
  if (!ok && m.from && !m.from.is_bot) ok = (await admins(chat.id)).indexOf(String(m.from.id)) >= 0;
  if (!ok) return;
  if (/^\//.test(text)) return;                                    // bot commands
  if (!text && !(m.photo && m.photo.length)) return;               // stickers, voice, etc.

  // albums arrive as one message per photo: they share one post
  let pid = String(m.message_id);
  if (m.media_group_id) {
    const gk = L.K('tg:mg:' + m.media_group_id);
    await L.kv('SET', gk, pid, 'NX', 'EX', 86400);
    pid = String(await L.kv('GET', gk) || pid);
  }
  const pk = L.K('tg:p:' + pid);
  if (edit && !(await L.kv('GET', pk))) return;                    // an old message
  const by = String(m.author_signature ||
    (m.from && !m.sender_chat ? [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') : '') ||
    '').slice(0, 60);
  const fresh = await L.kv('SET', pk, JSON.stringify({ id: pid, t: (m.date || 0) * 1000 || Date.now(),
    chat: chat.title, by }), 'NX', 'EX', KEEP);
  const tk = L.K('tg:pt:' + pid);
  await L.kv('HSET', tk, String(m.message_id), text);
  await L.kv('EXPIRE', tk, KEEP);
  if (m.photo && m.photo.length) await savePhoto(m, pid);
  await rebuild(pid);
  if (fresh === 'OK') {
    await L.kv('LPUSH', L.K('tg:feed'), pid);
    await L.kv('LTRIM', L.K('tg:feed'), 0, FEED_MAX - 1);
  }
}

// ---------- public channel ----------
function unhtml(s) {
  return String(s)
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
function textOf(html, name) {
  let t = String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, label) => {
      const url = unhtml(href), lab = unhtml(label.replace(/<[^>]+>/g, '')).trim();
      if (/^https?:\/\//i.test(lab) && /^https?:\/\//i.test(url)) return url;
      if (!/^https?:\/\//i.test(url) || !lab || lab === url || /^[@#$]/.test(lab)) return lab || url;
      return lab + ' (' + url + ')';
    })
    .replace(/<[^>]+>/g, '');
  t = unhtml(t).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // the channel's own sign-off line
  const tail = new RegExp('\\n*@' + name + '\\s*$', 'i');
  return t.replace(tail, '').trim().slice(0, 4500);
}
function parsePage(html, name) {
  const out = [];
  const title = unhtml(((/tgme_channel_info_header_title"[^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/
    .exec(html) || [])[1] || '').replace(/<[^>]+>/g, '')).trim();
  // the channel itself: picture, verified badge, subscribers
  const head = (/tgme_channel_info_header"[\s\S]*?tgme_channel_info_counters/.exec(html) || [''])[0];
  const photo = (/tgme_page_photo_image[^>]*>\s*<img src="([^"]+)"/.exec(head) || [])[1] || '';
  const subs = unhtml((/<span class="counter_value">([^<]+)<\/span>\s*<span class="counter_type">subscribers/
    .exec(html) || [])[1] || '');
  const meta = { title, photo, verified: /verified-icon/.test(head), subs };
  const parts = String(html).split('tgme_widget_message_wrap').slice(1);
  for (const c of parts) {
    const id = (new RegExp('data-post="' + name + '/(\\d+)"', 'i').exec(c) || [])[1];
    if (!id) continue;
    const tm = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(c);
    const text = tm ? textOf(tm[1], name) : '';
    const imgs = [];
    const re = /(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb)[^"]*"[^>]*?background-image:url\('([^']+)'\)/g;
    let m;
    while ((m = re.exec(c)) && imgs.length < 6) imgs.push(m[1]);
    const when = Date.parse((/<time datetime="([^"]+)"/.exec(c) || [])[1] || '');
    if (!text && !imgs.length) continue;
    const views = unhtml((/<span class="tgme_widget_message_views">([^<]*)<\/span>/.exec(c) || [])[1] || '');
    const edited = /tgme_widget_message_meta">\s*edited/.test(c);
    out.push({ id, text, imgs, t: isFinite(when) ? when : Date.now(), views, edited });
  }
  return { title, meta, posts: out };
}
async function grab(url, max) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; ' + L.SITE_NAME + ' members feed)',
      'Accept-Language': 'en' } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > max ? null : { buf, type: String(r.headers.get('content-type') || '') };
  } catch (e) { return null; } finally { clearTimeout(t); }
}
function imgOk(u) {
  if (u.indexOf(web()) === 0) return true;
  try {
    const h = new URL(u).hostname;
    return new URL(u).protocol === 'https:' && /(^|\.)(telesco\.pe|telegram\.org|telegram-cdn\.org)$/.test(h);
  } catch (e) { return false; }
}
async function readChannel(name) {
  const g = await grab(web() + '/s/' + encodeURIComponent(name), 3000000);
  return g ? parsePage(g.buf.toString('utf8'), name) : null;
}
// Copy new channel posts in (and keep edited text in step).
async function pullChannel(src, page) {
  page = page || await readChannel(src.name);
  if (!page) return 0;
  let posts = page.posts.sort((a, b) => a.id - b.id);
  if (!(await L.kv('LRANGE', L.K('tg:feed'), 0, 0) || []).length) posts = posts.slice(-8);
  await saveMeta(src, page.meta);
  // views and "edited" move all the time: one read, writes only for what changed
  const pvk = L.K('tg:pv');
  const pv = {};
  const flat = (await L.kv('HGETALL', pvk)) || [];
  for (let i = 0; i + 1 < flat.length; i += 2) pv[flat[i]] = flat[i + 1];
  for (const p of page.posts) {
    const v = JSON.stringify({ v: p.views || '', e: p.edited ? 1 : 0 });
    if (pv[p.id] !== v) await L.kv('HSET', pvk, p.id, v);
  }
  let added = 0;
  for (const p of posts) {
    const pid = p.id, tk = L.K('tg:pt:' + pid);
    const fresh = await L.kv('SET', L.K('tg:p:' + pid), JSON.stringify({ id: pid, t: p.t,
      chat: src.title || src.name, by: '', url: 'https://t.me/' + src.name + '/' + pid }),
    'NX', 'EX', KEEP);
    if (fresh !== 'OK') {
      if ((await L.kv('HGET', tk, pid)) !== p.text) {
        await L.kv('HSET', tk, pid, p.text); await rebuild(pid);
      }
      continue;
    }
    await L.kv('HSET', tk, pid, p.text); await L.kv('EXPIRE', tk, KEEP);
    const ik = L.K('tg:pi:' + pid);
    for (let i = 0; i < p.imgs.length; i++) {
      let u = p.imgs[i];
      if (/^\/\//.test(u)) u = 'https:' + u;
      if (!imgOk(u)) continue;
      const g = await grab(u, PHOTO_MAX);
      if (!g || !g.buf.length) continue;
      const type = /png/.test(g.type) ? 'image/png' : /webp/.test(g.type) ? 'image/webp' : 'image/jpeg';
      const id = pid + '-' + i;
      await L.kv('SET', L.K('tg:img:' + id), 'data:' + type + ';base64,' + g.buf.toString('base64'),
        'EX', KEEP);
      await L.kv('HSET', ik, String(i), id);
    }
    await L.kv('EXPIRE', ik, KEEP);
    await rebuild(pid);
    await L.kv('LPUSH', L.K('tg:feed'), pid);
    added++;
  }
  if (added) await L.kv('LTRIM', L.K('tg:feed'), 0, FEED_MAX - 1);
  return added;
}
// Channel picture (copied in, refreshed when it changes), badge, subscribers.
async function saveMeta(src, m) {
  if (!m) return;
  const old = parse(await L.kv('GET', L.K('tg:meta'))) || {};
  const next = { title: m.title || src.title || src.name, handle: src.name, verified: !!m.verified,
    subs: m.subs || old.subs || '', photo: old.photo || '', has: !!old.has };
  let u = m.photo || '';
  if (/^\/\//.test(u)) u = 'https:' + u;
  if (u && u !== old.photo && imgOk(u)) {
    const g = await grab(u, PHOTO_MAX);
    if (g && g.buf.length) {
      const type = /png/.test(g.type) ? 'image/png' : /webp/.test(g.type) ? 'image/webp' : 'image/jpeg';
      await L.kv('SET', L.K('tg:avatar'), 'data:' + type + ';base64,' + g.buf.toString('base64'));
      next.photo = u; next.has = true; next.pv = Date.now();
    }
  } else next.pv = old.pv || 0;
  if (JSON.stringify(next) !== JSON.stringify(old)) await L.kv('SET', L.K('tg:meta'), JSON.stringify(next));
}
// Called by the bell: at most one read of the channel every 20 s, site-wide.
async function maybePull() {
  try {
    const src = parse(await L.kv('GET', L.K('tg:src')));
    if (!src) return;
    if ((await L.kv('SET', L.K('tg:pull'), '1', 'NX', 'EX', 20)) !== 'OK') return;
    await pullChannel(src);
  } catch (e) { console.error('telegram pull', e); }
}

async function status(req) {
  const out = { token: !!token(), chat: parse(await L.kv('GET', L.K('tg:chat'))),
    src: parse(await L.kv('GET', L.K('tg:src'))) };
  if (!out.token) return out;
  try {
    const me = await tg('getMe');
    out.bot = me && me.username ? me.username : '';
    const w = await tg('getWebhookInfo');
    out.hooked = !!(w && w.url && w.url === hookUrl(req));
    out.lastError = w && w.last_error_message ? String(w.last_error_message).slice(0, 160) : '';
  } catch (e) { out.err = 'token'; }
  return out;
}
function hookUrl(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https';
  return proto + '://' + host + '/api/telegram';
}

module.exports = async function (req, res) {
  // ---- Telegram's webhook ----
  if (req.headers['x-telegram-bot-api-secret-token'] !== undefined) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST' || !L.configured() || !token() ||
        !L.safeEq(String(req.headers['x-telegram-bot-api-secret-token']), hookSecret())) {
      return L.json(res, 403, { error: 'forbidden' });
    }
    try { await onUpdate(await L.readBody(req, 262144)); } catch (e) { console.error('telegram', e); }
    return L.json(res, 200, { ok: true });       // never make Telegram retry
  }

  // ---- the site ----
  if (!L.guard(req, res, ['POST'])) return;
  try {
    const s = await L.requireMember(req, res);
    if (!s) return;
    const b = await L.readBody(req);
    if (b.action === 'img') {
      if (!(await L.rateLimit('tgimg:' + s.uid, 600, 600))) return L.json(res, 429, { error: 'slow' });
      if (!/^\d{1,12}-\d{1,12}$/.test(String(b.id || ''))) return L.json(res, 400, { error: 'id' });
      const image = await L.kv('GET', L.K('tg:img:' + b.id));
      if (!image) return L.json(res, 404, { error: 'gone' });
      return L.json(res, 200, { image });
    }
    // the Watcher tab: the whole feed, newest first, 30 at a time
    if (b.action === 'feed') {
      if (!(await L.rateLimit('tgfeed:' + s.uid, 120, 300))) return L.json(res, 429, { error: 'slow' });
      await maybePull();
      const from = Math.max(0, Math.min(FEED_MAX, parseInt(b.from, 10) || 0));
      const ids = (await L.kv('LRANGE', L.K('tg:feed'), from, from + 29)) || [];
      const gone = (await L.kv('SMEMBERS', L.K('tg:del'))) || [];
      const keep = ids.filter(id => gone.indexOf(id) < 0);
      const vals = keep.length ? ((await L.kv('MGET', ...keep.map(id => L.K('tg:pc:' + id)))) || []) : [];
      const pv = {};
      const flat = (await L.kv('HGETALL', L.K('tg:pv'))) || [];
      for (let i = 0; i + 1 < flat.length; i += 2) pv[flat[i]] = parse(flat[i + 1]) || {};
      const posts = vals.map(parse).filter(Boolean).map(p => ({ id: p.id, t: p.t,
        title: p.chat || 'Telegram', by: p.by || '', body: p.text || '', imgs: p.imgs || [],
        url: p.url || '', views: (pv[p.id] || {}).v || '', edited: !!(pv[p.id] || {}).e }))
        .sort((a, b) => (b.t - a.t) || (b.id - a.id));          // newest first, always
      const src = parse(await L.kv('GET', L.K('tg:src')));
      const chat = parse(await L.kv('GET', L.K('tg:chat')));
      const m = parse(await L.kv('GET', L.K('tg:meta'))) || {};
      return L.json(res, 200, { posts, next: ids.length === 30 ? from + 30 : null,
        source: src ? { name: m.title || src.title || src.name, handle: src.name,
          url: 'https://t.me/' + src.name, verified: !!m.verified, subs: m.subs || '',
          avatar: m.has ? String(m.pv || 1) : '' } :
          chat ? { name: chat.title, url: '', handle: '', avatar: '' } : null });
    }
    if (b.action === 'avatar') {
      const image = await L.kv('GET', L.K('tg:avatar'));
      if (!image) return L.json(res, 404, { error: 'gone' });
      return L.json(res, 200, { image });
    }
    if (!s.admin) return L.json(res, 403, { error: 'admin' });
    if (b.action === 'status') return L.json(res, 200, await status(req));
    if (b.action === 'connect') {
      if (!token()) return L.json(res, 400, { error: 'no_token' });
      try {
        await tg('setWebhook', { url: hookUrl(req), secret_token: hookSecret(),
          allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post'],
          drop_pending_updates: true });
      } catch (e) {
        return L.json(res, 400, { error: 'telegram', detail: String(e.message).slice(0, 160) });
      }
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const r = crypto.randomBytes(8);
      let code = '';
      for (let i = 0; i < 8; i++) code += A[r[i] % A.length];
      await L.kv('SET', L.K('tg:code'), code, 'EX', 1800);
      return L.json(res, 200, Object.assign({ code }, await status(req)));
    }
    if (b.action === 'source') {
      const name = String(b.name || '').trim().replace(/^@/, '')
        .replace(/^(https?:\/\/)?t\.me\/(s\/)?/i, '').replace(/[/?#].*$/, '');
      if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(name)) return L.json(res, 400, { error: 'name' });
      const page = await readChannel(name);
      if (!page || !page.posts.length) return L.json(res, 400, { error: 'channel' });
      const src = { name, title: page.title || name, t: Date.now() };
      const old = parse(await L.kv('GET', L.K('tg:src')));
      if (!old || old.name.toLowerCase() !== name.toLowerCase()) await L.kv('DEL', L.K('tg:feed'));
      await L.kv('SET', L.K('tg:src'), JSON.stringify(src));
      await L.kv('SET', L.K('tg:pull'), '1', 'EX', 20);
      const added = await pullChannel(src, page);
      return L.json(res, 200, Object.assign({ added }, await status(req)));
    }
    if (b.action === 'unlink') {
      await L.kv('DEL', L.K('tg:src'));
      await L.kv('DEL', L.K('tg:chat'));
      try { await tg('deleteWebhook', {}); } catch (e) {}
      return L.json(res, 200, { ok: true });
    }
    if (b.action === 'del') {
      if (!/^\d{1,12}$/.test(String(b.id || ''))) return L.json(res, 400, { error: 'id' });
      await L.kv('SADD', L.K('tg:del'), String(b.id));
      return L.json(res, 200, { ok: true });
    }
    return L.json(res, 400, { error: 'action' });
  } catch (e) {
    console.error(e);
    return L.json(res, 500, { error: 'server' });
  }
};
module.exports.hookSecret = hookSecret;
module.exports.maybePull = maybePull;
module.exports.parsePage = parsePage;

// site requests go through The Project's guard (same-origin, timeouts); Telegram's webhook doesn't
const _raw = module.exports, _guarded = P.guard(_raw, 'json');
module.exports = (req, res) => (req.headers['x-telegram-bot-api-secret-token'] !== undefined ? _raw(req, res) : _guarded(req, res));
Object.assign(module.exports, { hookSecret, maybePull, parsePage });
