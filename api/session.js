// GET /api/session → tells the page who is signed in, their roles and their saved progress.
// 401 means nobody is signed in. Roles are re-checked with Discord every few minutes,
// so giving or removing a role in Discord shows up on the site without signing out.
const {
  readSession, writeSession, destroySession, ROLE_REFRESH_MS, timeoutOf,
  env, discord, profileFrom, loadProgress, json, isAdmin, recordMember, clientIp,
} = require('./_lib');
const { signInBlock } = require('./_gate');

module.exports = async (req, res) => {
  // GET /api/session?health=1 → public: is the site up (database answers). No secrets.
  if (/[?&]health=1\b/.test(req.url || '')) { const db = await require('./_sec').ping(); return json(res, db.ok ? 200 : 503, { ok: db.ok, db: db.ok, ms: db.ms }); }
  const s = readSession(req);
  if (!s) return json(res, 401, { error: 'signed_out' });

  // sessions from before a role change: Grounded-only accounts can't use the site
  const staff = require('./_lib').isStaff(s);   // admin accounts always get in (admin tools may still need two-factor)
  const early = await signInBlock(s.user.id, s.roles || [], staff);
  if (early) return json(res, 401, { error: early }, [await destroySession(req, 'no_access')]);

  const cookies = [];
  // ?refresh=1: re-read the Discord roles now (a free member who just upgraded on LaunchPass), at most 6 times in 10 minutes
  const force = /[?&]refresh=1\b/.test(req.url || '') && await require('./_lib').rateLimit('rolecheck:' + s.user.id, 6, 600);
  if ((force || Date.now() - (s.rolesAt || 0) > ROLE_REFRESH_MS) && s.at) {
    const guildId = env('DISCORD_GUILD_ID');
    const member = await discord('/users/@me/guilds/' + guildId + '/member', s.at);
    if (member.status === 404) {                       // left or was removed from the server
      await require('./_sec').alert('role-removed', require('./_sec').who(s), 'left the Discord server', req);
      return json(res, 401, { error: 'not_member' }, [await destroySession(req, 'not_member')]);
    }
    if (member.status === 200) {
      const required = env('MEMBER_ROLE_ID', true);
      if (!staff && required && !(member.data.roles || []).includes(required) && !require('./_modules').canSignIn(member.data.roles, false)) {
        await require('./_sec').alert('role-removed', require('./_sec').who(s), 'access role gone', req);
        return json(res, 401, { error: 'no_access' }, [await destroySession(req, 'no_access')]);
      }
      const blockedWhy = await signInBlock(s.user.id, member.data.roles || [], staff);
      if (blockedWhy) return json(res, 401, { error: blockedWhy }, [await destroySession(req, blockedWhy)]);
      const me = await discord('/users/@me', s.at);
      if (me.status === 200){ s.user = profileFrom(me.data, member.data, guildId); if (typeof me.data.mfa_enabled === 'boolean') s.mfa = me.data.mfa_enabled; }
      s.roles = member.data.roles || [];
      s.rolesAt = Date.now();
      cookies.push(await writeSession(res, s, req));
      try { await recordMember(s.user, s.roles); } catch (e) {}
    }
    // any other Discord hiccup: keep the last known roles and try again next time
  }

  let progress = {};
  try { progress = await loadProgress(s.user.id); } catch (e) { progress = {}; }

  const timeout = staff ? null : await timeoutOf(s.user.id);   // automatic 5-minute timeout, if they're in one
  const adminNoMfa = !isAdmin(s) && require('./_lib').adminIds().includes(s.user.id);   // an admin account without Discord two-factor
  const L2 = require('./_lib'), agreed = staff || !!(await L2.agreement(s.user.id));
  // the viewer code and this sign-in's code, printed in the watermarks; sign-in codes are kept so a leak can be traced
  const SEC = require('./_sec'), code = SEC.memberCode(s.user.id), sic = 'P-' + SEC.signinCode(s.sid);
  let standing = null, held = false, relaxed = false;
  try {
    await SEC.r('HSETNX', 'sics', sic, JSON.stringify({ uid: s.user.id, name: s.user.displayName || s.user.username, t: Date.now(), ip: clientIp(req) }));
    if (!staff) { standing = await SEC.standing(s.user.id); held = await SEC.isHeld(s.user.id); }
    relaxed = Number(await SEC.r('SISMEMBER', 'relaxed', s.user.id)) === 1;
  } catch (e) {}
  json(res, 200, { user: s.user, roles: s.roles, progress, isAdmin: isAdmin(s), needsMfa: adminNoMfa, ip: clientIp(req), timeout, agreed, rules: agreed ? undefined : { v: L2.RULES_V, text: L2.RULES_TEXT.split('{CODE}').join(code) },
    code, sic, standing, held: held ? { reason: SEC.reason('review') } : null, relaxed,
    level: require('./_modules').levelOf(s.roles, staff), paid: require('./_modules').isPaid(s.roles, staff) }, cookies);
};

module.exports = require('./_lib').guard(module.exports, 'json');
