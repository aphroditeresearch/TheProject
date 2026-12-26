// The modules: the site's lessons, as cards (Module 00 – 13, then the paid-member series).
// Who sees what, by Discord role:
//   Grounded (free, signed in with Discord)  → Modules 00 – 03
//   Awakened                                  → + Modules 04 – 08, and the paid series
//   Illuminated                               → + Modules 09 – 11
//   Enlightened                               → + Modules 12 – 13
//   Paid series (Daily Breakdowns, Weekly Outlooks, QnA, Masterclasses, Psychology): every paid role
// Admins see everything. Higher roles include everything below them.
// Inside a module, lessons open one after another: the next one opens when the previous one is completed.
// Module titles, descriptions, covers and lessons are edited in Admin → Content → Modules (saved in content.modules).
const ROLE = {
  grounded: '1546326599119671407',
  awakened: '1546326866875646084',
  illuminated: '1554996401979654165',
  enlightened: '1546326926099222538',
};
const LEVELS = { none: 0, free: 1, awakened: 2, illuminated: 3, enlightened: 4 };
const TIER_LEVEL = { free: 1, awakened: 2, paid: 2, illuminated: 3, enlightened: 4 };
const TIER_NAME = { free: 'Free', awakened: 'Awakened', paid: 'Members', illuminated: 'Illuminated', enlightened: 'Enlightened' };

const MODULES = [
  { id: 'm00', num: '00', title: 'Your Journey Starts Here', sub: 'Start here', tier: 'free', cover: '/covers/m00.webp' },
  { id: 'm01', num: '01', title: 'Beginner Content', sub: 'Absolute beginner', tier: 'free', cover: '/covers/m01.webp' },
  { id: 'm02', num: '02', title: 'Platform & Execution', sub: 'Platform & execution', tier: 'free', cover: '/covers/m02.webp' },
  { id: 'm03', num: '03', title: 'Trading Foundations', sub: 'Trading foundations', tier: 'free', cover: '/covers/m03.webp' },
  { id: 'm04', num: '04', title: 'Liquidity & Manipulation', sub: 'Liquidity & manipulation', tier: 'free', cover: '/covers/m04-v2.webp' },
  { id: 'm05', num: '05', title: 'Confirmation & Entries', sub: 'Confirmation & entries', tier: 'awakened', cover: '/covers/m05-v2.webp' },
  { id: 'm06', num: '06', title: 'Order Blocks & Mitigations', sub: 'Order blocks & mitigations', tier: 'awakened', cover: '/covers/m06-v2.webp' },
  { id: 'm07', num: '07', title: 'AMD & Structure', sub: 'AMD & structure', tier: 'awakened', cover: '/covers/m07-v2.webp' },
  { id: 'm08', num: '08', title: 'Narrative & Bias', sub: 'Narrative & bias', tier: 'awakened', cover: '/covers/m08-v2.webp' },
  { id: 'm09', num: '09', title: 'Illuminated Framework', sub: 'Illuminated framework', tier: 'illuminated', cover: '/covers/m09.webp' },
  { id: 'm10', num: '10', title: 'Risk Management', sub: 'Risk management', tier: 'illuminated', cover: '/covers/m10.webp' },
  { id: 'm11', num: '11', title: 'How to Trade Prop Firms', sub: 'Prop firms', tier: 'illuminated', cover: '/covers/m11.webp' },
  { id: 'm12', num: '12', title: 'Enlightened Lectures', sub: 'Enlightened only', tier: 'enlightened', cover: '/covers/m12.webp' },
  { id: 'm13', num: '13', title: 'Enlightened Breakdowns', sub: 'Enlightened only', tier: 'enlightened', cover: '/covers/m13.webp' },
  { id: 'daily', num: '', title: 'Daily Breakdowns', sub: 'Every trading day', tier: 'paid', group: 'series', cover: '/covers/daily.webp' },
  { id: 'weekly', num: '', title: 'Weekly Outlooks', sub: 'Every week', tier: 'paid', group: 'series', cover: '/covers/weekly.webp' },
  { id: 'recap', num: '', title: 'Weekly Recaps', sub: 'How the week played out', tier: 'paid', group: 'series', cover: '/covers/recap.webp' },
  { id: 'qna', num: '', title: 'QnA', sub: 'Your questions, answered', tier: 'paid', group: 'live', cover: '/covers/qna.webp' },
  { id: 'masterclass', num: '', title: 'Masterclasses', sub: 'Deep dives', tier: 'paid', group: 'live', cover: '/covers/masterclass.webp' },
  { id: 'psychology', num: '', title: 'Psychology', sub: 'Psychology & discipline', tier: 'paid', group: 'live', cover: '/covers/psychology.webp' },
];
const BY_ID = {}; MODULES.forEach((m) => { BY_ID[m.id] = m; });

