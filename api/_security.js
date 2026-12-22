// Member security lists kept in the code (same as Akon v2's _banned.js / _probation.js / _linked.js).
// Files in /api starting with "_" are never served. Admin → Security can do all of this from the site too;
// these lists are for when the admin panel can't be reached, and they survive the database being cleared.
module.exports = {
  // Discord IDs banned from the site (BANNED_USERS in Vercel works the same way)
  banned: [],
  // members let back in on strict terms, e.g.
  //   '123456789012345678': { country: 'US', noVpn: true, timeoutHours: 24, restart: '2026-12-22' }
  // country: only from this country · noVpn: VPN / hosting networks refused · timeoutHours: their automatic timeout ·
  // restart: a label; the first time they connect under it their block is lifted and their progress wiped
  probation: {},
  // related accounts (family / household): no account-sharing alerts between them, e.g. [['111…', '222…']]
  linked: [],
  // extra alert kinds that count toward the automatic timeout (screenshot keys are off: too often innocent)
  countAlso: [],
};
