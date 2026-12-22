// Admin security tools, same as Akon v2 / Elevare (shared core 1.2.0), served through /api/admin/members.
// GET  ?security=1        → security log, blocked, held for review, watchlist, timed out, watching now, plays, devices, help, leaks
// GET  ?evidence=<id>     → everything on one member (identity, agreement, sign-ins, plays, alerts, history) for the Report file
// GET  ?health=1          → every check, settings present, the last 24 hours
// GET  ?leaks=1 / ?leak=<id> → leak responses, and the evidence frozen with one
// POST { action: 'revoke' | 'untimeout' | 'devices-reset' | 'vpn-trust' | 'relax' | 'link' | 'hold-approve' | 'hold-ban' |
//        'watch-add' | 'watch-del' | 'watch-find' | 'leak' | 'leak-undo' | 'help-done' | 'trace' | 'test-alert' | 'stop' | 'alerts-clear' }
const L = require('./_lib');
const SEC = require('./_sec');

const r = SEC.r;
const ID = /^\d{5,25}$/;
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
const parse = (x) => { try { return JSON.parse(x); } catch (e) { return null; } };
const hash = async (key) => { const flat = (await r('HGETALL', key)) || [], o = {}; for (let i = 0; i + 1 < flat.length; i += 2) o[flat[i]] = parse(flat[i + 1]) || flat[i + 1]; return o; };
const lrange = async (key, n) => ((await r('LRANGE', key, 0, n - 1)) || []).map(parse).filter(Boolean);

async function data() {
  const blocked = ((await r('SMEMBERS', 'blocked')) || []).map(String);
  SEC.security().banned.concat(SEC.env('BANNED_USERS').split(/[\s,;]+/).filter(Boolean)).forEach((id) => { if (blocked.indexOf(id) < 0) blocked.push(id); });
  const holdIds = (await r('SMEMBERS', 'holds')) || [], holds = [];
  for (const id of holdIds) { const h = parse(await r('GET', 'hold:' + id)); if (h) holds.push(Object.assign({ uid: id }, h)); else await r('SREM', 'holds', id); }
  holds.sort((a, b) => b.t - a.t);
  const timeouts = {};
  for (const id of ((await r('SMEMBERS', 'timedout')) || [])) { const left = Number(await r('TTL', 'timeout:' + id)); if (left > 0) timeouts[id] = left; else await r('SREM', 'timedout', id); }
  const links = {}, lids = new Set((await r('SMEMBERS', 'linked')) || []);
  SEC.security().linked.forEach((p) => p.forEach((x) => lids.add(String(x))));
  for (const id of lids) links[id] = Array.from(await SEC.linkedTo(id));
  const liveRaw = await hash('live'), live = [];
  for (const id of Object.keys(liveRaw)) { const v = liveRaw[id]; if (v && Date.now() - v.t < 150000) live.push(Object.assign({ uid: id }, v)); else await r('HDEL', 'live', id); }
  const users = await hash('users'), names = {}, mem = await hash('members');
  Object.keys(mem).forEach((id) => { const m = mem[id]; if (m && typeof m === 'object') names[id] = m.displayName || m.username || id; });
  Object.keys(users).forEach((id) => { if (users[id] && typeof users[id] === 'object') users[id].code = SEC.memberCode(id); });
  return {
    alerts: await lrange('alerts', 300), blocked, holds, timeouts, links, live, users, names,
    watch: await lrange('watch:recent', 300), watchTotal: Number(await r('HLEN', 'watch')) || 0,
    vpnok: (await r('SMEMBERS', 'vpnok')) || [], relaxed: (await r('SMEMBERS', 'relaxed')) || [],
    plays: await lrange('plays', 300), help: await SEC.helpList(), leaks: await lrange('leaks', 50),
    deviceLimit: parseInt(SEC.env('DEVICE_LIMIT', '3'), 10), dailyLimit: parseInt(SEC.env('DAILY_VIDEO_LIMIT', '30'), 10),
    webhook: !!SEC.staffWebhook(), labels: SEC.LABELS, rip: Object.keys(SEC.RIP_KINDS),
  };
}

async function evidence(uid) {
  const devs = await hash('devs:' + uid);
  return {
    generated: Date.now(), uid, code: SEC.memberCode(uid), created: SEC.createdAt(uid),
    member: parse(await r('HGET', 'members', uid)), user: parse(await r('HGET', 'users', uid)), agreement: await L.agreement(uid),
    blocked: await SEC.isBlocked(uid), held: parse(await r('GET', 'hold:' + uid)), watch: await SEC.watchOf(uid),
    vpnTrusted: await SEC.vpnTrusted(uid), devices: devs, signinCodes: Object.entries(await hash('sics')).filter(([, v]) => v && v.uid === uid).map(([k, v]) => Object.assign({ sic: k }, v)).slice(0, 200),
    history: await lrange('hist:' + uid, 3000),
  };
}

