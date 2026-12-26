// Admin only.
// GET /api/admin/content → everything (built-in lessons until you first save), including locked lessons and expired announcements
// PUT /api/admin/content { content } → replace it (the admin panel sends the whole thing on each save)
const { readSession, isAdmin, kvConfigured, saveContent, json, staffAlert, clientIp } = require('../_lib');
const { contentWithDefaults } = require('../_gate');

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const id = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null);
const url = (v) => { const s = str(v, 2000); return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : ''; };
const date = (v) => { const s = str(v, 40); return s && !isNaN(Date.parse(s)) ? s : ''; };
// any date → the Monday of its week (YYYY-MM-DD)
const monday = (d) => { const t = new Date(d + 'T12:00:00Z'); const back = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - back); return t.toISOString().slice(0, 10); };
const role = (v) => (typeof v === 'string' && /^\d{5,25}$/.test(v.trim()) ? v.trim() : null);

// one module lesson, as saved
function modLesson(l) {
  const out = { id: id(l && l.id), title: str(l && l.title, 160), summary: str(l && l.summary, 4000),
    video: url(l && l.video), captions: url(l && l.captions), mins: Math.max(0, Math.min(1440, Math.round(Number(l && l.mins) || 0))), at: date(l && l.at),
    // the homework set for this lesson, and the old lecture it came from (members' completions and hand-ins carry over)
    homework: str(l && l.homework, 4000), from: /^(bd:)?[\w-]{1,64}$/.test(String((l && l.from) || '')) ? String(l.from) : '',
    // the date it's for (breakdowns and the other series), and the old YouTube id it replaces (only to match uploads)
    day: /^\d{4}-\d{2}-\d{2}$/.test(String((l && l.day) || '')) ? String(l.day) : '', yt: /^[\w-]{11}$/.test(String((l && l.yt) || '')) ? String(l.yt) : '' };
  if (l && l.free === true) out.free = true;   // free for every member (Grounded too), even in a paid module
  ['homework', 'from', 'day', 'yt'].forEach((k) => { if (!out[k]) delete out[k]; });
  return out;
}
function clean(c) {
  c = c && typeof c === 'object' ? c : {};
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  return {
    curriculum: arr(c.curriculum, 30).map((ch) => ({
      id: id(ch && ch.id), name: str(ch && ch.name, 80), role: role(ch && ch.role), promotion: !!(ch && ch.promotion),
      lessons: arr(ch && ch.lessons, 80).map((l) => {
        const out = { id: id(l && l.id), title: str(l && l.title, 140), video: url(l && l.video), captions: url(l && l.captions), summary: str(l && l.summary, 2000), homework: str(l && l.homework, 4000) };
        // optional announcement banner above the video
        const n = l && l.notice;
        if (n && (str(n.title, 140) || str(n.body, 2000))) out.notice = { title: str(n.title, 140), body: str(n.body, 2000), link: url(n.link) };
        // a lesson can branch into parts (Liquidity part 1, part 2…); each part unlocks on its own
        if (l && Array.isArray(l.parts)) out.parts = arr(l.parts, 12).map((p) => ({
          id: /^ch\w{1,24}-\w{1,40}$/.test(String(p && p.id)) ? p.id : null,
          title: str(p && p.title, 140), video: url(p && p.video), captions: url(p && p.captions), summary: str(p && p.summary, 2000), homework: str(p && p.homework, 4000),
        })).filter((p) => p.id && p.title);
        return out;
      }).filter((l) => l.id && l.title),
    })).filter((ch) => ch.id && ch.name),
    homework: arr(c.homework, 300).map((h) => ({
      id: id(h && h.id), title: str(h && h.title, 160), chapter: str(h && h.chapter, 80),
      due: str(h && h.due, 40), details: str(h && h.details, 4000), createdAt: date(h && h.createdAt),
      // the lectures this assignment goes with: members see it once one of them is open for them
      lessons: (Array.isArray(h && h.lessons) ? h.lessons : []).filter((x) => typeof x === 'string' && /^ch\w{0,24}-\w{1,40}$/.test(x)).slice(0, 80),
    })).filter((h) => h.id && h.title),
    breakdowns: arr(c.breakdowns, 500).map((b) => ({
      id: id(b && b.id), title: str(b && b.title, 160), date: str(b && b.date, 40), summary: str(b && b.summary, 4000),
      video: url(b && b.video), captions: url(b && b.captions), link: url(b && b.link), createdAt: date(b && b.createdAt),
      kind: ['daily', 'weekly', 'outlook', 'advanced'].includes(b && b.kind) ? b.kind : 'daily',
      week: /^\d{4}-\d{2}-\d{2}$/.test(str(b && b.week, 10)) ? monday(str(b && b.week, 10)) : '',
      day: ['mon', 'tue', 'wed', 'thu', 'fri'].includes(b && b.day) ? b.day : '',
      homework: str(b && b.homework, 4000),
      section: str(b && b.section, 80),   // Advanced lectures are grouped by section
    })).filter((b) => b.id && b.title),
    announcements: arr(c.announcements, 100).map((a) => ({
      id: id(a && a.id), title: str(a && a.title, 140), body: str(a && a.body, 2000),
      createdAt: date(a && a.createdAt), expires: date(a && a.expires),
    })).filter((a) => a.id && (a.title || a.body)),
    settings: { unlockMode: c.settings && c.settings.unlockMode === 'approve' ? 'approve' : 'submit',
      // the journal's daily plan questions and recap prompt, written by the mentor (empty = the built-in ones)
      planQs: (Array.isArray(c.settings && c.settings.planQs) ? c.settings.planQs : []).slice(0, 8)
        .map((q) => ({ l: str(q && q.l, 40).replace(/[:\n]/g, ' ').trim(), ph: str(q && q.ph, 120), req: !!(q && q.req) })).filter((q) => q.l),
      recapPh: str(c.settings && c.settings.recapPh, 200) },
    // the modules: title, line under the number, description, cover picture and lessons, by module id (see _modules.js)
    modules: (() => {
      const out = {}, src = c.modules && typeof c.modules === 'object' ? c.modules : {};
      require('../_modules').MODULES.forEach((m) => {
        const x = src[m.id]; if (!x || typeof x !== 'object') return;
        out[m.id] = { title: str(x.title, 80), sub: str(x.sub, 60), desc: str(x.desc, 600), cover: url(x.cover), label: str(x.label, 40), manual: x.manual === true || undefined,
          lessons: arr(x.lessons, 300).map(modLesson).filter((l) => l.id && l.title) };
      });
      return out;
    })(),
    // lessons put back from a module (kept with their uploaded video and homework until they're placed again)
    parked: arr(c.parked, 300).map(modLesson).filter((l) => l.id && l.title && l.from),
    updatedAt: new Date().toISOString(),
  };
}

module.exports = async (req, res) => {
  const s = readSession(req);
  if (!s) return json(res, 401, { error: 'signed_out' });
  if (!isAdmin(s)) { await staffAlert('admin-probe', { id: s.user.id, name: s.user.displayName || s.user.username, ip: clientIp(req) }, req.method + ' ' + String(req.url || '').slice(0, 120)); return json(res, 403, { error: 'not_admin' }); }
  if (!kvConfigured()) return json(res, 503, { error: 'no_storage' });

  if (req.method === 'GET') {
    try { return json(res, 200, { content: await contentWithDefaults() }); }
    catch (e) { return json(res, 502, { error: 'storage' }); }
  }
  if (req.method === 'PUT' || req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
    if (!body || typeof body.content !== 'object') return json(res, 400, { error: 'bad_body' });
    const content = clean(body.content);
    try { await saveContent(content); } catch (e) { return json(res, 502, { error: 'storage' }); }
    return json(res, 200, { saved: true, content });
  }
  res.setHeader('Allow', 'GET, PUT');
  json(res, 405, { error: 'method' });
};

module.exports.clean = clean;

module.exports = require('../_lib').guard(module.exports, 'json');
