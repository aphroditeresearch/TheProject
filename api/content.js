// GET /api/content → announcements, homework, breakdowns and lessons for the signed-in member.
// Only what the member has reached is sent (see _gate.js for the rules):
//   - chapters above their level aren't sent at all, just the name of the next one and how it opens
//   - locked lessons, lesson parts and breakdowns come back as an id and a padlock: no title, video,
//     notes or homework, so nothing behind a lock ever reaches the member's browser
// Uploaded files in a private Blob store are handed out as signed links that expire; videos only through api/progress.js (play).
const { readSession, isAdmin, json } = require('./_lib');
const { gateFor, memberState, contentWithDefaults, bdChains, bdKind, bdKey, BD_TASK, unitsOf } = require('./_gate');
const { signAll, PRIVATE_HOST } = require('./_blob');
const { newsThisWeek, newsHistory, fedNews } = require('./_news');
const { loadTestimonials, loadCerts } = require('./_gate');
const { kv, listMembers } = require('./_lib');

module.exports = async (req, res) => {
  // GET /api/content?testimonials=front → public: every approved review (unless an admin hid it from the front page) and the
  // certified payouts members chose to share. Only name, picture and what they wrote / the amount. Cached 5 minutes.
  if (/[?&]testimonials=front\b/.test(req.url || '')) {
    let out = null;
    try { const c = await kv(['GET', 'front-cache-v2']); if (c) out = JSON.parse(c); } catch (e) {}
    if (!out) {
      out = { testimonials: [], payouts: [] };
      const pic = (a) => (/^https:\/\/cdn\.discordapp\.com\//.test(a || '') ? a : null);
      try {
        out.testimonials = Object.values(await loadTestimonials()).filter((t) => t.status === 'approved' && t.front !== false)
          .sort((a, b) => String(b.reviewedAt || '').localeCompare(String(a.reviewedAt || ''))).slice(0, 60)
          .map((t) => ({ name: String(t.name || 'Member').slice(0, 40), avatar: pic(t.avatar), rating: Math.max(1, Math.min(5, +t.rating || 5)), text: String(t.text || '').slice(0, 2000), result: String(t.result || '').slice(0, 80) }));
      } catch (e) {}
      try {
        const pays = [];
        await Promise.all((await listMembers()).map(async (m) => {
          Object.values(await loadCerts(m.id)).forEach((c) => {
            if (c.kind !== 'payout' || !c.review || c.review.status !== 'approved' || c.share === false || c.front === false) return;
            const amount = Number(c.review.amount || c.amount || 0); if (!(amount > 0)) return;
            pays.push({ name: String(m.displayName || m.username || 'Member').slice(0, 40), avatar: pic(m.avatar), amount, firm: String(c.note || '').slice(0, 40), paidAt: String(c.paidAt || c.uploadedAt || '').slice(0, 10) });
          });
        }));
        out.payouts = pays.sort((a, b) => String(b.paidAt).localeCompare(String(a.paidAt))).slice(0, 60);
      } catch (e) {}
      try { await kv(['SET', 'front-cache-v2', JSON.stringify(out), 'EX', 300]); } catch (e) {}
    }
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return json(res, 200, out);
  }
  const s = readSession(req);
  if (!s) return json(res, 401, { error: 'signed_out' });
  // a module lesson's thumbnail (members whose role opens the module): fetched here, so the YouTube id never reaches the browser
  const thq = (/[?&]thumb=(ml%3A[\w-]{1,64}|ml:[\w-]{1,64})/.exec(req.url || '') || [])[1];
  if (thq) {
    const MODx = require('./_modules');
    const f = MODx.findLesson(await contentWithDefaults(), decodeURIComponent(thq));
    if (!f || !MODx.lessonTierOk(f, MODx.levelOf(s.roles, isAdmin(s)))) return json(res, 404, { error: 'not_found' });
    const m = String(f.lesson.video || '').match(/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/|live\/)([\w-]{11})/);
    if (!m) return json(res, 404, { error: 'no_thumb' });
    try {
      const r = await fetch('https://i.ytimg.com/vi/' + m[1] + '/mqdefault.jpg');
      if (!r.ok) return json(res, 404, { error: 'no_thumb' });
      res.statusCode = 200; res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { return json(res, 502, { error: 'fetch_failed' }); }
  }
  // captions file for a lecture video (members only): fetched here so the browser can show it, .srt turned into WebVTT
  const ccq = (/[?&]cc=([^&]+)/.exec(req.url || '') || [])[1];
  if (ccq) {
    let raw = ''; try { raw = decodeURIComponent(ccq).split('?')[0]; } catch (e) {}
    if (!/^https:\/\/[a-z0-9]+\.(private\.|public\.)?blob\.vercel-storage\.com\/(lessons|breakdowns)\/[\w.\-]{1,140}$/i.test(raw)) return json(res, 400, { error: 'bad_link' });
    try {
      const it = { u: raw }; await signAll(req, [it], 'u');
      const r = await fetch(it.u); if (!r.ok) return json(res, 404, { error: 'not_found' });
      let t = (await r.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      if (!/^WEBVTT/.test(t)) t = 'WEBVTT\n\n' + t.replace(/^\d+\n(?=\d{1,2}:\d{2})/gm, '').replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8'); res.setHeader('Cache-Control', 'private, max-age=3600');
      res.statusCode = 200; return res.end(t.slice(0, 2000000));
    } catch (e) { return json(res, 502, { error: 'fetch_failed' }); }
  }

  // GET /api/content?news=ff → the News tab: this week and next week from Forex Factory's public feed (same as Elevare).
  // One copy for the whole site, refreshed at most every 30 minutes; if the feed is down the last good copy is served.
  if (/[?&]news=ff\b/.test(req.url || '')) {
    if (!s) return json(res, 401, { error: 'signed_out' });
    const KEYN = 'news:ff';
    let have = null; try { have = JSON.parse((await kv(['GET', KEYN])) || 'null'); } catch (e) { have = null; }
    if (!have || Date.now() - (have.t || 0) > 30 * 60 * 1000) {
      const mine = await kv(['SET', 'news:ff:lock', '1', 'NX', 'EX', '20']).catch(() => null);
      if (mine === 'OK' || !have) {
        const grab = async (name) => {
          const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 6000);
          try {
            const r = await fetch((process.env.NEWS_API || 'https://nfs.faireconomy.media') + '/' + name, { signal: ctl.signal, headers: { 'User-Agent': 'The Project calendar (members site)', Accept: 'application/json' } });
            if (!r.ok) return null; const list = await r.json(); if (!Array.isArray(list)) return null;
            const IMP = ['High', 'Medium', 'Low', 'Holiday'], cs = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
            return list.slice(0, 600).map((x) => { const at = Date.parse(String((x || {}).date || '')); if (!isFinite(at)) return null; const c = cs(x.country, 4).toUpperCase();
              return { at, title: cs(x.title, 120), cur: /^[A-Z]{3,4}$/.test(c) ? c : '', impact: IMP.indexOf(x.impact) >= 0 ? x.impact : 'Low', forecast: cs(x.forecast, 24), previous: cs(x.previous, 24) }; })
              .filter(Boolean).sort((a, b) => a.at - b.at);
          } catch (e) { return null; } finally { clearTimeout(tm); }
        };
        const week = await grab('ff_calendar_thisweek.json');
        if (week) { const next = await grab('ff_calendar_nextweek.json'); have = { t: Date.now(), items: week, next: next || [] }; await kv(['SET', KEYN, JSON.stringify(have)]).catch(() => {}); }
      }
    }
    if (!have) return json(res, 503, { error: 'feed' });
    return json(res, 200, { t: have.t, items: have.items, next: have.next || [], source: 'Forex Factory' });
  }

  // GET /api/content?news=week|history → the economic calendar (see _news.js)
  const nq = (/[?&]news=(week|history)\b/.exec(req.url || '') || [])[1];
  if (nq) {
    try {
      if (nq === 'history') return json(res, 200, { history: await newsHistory() });
      const [wk, fed] = await Promise.all([newsThisWeek(), fedNews().catch(() => [])]);
      return json(res, 200, Object.assign({ source: 'ForexFactory', link: 'https://www.forexfactory.com/calendar', fed }, wk));
    } catch (e) { return json(res, 200, { events: [], stale: true, updated: null }); }
  }

  let admin = isAdmin(s);
  // admins can preview the site as a brand-new member of one step (?as=1|2|3): same locks and blur, nothing done
  const asStep = admin ? +((/[?&]as=([1-9])/.exec(req.url || '') || [])[1] || 0) : 0;
  let gate;
  try {
    if (asStep) {
      const content = await contentWithDefaults();
      const ch = (content.curriculum || [])[asStep - 1];
      if (ch && ch.role) { admin = false; gate = await memberState(s.user.id, [ch.role], false, content, true); }   // a new member: nothing done
    }
    if (!gate) gate = await gateFor(s, admin);
  } catch (e) { return json(res, 502, { error: 'storage' }); }
  const { content, subs, access, promo } = gate;
  const now = Date.now();
  const A = access.lessons;
  const toSign = [];
  const withSub = (key) => { const sb = subs[key] ? JSON.parse(JSON.stringify(subs[key])) : null; if (sb && sb.files) sb.files.forEach((f) => toSign.push(f)); return sb; };

  const out = { announcements: [], breakdowns: [] };
  // homework: only assignments whose lectures this member has reached, with their own hand-in
  const lessonTitles = {};
  (content.curriculum || []).forEach((ch) => (ch.lessons || []).forEach((l) => { lessonTitles[l.id] = l.title; (l.parts || []).forEach((p) => { lessonTitles[p.id] = l.title + ' · ' + p.title; }); }));
  out.homework = (content.homework || []).filter((h) => access.homework['hw:' + h.id] && access.homework['hw:' + h.id].open).map((h) => Object.assign({}, h, {
    lessonTitles: (h.lessons || []).filter((id) => A[id] && A[id].open).map((id) => lessonTitles[id]).filter(Boolean),
    passed: access.homework['hw:' + h.id].passed, sub: withSub('hw:' + h.id) }));
  out.level = access.level;
  out.preview = asStep && !admin ? asStep : 0;
  out.settings = { unlockMode: content.settings.unlockMode, planQs: content.settings.planQs || [], recapPh: content.settings.recapPh || '' };
  out.promotion = { canRequest: access.canPromote, status: promo ? promo.status : null, note: promo ? promo.note || '' : '' };

  out.curriculum = [];
  (content.curriculum || []).forEach((ch, ci) => {
    if (ci + 1 > access.level) return;                                   // not reached yet: not sent
    const lessons = (ch.lessons || []).map((l) => {
      const hasParts = unitsOf(l)[0] !== l;
      const a = A[l.id] || { open: false, reason: 'order' };
      const unit = (u) => {
        const ua = A[u.id] || { open: false, reason: 'order' };
        if (!ua.open) return { id: u.id, open: false, reason: ua.reason };
        return { id: u.id, title: u.title, video: u.video || '', captions: u.captions || '', summary: u.summary || '', homework: u.homework || '',
          notice: u.notice && (u.notice.title || u.notice.body) ? u.notice : null, open: true, passed: ua.passed, sub: withSub(u.id) };
      };
      if (!hasParts) return unit(l);
      const parts = l.parts.map(unit);
      if (!a.open) return { id: l.id, open: false, reason: a.reason };                 // locked: not even how many parts it has
      return { id: l.id, title: l.title, open: true, passed: a.passed, parts };
    });
    out.curriculum.push({ id: ch.id, name: ch.name, role: ch.role || null, step: ci + 1, promotion: !!ch.promotion, lessons });
  });
  // the next chapter's name, and how it opens
  const next = (content.curriculum || [])[access.level];
  if (next && !admin) out.next = { name: next.name, how: next.promotion ? 'promotion' : 'finish', after: (content.curriculum[access.level - 1] || {}).name || '' };

  // breakdowns, in the order members work through them. Locked ones keep only their slot (type, week, day);
  // Advanced ones aren't sent at all until the member reaches the top level.
  const chains = bdChains(content.breakdowns);
  chains.main.concat(chains.advanced).forEach((b) => {
    const key = bdKey(b), a = access.breakdowns[key] || { open: false, reason: 'level' };
    if (a.reason === 'hidden') return;
    const slot = { id: b.id, kind: bdKind(b), week: b.week || '', day: b.day || '', section: b.section || '', createdAt: b.createdAt || '' };
    if (!a.open) { out.breakdowns.push(Object.assign(slot, { open: false, reason: a.reason })); return; }
    out.breakdowns.push(Object.assign(slot, { title: b.title, date: b.date || '', summary: b.summary || '', video: b.video || '', captions: b.captions || '', link: b.link || '',
      homework: b.homework || BD_TASK[slot.kind], open: true, passed: a.passed, sub: withSub(key) }));
  });
  out.announcements = (content.announcements || []).filter((a) => !a.expires || Date.parse(a.expires) > now);

  // Private videos never leave the server as links here: each one is replaced by "vault:<lesson key>", and the
  // player asks for its own short-lived link when Play is pressed (api/progress.js { action:'play' }), after the
  // same checks Akon v2 / Elevare run before a video key. The member's own uploads are still signed here.
  // YouTube lessons too: the lesson list carries no video ids (the id comes with the play, after the same checks)
  const YT = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/|youtube-nocookie\.com\/embed\/)[\w-]{11}/i;
  const vault = (o, key) => { if (!o || typeof o.video !== 'string') return; if (PRIVATE_HOST.test(o.video)) o.video = 'vault:' + key; else if (YT.test(o.video)) o.video = 'vault-yt:' + key; };
  out.curriculum.forEach((ch) => ch.lessons.forEach((l) => { vault(l, l.id); (l.parts || []).forEach((p) => vault(p, p.id)); }));
  out.breakdowns.forEach((b) => vault(b, 'bd:' + b.id));
  // ---- the modules (Module 00 – 14 and the paid series): what this member's role opens; lessons only in open modules ----
  const MOD = require('./_modules');
  // admins: ?as=g|a|i|e shows the modules the way a member with that role sees them (Grounded = the free version)
  const asRole = isAdmin(s) ? ({ g: 'grounded', a: 'awakened', i: 'illuminated', e: 'enlightened' })[(/[?&]as=([gaie])\b/.exec(req.url || '') || [])[1]] : null;
  if (asRole) admin = false;
  const level = MOD.levelOf(asRole ? [MOD.ROLE[asRole]] : s.roles, admin);
  const covers = [];
  out.access = { level, paid: level >= MOD.LEVELS.awakened, tierNames: MOD.TIER_NAME };
  out.modules = MOD.modulesOf(content).map((m) => {
    const open = MOD.tierOpen(m.tier, level);
    const mins = m.lessons.reduce((t, l) => t + (Number(l.mins) || 0), 0);
    // a paid module with lessons marked free: free members get a preview (the free lessons, the rest by title only)
    const preview = !open && m.lessons.some((l) => l.free) && MOD.tierOpen('free', level);
    // a locked module sends only its number, name and tier (no description, no lessons)
    const o = { id: m.id, num: m.num, title: m.title, sub: m.sub, desc: open || preview ? m.desc : '', tier: m.tier, group: m.group || 'core', open, preview, label: open || preview ? m.label || '' : '',
      count: m.lessons.length, mins, free: m.lessons.filter((l) => l.free).length, cover: m.cover ? { url: m.cover } : null,
      lessons: open || preview ? m.lessons.map((l) => {
        if (!open && !l.free) return { id: l.id, key: 'ml:' + l.id, title: l.title, mins: Number(l.mins) || 0, day: l.day || '', locked: true, video: '' };
        const v = String(l.video || '');
        return { id: l.id, key: 'ml:' + l.id, title: l.title, summary: l.summary || '', captions: l.captions || '', mins: Number(l.mins) || 0, at: l.at || '',
          homework: l.homework || '', from: l.from || '', day: l.day || '', free: !!l.free, sub: withSub('ml:' + l.id) || (l.from ? withSub(l.from) : null),
          video: PRIVATE_HOST.test(v) ? 'vault:ml:' + l.id : YT.test(v) ? 'vault-yt:ml:' + l.id : '' };
      }) : [] };
    if (o.cover) covers.push(o.cover);
    return o;
  });
  await signAll(req, covers, 'url');
  out.modules.forEach((m) => { m.cover = m.cover ? m.cover.url : ''; });
  await signAll(req, toSign, 'url');

  json(res, 200, { content: out });
};

module.exports = require('./_lib').guard(module.exports, 'json');