// the member's level from their Discord roles (admins: everything)
function levelOf(roles, admin) {
  if (admin) return LEVELS.enlightened;
  roles = roles || [];
  if (roles.includes(ROLE.enlightened)) return LEVELS.enlightened;
  if (roles.includes(ROLE.illuminated)) return LEVELS.illuminated;
  if (roles.includes(ROLE.awakened)) return LEVELS.awakened;
  if (roles.includes(ROLE.grounded)) return LEVELS.free;
  return LEVELS.none;
}
// may this person sign in at all (any of the four roles, or admin)
function canSignIn(roles, admin) { return levelOf(roles, admin) >= LEVELS.free; }
function isPaid(roles, admin) { return levelOf(roles, admin) >= LEVELS.awakened; }
function tierOpen(tier, level) { return level >= (TIER_LEVEL[tier] || 99); }

// the modules with what the admin saved (title, description, cover, lessons)
function modulesOf(content) {
  const saved = (content && content.modules && typeof content.modules === 'object') ? content.modules : {};
  return MODULES.map((m) => {
    const s = saved[m.id] || {};
    return Object.assign({}, m, {
      title: s.title || m.title, sub: s.sub || m.sub, desc: s.desc || '', cover: s.cover || m.cover || '', label: s.label || '', manual: !!s.manual,
      lessons: (Array.isArray(s.lessons) ? s.lessons : []).filter((l) => l && l.id && l.title),
    });
  }).map((m) => {
    // the series (breakdowns, outlooks, QnA…) run newest first by their date
    // unless the admin put a series in their own order with the arrows
    if (m.group && !m.manual) m.lessons = m.lessons.slice().sort((a, b) => String(b.day || String(b.at || '').slice(0, 10)).localeCompare(String(a.day || String(a.at || '').slice(0, 10))));
    return m;
  });
}
// a lesson by its key ("ml:<lesson id>") → { module, lesson, index }
function findLesson(content, key) {
  const id = String(key || '').replace(/^ml:/, '');
  for (const m of modulesOf(content)) {
    const i = m.lessons.findIndex((l) => l.id === id);
    if (i >= 0) return { module: m, lesson: m.lessons[i], index: i };
  }
  return null;
}
// may this member open this lesson: the module's tier, and (inside the module) the previous lesson completed
// the lesson's own tier: a lesson marked free opens for everyone who can sign in
function lessonTierOk(found, level) { return !!found && (tierOpen(found.module.tier, level) || (!!found.lesson.free && tierOpen('free', level))); }
function lessonOpen(found, level, progress, admin) {
  if (!found) return false;
  if (admin) return true;
  if (!lessonTierOk(found, level)) return false;
  if (found.lesson.free && !tierOpen(found.module.tier, level)) return true;   // a free lesson in a paid module: no order to follow
  if (found.index === 0 || found.module.group) return true;   // the series don't lock in order; the course modules do
  const prev = found.module.lessons[found.index - 1];
  return !!(progress && (progress['ml:' + prev.id] || (prev.from && progress[prev.from])));
}

module.exports = { ROLE, LEVELS, TIER_NAME, MODULES, BY_ID, levelOf, canSignIn, isPaid, tierOpen, modulesOf, findLesson, lessonOpen, lessonTierOk };
