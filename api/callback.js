// GET /api/callback → Discord sends the member back here after they approve.
// Swaps the one-time code for a token, reads their profile and server roles, and starts a session.
const {
  env, parseCookies, clearCookie, verify, STATE_COOKIE, SESSION_DAYS,
  redirectUri, discord, profileFrom, writeSession, redirect, recordMember,
} = require('./_lib');
const { adminIds, isBlocked, kvConfigured, clientIp } = require('./_lib');
const { signInBlock } = require('./_gate');

module.exports = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const fail = (reason) => redirect(res, '/?error=' + reason, [clearCookie(STATE_COOKIE)]);

  if (url.searchParams.get('error')) return fail('denied');               // they pressed Cancel on Discord
  // the state must match the cookie, or (when the phone lost the cookie) be one this site signed in the last 15 minutes
  const signed = verify(state);
  const stateOk = !!state && (parseCookies(req)[STATE_COOKIE] === state || (signed && signed.t === 'oauth'));
  if (!code || !stateOk) return fail('expired');

  // 1. code → access token
  let token;
  try {
    const r = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env('DISCORD_CLIENT_ID'),
        client_secret: env('DISCORD_CLIENT_SECRET'),
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri(req),
      }),
    });
    if (!r.ok) return fail('discord');
    token = await r.json();
  } catch (e) { return fail('discord'); }

  // 2. who they are, and their membership in your server
  const guildId = env('DISCORD_GUILD_ID');
  const [me, member] = await Promise.all([
    discord('/users/@me', token.access_token),
    discord('/users/@me/guilds/' + guildId + '/member', token.access_token),
  ]);
  if (me.status !== 200) return fail('discord');
  if (member.status === 404) return fail('not_member');                     // not in the server
  if (member.status !== 200) return fail('discord');

  // 3. who can use the site: admins, and members with Awakened, Illuminated or Enlightened (not Grounded)
  const required = env('MEMBER_ROLE_ID', true);
  const admin = adminIds().includes(me.data.id);
  if (!admin && required && !(member.data.roles || []).includes(required) && !require('./_modules').canSignIn(member.data.roles, false)) return fail('no_access');
  const blockedWhy = await signInBlock(me.data.id, member.data.roles || [], admin);
  if (blockedWhy) return fail(blockedWhy);
  if (!kvConfigured()) return fail('setup');

  // the same door checks as Akon v2 / Elevare (api/_sec.js): bans, probation, holds for review, alt accounts
  const SEC = require('./_sec');
  const who = { uid: String(me.data.id), name: (member.data && member.data.nick) || me.data.global_name || me.data.username, username: me.data.username || '', admin };
  if (!admin && await isBlocked(who.uid)) { await SEC.alert('blocked-login', who, 'blocked member tried to sign in', req); return fail('blocked'); }
  const [dev, devCookie] = SEC.ensureDevice(req);
  const failK = (reason) => redirect(res, '/?error=' + reason, [clearCookie(STATE_COOKIE)].concat(devCookie ? [devCookie] : []));
  if (!admin) {
    const pr = await SEC.probationRefuse(req, who.uid);
    if (pr) { await SEC.alert('probation-refused', who, 'sign-in refused: ' + (pr === 'vpn' ? 'VPN / proxy / unknown network' : 'outside ' + SEC.probationOf(who.uid).country), req); return failK(pr === 'vpn' ? 'probation_vpn' : 'probation_country'); }
    if (await SEC.isHeld(who.uid)) { await SEC.trackSeen(who.uid, req, dev); return failK('review'); }
    const why = await SEC.screenSignIn(who.uid, req, dev);
    await SEC.trackSeen(who.uid, req, dev);
    if (why.length) { await saveIdentity(SEC, who, me.data, req, null); await SEC.holdMember(who, why, req); return failK('review'); }
  } else await SEC.trackSeen(who.uid, req, dev);

  // 4. start the session (signed, HttpOnly cookie)
  const expiresMs = Math.min((token.expires_in || SESSION_DAYS * 86400) * 1000, SESSION_DAYS * 864e5);
  const session = {
    user: profileFrom(me.data, member.data, guildId),
    roles: member.data.roles || [],
    rolesAt: Date.now(),
    at: token.access_token,          // stays on the server (in the session record), never in the cookie
    atExp: Date.now() + expiresMs,
    mfa: me.data.mfa_enabled === true,   // admin tools need Discord two-factor
  };
  try { await recordMember(session.user, session.roles); } catch (e) {}
  const cookie = await writeSession(res, session, req);
  // who signed in, from where (Admin → Members, the evidence report and the leak lookup use this)
  try {
    const net = await SEC.noteNet(who, req, 'sign-in');
    const prev = await saveIdentity(SEC, who, me.data, req, net);
    const created = SEC.createdAt(who.uid);
    if (created && Date.now() - created < 30 * 86400000 && !prev) await SEC.alert('new-account', who, 'Discord account created ' + Math.max(0, Math.floor((Date.now() - created) / 86400000)) + ' days ago', req);
    // several accounts from the same network (log only: could be a household)
    const addr = clientIp(req);
    if (addr) {
      await SEC.r('SADD', 'ipu:' + addr, who.uid); await SEC.r('EXPIRE', 'ipu:' + addr, 30 * 86400);
      const rel = await SEC.linkedTo(who.uid);
      const others = ((await SEC.r('SMEMBERS', 'ipu:' + addr)) || []).filter((x) => x !== who.uid && !rel.has(String(x)));
      if (others.length && !admin) await SEC.alert('shared-ip', who, 'same network as ' + others.slice(0, 5).join(', '), req);
    }
  } catch (e) { console.error('sign-in notes', e); }
  redirect(res, '/?signedin=1', [cookie, clearCookie(STATE_COOKIE)].concat(devCookie ? [devCookie] : []));
};

// the identity record kept per member: email, Discord account age, network, place. Returns the previous one.
async function saveIdentity(SEC, who, user, req, net) {
  let prev = null;
  try { prev = JSON.parse(await SEC.r('HGET', 'users', who.uid) || 'null'); } catch (e) { prev = null; }
  const h = req.headers || {}, city = (() => { try { return decodeURIComponent(String(h['x-vercel-ip-city'] || '')).slice(0, 40); } catch (e) { return ''; } })();
  await SEC.r('HSET', 'users', who.uid, JSON.stringify({ name: who.name, username: who.username, code: SEC.memberCode(who.uid), last: Date.now(), first: (prev && prev.first) || Date.now(),
    email: (user.email ? String(user.email).slice(0, 120) : null) || (prev && prev.email) || null, verified: !!user.verified, created: SEC.createdAt(who.uid), ip: clientIp(req),
    country: String(h['x-vercel-ip-country'] || '').slice(0, 4), region: String(h['x-vercel-ip-country-region'] || '').slice(0, 8), city,
    net: net ? net.org : (prev && prev.net) || null, asn: net ? net.asn : (prev && prev.asn) || null, vpn: !!(net && net.vpn) }));
  return prev;
}

module.exports = require('./_lib').guard(module.exports, 'page');
