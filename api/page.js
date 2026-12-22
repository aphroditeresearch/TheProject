// GET / → the site (same as Akon v2 / Elevare). Signed-in members get the whole site; everyone else gets the sign-in
// screens only, so the members' area never leaves the server for someone who isn't a member. Both versions are built
// (minified, scripts obfuscated) by dev/build-site.js into api/_site.js.
const SITE = require('./_site');
const { loadSession, fingerprint, isBlocked, kv, kvConfigured, hostOk } = require('./_lib');

// a valid, current session that isn't blocked (changes nothing; the APIs still run every check on every request)
async function member(req) {
  if (!kvConfigured()) return false;
  const s = await loadSession(req);
  if (!s || !s.user || !s.user.id) return false;
  if (await isBlocked(s.user.id)) return false;
  if (s.fp && s.fp !== fingerprint(req)) return false;
  const idle = Math.max(5, Number(process.env.SESSION_IDLE_MINUTES || 30) || 30) * 60000;
  if (s.seen && Date.now() - s.seen > idle) return false;
  try { return (await kv(['GET', 'active:' + s.user.id])) === s.sid; } catch (e) { return false; }
}

module.exports = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.setHeader('Allow', 'GET, HEAD'); return res.end(); }
  if (!hostOk(req)) { res.statusCode = 403; return res.end('Not available here.'); }
  let ok = false;
  try { ok = await member(req); } catch (e) { ok = false; }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie');
  res.end(req.method === 'HEAD' ? undefined : (ok ? SITE.full : SITE.public));
};