// GET: returns true when it answered
async function get(req, res) {
  const u = String(req.url || '');
  if (/[?&]security=1\b/.test(u)) { L.json(res, 200, await data()); return true; }
  const ev = (/[?&]evidence=(\d{5,25})\b/.exec(u) || [])[1];
  if (ev) { L.json(res, 200, await evidence(ev)); return true; }
  if (/[?&]health=1\b/.test(u)) { L.json(res, 200, Object.assign(await SEC.report(), { daily: parse(await r('GET', 'daily:last')) })); return true; }
  if (/[?&]leaks=1\b/.test(u)) { L.json(res, 200, { leaks: await lrange('leaks', 200) }); return true; }
  const lk = (/[?&]leak=([a-z0-9]{4,20})\b/.exec(u) || [])[1];
  if (lk) { const v = await r('GET', 'leak:' + lk); L.json(res, v ? 200 : 404, v ? JSON.parse(v) : { error: 'not_found' }); return true; }
  return false;
}

// POST: returns true when it answered
async function post(s, b, req, res) {
  const a = String(b.action || ''), me = SEC.who(s), uid = str(b.uid || b.userId, 32);
  const ok = (x) => { L.json(res, 200, Object.assign({ ok: true }, x || {})); return true; };
  const bad = (code, err) => { L.json(res, code, { error: err }); return true; };
  const needUid = ['revoke', 'untimeout', 'devices-reset', 'vpn-trust', 'relax', 'link', 'hold-approve', 'hold-ban', 'stop'];
  if (needUid.indexOf(a) >= 0 && !ID.test(uid)) return bad(400, 'uid');
  switch (a) {
    case 'revoke':    // sign out everywhere
      await r('DEL', 'active:' + uid); await r('DEL', 'dev:' + uid); await r('HDEL', 'live', uid);
      await L.sessLog('revoked', { user: { id: uid, displayName: 'by ' + me.name } }, req);
      await SEC.alert('revoked', me, 'signed out ' + uid + ' everywhere', req);
      return ok();
    case 'stop':      // stop what they're watching right now (the device slot goes; the next heartbeat stops the video)
      await r('DEL', 'dev:' + uid); await r('HDEL', 'live', uid);
      await SEC.alert('stopped', me, 'stopped the video ' + uid + ' was watching', req);
      return ok();
    case 'untimeout':
      await r('DEL', 'timeout:' + uid); await r('SREM', 'timedout', uid); await SEC.clearLimits(uid);
      await SEC.alert('timeout-lifted', me, 'lifted timeout for ' + uid, req);
      return ok();
    case 'devices-reset':
      await r('DEL', 'devs:' + uid); await SEC.clearLimits(uid);
      await L.sessLog('devices-reset', { user: { id: uid, displayName: 'by ' + me.name } }, req);
      return ok();
    case 'vpn-trust':  // a member allowed to use a VPN: no VPN / network / country-hopping alerts for them
      await r(b.on ? 'SADD' : 'SREM', 'vpnok', uid);
      await L.sessLog(b.on ? 'vpn-trusted' : 'vpn-untrusted', { user: { id: uid, displayName: 'by ' + me.name } }, req);
      return ok();
    case 'relax':      // allow extensions (e.g. a live translator): their extensions don't stop videos (still logged)
      await r(b.on ? 'SADD' : 'SREM', 'relaxed', uid);
      await L.sessLog(b.on ? 'extensions-allowed' : 'extensions-blocked', { user: { id: uid, displayName: 'by ' + me.name } }, req);
      return ok();
    case 'link': {     // related accounts (family / household): no account-sharing alerts between them
      const other = str(b.other, 32);
      if (!ID.test(other) || other === uid) return bad(400, 'uid');
      await r(b.on ? 'SADD' : 'SREM', 'link:' + uid, other); await r(b.on ? 'SADD' : 'SREM', 'link:' + other, uid);
      await L.kv([b.on ? 'SADD' : 'SREM', 'linked', uid, other]);
      await L.sessLog(b.on ? 'accounts-linked' : 'accounts-unlinked', { user: { id: uid, displayName: 'with ' + other + ' by ' + me.name } }, req);
      return ok();
    }
    case 'hold-approve': case 'hold-ban':
      await r('DEL', 'hold:' + uid); await r('SREM', 'holds', uid);
      if (a === 'hold-approve') {
        await r('SADD', 'altok', uid); await unwatch(uid);
        await SEC.alert('hold-approved', me, 'let in ' + uid + ' after review', req);
        return ok();
      }
      if (uid === me.uid || L.adminIds().includes(uid)) return bad(400, 'self');
      await r('SADD', 'blocked', uid);
      await SEC.alert('blocked', me, 'banned ' + uid + ' after review', req);
      return ok({ held: await SEC.holdLinked(uid, req) });
    case 'watch-add': {   // a whole leak server's member list in one paste
      const ids = Array.from(new Set(String(b.ids || '').match(/\d{17,20}/g) || [])).slice(0, 20000);
      if (!ids.length) return bad(400, 'ids');
      const note = str(b.note, 120), val = JSON.stringify({ note, by: me.name, t: Date.now() });
      for (let i = 0; i < ids.length; i += 500) {
        const part = ids.slice(i, i + 500), pairs = [];
        part.forEach((id) => pairs.push(id, val));
        await L.kv(['HSET', 'watch'].concat(pairs)); await L.kv(['SREM', 'altok'].concat(part));
      }
      await L.kv(['LPUSH', 'watch:recent'].concat(ids.slice(0, 300).map((id) => JSON.stringify({ uid: id, note, by: me.name, t: Date.now() })).reverse()));
      await r('LTRIM', 'watch:recent', 0, 299);
      // anyone listed who's already a member: held right away (their session ends)
      const known = new Set(((await r('HKEYS', 'members')) || []).concat((await r('HKEYS', 'users')) || []));
      const held = [];
      for (const id of ids) {
        if (!known.has(id) || id === me.uid || L.adminIds().includes(id) || (await SEC.isBlocked(id)) || (await r('GET', 'hold:' + id))) continue;
        await SEC.holdMember({ uid: id, name: await SEC.nameOf(id) }, ['On the watchlist' + (note ? ': ' + note : '')], req); held.push(id);
      }
      return ok({ added: ids.length, held });
    }
    case 'watch-del': await unwatch(str(b.uid, 32)); return ok();
    case 'watch-find': { const id = (String(b.uid || '').match(/\d{17,20}/) || [''])[0]; return ok({ uid: id, entry: id ? await SEC.watchOf(id) : null }); }
    case 'leak': { const [c, out] = await SEC.leak(s, b, req); L.json(res, c, out); return true; }
    case 'leak-undo': return (await SEC.leakUndo(s, str(b.id, 20), req)) ? ok() : bad(404, 'not_found');
    case 'help-done': return (await SEC.helpDone(me.name, str(b.id, 20))) ? ok() : bad(404, 'not_found');
    case 'alerts-clear': await r('DEL', 'alerts'); return ok();
    case 'test-alert': {
      if (!SEC.staffWebhook()) return bad(400, 'no_webhook');
      const sent = await SEC.hook({ username: 'The Project Security', allowed_mentions: { parse: [] },
        embeds: [{ title: 'Test from the admin panel', color: 0x5865F2, description: 'Ripping signals (developer tools, recorders, downloaders, account sharing) will show up in this channel.',
          fields: [{ name: 'Sent by', value: me.name + ' (<@' + me.uid + '>)' }], timestamp: new Date().toISOString() }] });
      return sent ? ok() : bad(502, 'webhook_failed');
    }
    case 'trace': {   // a code or ID read off a leak → who, which sign-in, what they played
      let q = String(b.q || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 40);
      if (/^[0-9A-F]{8}$/.test(q)) q = 'S-' + q;
      if (q.length < 4) return bad(400, 'trace');
      const out = { q, members: [], signins: [], plays: [] };
      const ids = new Set(((await r('HKEYS', 'members')) || []).concat((await r('HKEYS', 'users')) || []));
      for (const id of ids) if (id === q || SEC.memberCode(id) === q.replace(/^@/, '')) out.members.push({ uid: id, code: SEC.memberCode(id), name: await SEC.nameOf(id) });
      if (/^P-/.test(q)) {
        const x = parse(await r('HGET', 'sics', q));
        if (x) { out.signins.push(Object.assign({ sic: q }, x)); if (!out.members.some((m) => m.uid === x.uid)) out.members.push({ uid: x.uid, code: SEC.memberCode(x.uid), name: x.name || '' }); }
      }
      const uids = out.members.map((m) => m.uid);
      for (const p of await lrange('plays', 20000)) {
        if (p.sid === q || uids.indexOf(p.uid) >= 0) { out.plays.push(p); if (out.plays.length >= 200) break; }
        if (p.sid === q && !out.members.some((m) => m.uid === p.uid)) { out.members.push({ uid: p.uid, code: SEC.memberCode(p.uid), name: p.name || await SEC.nameOf(p.uid) }); uids.push(p.uid); }
      }
      return ok(out);
    }
  }
  return false;
}
async function unwatch(uid) {
  if (!ID.test(uid)) return;
  await r('HDEL', 'watch', uid);
  const raw = (await r('LRANGE', 'watch:recent', 0, 299)) || [];
  for (const x of raw) { const e = parse(x); if (e && e.uid === uid) await r('LREM', 'watch:recent', 0, x); }
}

module.exports = { get, post, data, evidence };
