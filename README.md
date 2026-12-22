# The Project

Members-only site for The Project mentorship.

**v2 (branch `v2`):** Elevare's layout and Akon V2's front door, in the TPx logo's silver and slate blue. Member data from v1 carries over: v2 is the same database, restyled and trimmed. Gone: the leaderboard, automatic backups, the Stats tab, the coaching tools (triage, goals, account tracker, mentor assignment), saved feedback snippets and every Discord post except payouts and testimonials. Mentors comment on journal entries and daily recaps.

The front door: TP fades in, the x lands on it, then the tagline and the Discord button. Student wins (certified payouts and reviews) scroll along the bottom and fill a wall below. After Discord sign-in the TPx mark fades in on black and fades away into the portal (like Elevare's LVR).

### v2: this round
- **News tab**: Forex Factory's calendar for this week and next, in New York and London time, filter by impact and currency; the next high-impact release counts down in the top bar. One copy for the whole site, refreshed every 30 minutes (`/api/content?news=ff`).
- **Watcher pings**: a new post pops up in the corner with a soft chime (Sound on/off on the Watcher tab) and the Watcher tab shows how many are unread.
- **Notifications clear themselves**: opening the bell marks everything in it as seen, and opening an admin section clears its notifications.
- **One P&L card** for everyone (personal and group): TPx logo, the trader's name in their role colour, net P&L, curve, trades, win rate, W/L, best trade. 1080 × 1350.
- **No rules tracking**: the "kept your rules" question, chips, stats and rules list are gone. A trade asks for entry model (required), session, an HTF narrative and execution notes.
- **Automatic updates**: every API answer carries the deployment id (`X-Page-V`); open pages reload onto a new deployment by themselves, or show "Update now" if someone is mid-form or mid-video.
- **Advanced** sits under Breakdowns (Weekly · Advanced).

### v2: entry
- After Discord sign-in: black, the TPx mark fades in, then the portal.
- Members agree to the community rules once (Akon v2 / Elevare gate). Until they do, every API call except the session check answers 403 "agree". Raise RULES_V in api/_lib.js when the rules change and everyone agrees again.
- No terms or privacy pages.

### v2: Discord
Discord is only used to sign in, for roles, and for two feeds: **`DISCORD_PAYOUT_WEBHOOK`** (certified payouts) and **`DISCORD_TESTIMONIAL_WEBHOOK`** (approved reviews). **`DISCORD_STAFF_WEBHOOK`** is back: it's the staff-chat webhook for security alerts (see below). These are no longer used and can be deleted from Vercel: `DISCORD_RECAP_WEBHOOK`, `JOIN_WEBHOOK`, `JOIN_CALLOUT`, `JOIN_MESSAGE`, `NUDGE_SKIP_ROLES`, `NUDGE_SKIP_USERS`, `DISCORD_BOT_TOKEN`. The 4:30 pm recap cron is gone.

### v2: security (same model as Akon v2 and Elevare)
- **Sessions live on the server.** The cookie only holds a signed session id; the Discord token never reaches the browser. The cookie ends when Chrome closes.
- **One session per account.** A new sign-in ends the old one (it gets "You signed in somewhere else").
- **Tied to the browser** it started in: a copied cookie used from another browser is refused and logged.
- **Idle sign-out** after `SESSION_IDLE_MINUTES` (default 30).
- **Admin accounts always sign in.** Requiring Discord two-factor for admin tools (as on Akon v2 / Elevare) is opt-in: set `REQUIRE_ADMIN_MFA=1`. Without it on their Discord account, an admin then signs in as a member and sees a notice.
- **Block a member** from Admin → Members (Block from the site); unblock in Settings → Security & backups, which also lists sign-ins (time, place, IP).
- **Every API call**: no-store, noindex, JSON-only POSTs, same-site origin, embedded/headless browsers refused, 600 requests per 10 minutes per member, the visitor's IP read from Vercel's own header.
- **Host lock**: preview deployments are refused unless `ALLOW_PREVIEW=1` or they're the `v2` branch (`PREVIEW_BRANCH`); set `SITE_HOSTS=05project.com,www.05project.com` to refuse any other host.
- Videos keep playing when the window loses focus (alt-tab). Every page carries the member's faint tiled watermark (Discord ID · @username), like Elevare.

### v2: the page is built (edit src/index.html, then `npm run site`)
- **Edit `src/index.html`**, never the built copy. Then run `npm install` once and `npm run site` (rebuilds `api/_site.js`) and commit both.
  `npm run check` fails if `api/_site.js` is out of date.
- `api/page.js` serves `/` (see `vercel.json` rewrites), same as Akon v2 / Elevare: **signed-in members get the whole site; everyone else
  gets the sign-in screens and an empty skeleton** (element ids only: no text, no layout, no content of the members' area).
- Both versions are minified and every page script is **obfuscated** (javascript-obfuscator, the same settings as Elevare), so the
  code can't be read back or fed to a tool to rebuild the site. `src/` and `dev/` never reach the live site (`.vercelignore`).
- Right-click (Chrome's menu, which has Inspect), developer-tools shortcuts, view source, save, print, dragging, text selection and
  copying are blocked site-wide, and developer tools caught open empty the portal (see the security notes below).

### v2: Modules
The portal opens on **Modules**: cards for Module 00 – 13, then Daily Breakdowns, Weekly Outlooks, QnA, Masterclasses and Psychology
(`api/_modules.js` has the list and the rules). Who sees what, by Discord role (higher roles include the lower ones; admins see all):
- **Grounded** (free; `1546326599119671407`, signs in with Discord): Modules 00 – 03. Journal, Watcher, News, Wins and Profile show the
  upgrade box, and the server answers "upgrade" to every paid feature.
- **Awakened** (`1546326866875646084`): + Modules 04 – 08 and the members' series (Daily Breakdowns, Weekly Outlooks, QnA, Masterclasses, Psychology).
- **Illuminated** (`1554996401979654165`): + Modules 09 – 11. **Enlightened** (`1546326926099222538`): + Modules 12 – 13.
- Upgrading: LaunchPass (lifetime / monthly) gives the Discord role; "I've paid: refresh my access" re-reads the roles at once.
- Inside a module, lessons open one after another (watch one through to open the next); the server checks it on every play.
- Admin → Content → Modules: each module's title, line under the number, description, optional cover picture, and its lessons
  (title, summary, video upload or YouTube link, captions, length in minutes). The old Lectures / Breakdowns / Advanced content is kept
  in the database but no longer shown.

### v2: the Akon v2 / Elevare security core (shared core 1.2.0), ported
Akon v2 and Elevare now run one shared security core. TPx has the same protections, ported into `api/_sec.js` (library),
`api/_secadmin.js` (admin tools) and `api/_security.js` (code-side lists), with one difference: TPx's videos aren't on VdoCipher.
- **Videos per play.** The lesson list carries no video links or YouTube ids (`vault:` / `vault-yt:` placeholders). Pressing Play asks
  `POST /api/progress {action:'play'}`, which re-checks Discord access right then, checks the lesson is open, one device at a time
  (heartbeat every 60 s, "Watch here instead"), `DEVICE_LIMIT` computers per 30 days (default 3), `DAILY_VIDEO_LIMIT` different videos a
  day (default 30), 40 plays per 10 minutes, then hands out an uploaded video's signed link (`VIDEO_LINK_MINUTES`, default 180) or the
  YouTube id. Every play is logged with a play code (S-…) shown in the video's watermark with the viewer code (@ABC123).
  **Limit:** a YouTube video's id still reaches the browser when it plays, and unlisted YouTube videos can be downloaded by anyone with the
  id. Uploaded (Blob) videos are safer; only DRM (VdoCipher, like Akon v2 / Elevare) stops downloads and blacks out screen recordings.
- **Alerts**: account sharing (same browser, 3+ networks or 2+ countries a day), binge (8 videos in 20 min), links taken but never played,
  locked-lesson probes, device limit, daily limit, copied cookie, developer tools, recorder extensions, hardware acceleration off, virtual
  machines, built-in app browsers. Ripping signals post to the staff chat (`DISCORD_STAFF_WEBHOOK`, tagging `ALERT_PING` = role ids, or
  `user:<id>`), once per member per kind every 10 minutes.
- **Automatic timeouts**: developer tools caught twice in an hour = 10 minutes; 3 different ripping signals within an hour = 1 hour,
  signed out everywhere (`RIP_TIMEOUT_AFTER`, `RIP_TIMEOUT_WINDOW`). Members see a heads-up after each strike.
- **At the door**: bans (Admin, `BANNED_USERS` in Vercel, `api/_security.js`), probation (country / no VPN), and holds for review: on the
  watchlist, a browser or network used by a banned account (`ALT_IP=0` turns the network check off), or a Discord account younger than
  `ALT_NEW_DAYS` (default 14; 0 off). Blocking someone holds the other accounts on their browser.
- **Identity**: email, Discord account age, network, place per member; several accounts from one network and brand-new accounts are
  logged. `IPINFO_TOKEN` (optional) marks VPN / hosting networks (log only; Admin can trust a member's VPN).
- **Students first**: every refusal says why; "Ask an admin for help" works while timed out or held (3 a day, to the staff chat).
- **Admin → Security**: watching now (Stop), help requests, held for review, timed out, blocked, the security log, a member's full record
  with Sign out everywhere / Reset devices / Trust VPN / Allow extensions / Link account / Block / Download report, the one-click leak
  response (paste a viewer, play or sign-in code), the watchlist, and health. A daily summary goes to the staff chat (cron, needs `CRON_SECRET`).
- **Headers**: Content-Security-Policy, HSTS, COOP, no picture-in-picture or screen capture by the page, and `.vercelignore` keeps old copies
  of the server code, logs and notes off the live site.
- Kept from before on purpose: screenshots are allowed (the watermarks get stronger instead) and videos keep playing when the window loses focus.

The page itself is plain HTML, CSS and JavaScript with no build step. Sign-in, content and admin run as Vercel functions in `api/`.

## Run it locally

Open `index.html` in Chrome, or serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Without the backend, the page runs in demo mode: the button plays the popup and opens a sample portal.

## Files

```
index.html          the whole page
tpx.svg, tpx.png    the TPx logo (silver), traced from the brand file; used everywhere
tpx-outline.svg     the giant TPx outline behind the front door
diamond.mp4/.jpg    no longer used (v1 front page)
sample.mp4          widescreen sample clip, only played in the local demo preview
blueprint.svg       faint candlestick-chart blueprint behind the sign-in scene
poster.jpg          still frame while the video loads, profile banner and player background
favicon.svg         browser tab icon (a diamond)
blob-upload.js      video upload helper for the Admin tab
api/                Discord sign-in, content and admin routes (Vercel functions)
package.json        Node version and the Vercel Blob package
```

Keep the `api` folder as a folder in the repo. If you upload through GitHub's website, drag the whole `api` folder onto the upload page so it isn't flattened.

## Put it on GitHub and Vercel

```bash
cd the-project
git init
git add .
git commit -m "First version of The Project site"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/the-project.git
git push -u origin main
```

In Vercel, **Add New → Project**, import the repo, leave the build command empty, and deploy. Then add your domain under Project → Settings → Domains.

## Separate from 00 Cleared

This brand shares no state with the 00 Cleared site:

- Cookies: `theproject_session`, `theproject_oauth_state`
- Browser storage: every key starts with `theproject.`
- Give it its **own** Vercel project, Discord application, `SESSION_SECRET`, Upstash Redis database and Blob store. Don't connect the 00 Cleared ones.

## Editing the portal

Everything you edit lives in the **CONFIG** block near the bottom of `index.html`:

- `ROLES`: the Discord role IDs that unlock Chapter 2 and Chapter 3. In Discord, turn on Developer Mode (User Settings → Advanced), then right-click a role in Server Settings → Roles → **Copy Role ID**.
- `CURRICULUM`: chapters and lessons. Chapter 1 is open to every member. A lesson can be a plain title, or `{ title, video, summary }` to show a video and a short description in the player.
- `HOMEWORK`: assignments shown on the Homework tab (`title`, `chapter`, `due`, `details`). There's a commented example to copy.
- `BREAKDOWNS`: posts shown on the Breakdowns tab (`id`, `title`, `date`, `summary`, optional `video` and `link`).

### Completion rules

- **Lessons complete only after the full video is watched.** Only continuous playback counts, skipping ahead past the furthest point watched is blocked on the first watch, and the lesson ticks itself off when the video ends. Members can't tick lessons by hand.
- Breakdowns with a video follow the same rule. Link-only breakdowns and homework are ticked by hand.
- Every completion records the day it happened. The Profile tab lists each completed lesson, breakdown and homework with its date, newest first.
- Progress is kept per Discord user. Until the backend is connected it's stored in that member's browser. In demo mode, lessons without a video play the site's sample clip so you can try the flow.

## Discord sign-in

Sign-in runs on small Vercel functions in the `api` folder. No bot is needed.

| Route | What it does |
|---|---|
| `/api/login` | Sends the member to Discord to approve sign-in |
| `/api/callback` | Discord sends them back here. Checks they're in your server, reads their profile and roles, starts a 7-day session |
| `/api/session` | Tells the page who's signed in, their roles and saved progress. Re-checks roles with Discord every 5 minutes |
| `/api/progress` | Saves lesson, breakdown and homework completions with the date (needs the optional database) |
| `/api/logout` | Signs out |

### Setup

1. **Create the Discord app.** Go to https://discord.com/developers/applications → **New Application** → name it "The Project". Open **OAuth2**:
   - Copy the **Client ID**, then **Reset Secret** and copy the **Client Secret**.
   - Under **Redirects**, add `https://05project.com/api/callback` and save. (Add your `*.vercel.app` address too if you test there.)
2. **Copy IDs from Discord.** Turn on User Settings → Advanced → **Developer Mode**. Right-click your server icon → **Copy Server ID**. In Server Settings → Roles, right-click the Illuminated and Enlightened roles → **Copy Role ID**, and paste them into `ROLES` in `index.html`.
3. **Add environment variables in Vercel** (Project → Settings → Environment Variables), then redeploy:

   | Name | Value |
   |---|---|
   | `DISCORD_CLIENT_ID` | from step 1 |
   | `DISCORD_CLIENT_SECRET` | from step 1 (keep it secret) |
   | `DISCORD_GUILD_ID` | your Server ID |
   | `SESSION_SECRET` | a long random string, e.g. from https://generate-secret.vercel.app/64 |
   | `MEMBER_ROLE_ID` | optional: only members with this role can sign in at all |
   | `DISCORD_REDIRECT_URI` | optional: set it if sign-in says the redirect is invalid, to exactly the URL from step 1 |
   | `CRON_SECRET` | optional: lets Vercel Cron run the daily journal recap and the news refresh |
   | `DISCORD_TESTIMONIAL_WEBHOOK` / `DISCORD_PAYOUT_WEBHOOK` | optional: Wins feeds (see Wins) |

4. **Optional, for progress across devices:** in Vercel → **Storage** (or Marketplace) → add **Upstash Redis** and connect it to this project. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically. Without it, sign-in and roles still work, and progress stays in each member's browser.

### What members see

- "Continue with Discord" → Discord's approval screen (first time only) → back to the site, the stamp plays, and the portal opens with their name, avatar, banner, join date and Discord ID.
- Chapters unlock from their Discord roles. Give or remove a role in Discord and the site follows within about 5 minutes.
- Not in your server, missing the base role, or cancelled: they land back on the sign-in page with a short message saying why.

The watch-to-complete check runs in the browser, so treat it as a strong nudge rather than proof. For airtight tracking, confirm watch time from your video host before saving a completion. Completion dates are stamped with the server's clock, so they can't be backdated.

## Admin panel

An **Admin** tab appears in the portal for the admin Discord accounts only (IDs `1313595031466021026`, `484654761757507584` and `1195730656043487295`). To add more admins, set `ADMIN_DISCORD_IDS` in Vercel to a comma-separated list of Discord user IDs. Everyone else never sees the tab, and the server refuses admin requests from them.

| Section | What you can do |
|---|---|
| Announcements | Post a banner at the top of every member's portal, with an optional end date. Members can dismiss it. |
| Homework | Assign homework with a chapter, due date and details. Members mark it done and the date is logged. |
| Lectures | Rename or add chapters (with the Discord role that unlocks each), add, reorder or delete lessons, and attach a video and notes to each lesson. |
| Breakdowns | Post breakdowns with a video (upload or link), summary and an optional extra link. |
| Members | Everyone who has signed in, when they were last seen, completion %, homework done and which chapters they can open. Select a member to see every completion with its date. |

Once you save from the Admin tab, what's stored there replaces the lists in the CONFIG block of `index.html`.

**Needs:**
- **Upstash Redis** (see setup step 4) for anything to save.
- **Vercel Blob** for video uploads: in Vercel → **Storage** → **Create** → **Blob**, connect it to this project, then redeploy. It adds `BLOB_READ_WRITE_TOKEN`. Without it you can still paste video links from any host.

Lesson videos for chapters a member's roles don't unlock are never sent to their browser. Uploaded videos live at long random addresses, so they're hard to guess, but anyone who has a link can play it. For stronger protection later, move videos to a host with signed, expiring links (Mux, Cloudflare Stream, Bunny Stream).

## Chrome only and lockdown

- Any browser other than Google Chrome (Safari, Edge, Brave, Firefox, Opera and so on) gets a "Wrong browser" screen with a Get Google Chrome button and a Copy link button. Chrome on iPhone and iPad is allowed. `/api/login` also turns non-Chrome browsers away.
- Right-click, dragging, text selection, copy, printing, Save Page, View Source and the developer-tools shortcuts (F12, Ctrl/Cmd+Shift+I/J/C, Cmd+Option+I/J/C/U) are blocked.
- If developer tools are opened docked to the window, the page covers itself and pauses video until they're closed.
- Lesson videos have download, picture-in-picture, casting and playback-speed controls turned off.

These stop casual copying, but nothing running in a browser can stop someone determined (screen recording, a browser that lies about itself, devtools opened in a separate window). The real protection for lesson videos is on the server: host them on a service with signed, expiring links (Mux, Cloudflare Stream, Bunny Stream or private Vimeo) and have the backend hand out a link only to members whose role allows that chapter.

## Asset rights

The v1 diamond video (no longer shown) came from a third-party wallpaper site. Confirm you have the right to use them commercially, or swap in your own, before the site goes public.

## Who can sign in, and what they see

| Discord role | Sign in? | What they see |
|---|---|---|
| Free content `1546326599119671407` | no (treated like no role at all) | — |
| Awakened `1546326866875646084` | yes | Awakened only, one lesson (or lesson part) at a time |
| Illuminated `1554996401979654165` | yes | Awakened (all open) + Illuminated one at a time |
| Enlightened `1546326926099222538` | yes | everything below open + Enlightened one at a time |

Chapters a member hasn't reached aren't sent to their browser at all. In the chapter they're on, the next item
opens once the current one's **notes and homework** are handed in (homework is uploaded as images or PDFs from their
computer). If a lesson has a video, it has to be watched to the end first. Locked items are blurred and their titles,
videos and homework never leave the server.

**Moving up on the site**
- Finishing the last Awakened lesson opens Illuminated automatically.
- Finishing the last Illuminated lesson shows a **Promotion** card on the member's Profile. They pick a payout
  certificate they uploaded and request promotion. It shows at the top of **Admin → Hand-ins**; Promote opens Enlightened.
  (Chapters marked "Opens only by promotion" in Admin → Lectures work this way.)
- The site doesn't change Discord roles. After promoting someone, give them the role in Discord too if you want it there.

**Lessons with parts**: Liquidity (2), Manipulation (3), Ranges (2),
Order Blocks (4), Start of Many (Start of Many + Breakeven Protocol), Conclusion (Mark Ups + Conclusion).
Sessions is one video with an "Indicator Announcement" banner above it; any lesson can have a banner (Admin → Lectures → Banner title, message, link). Each part has
its own video and homework and unlocks on its own. Edit parts in Admin → Lectures ("Split into parts", "+ Add part").

**Certificates**: every member can upload payout and funded certificates on their Profile (only they and admins see them).
Uploads go to the Vercel Blob store, so it must be connected to the project (Storage → Blob → connect).

## Breakdowns: one at a time, every week

Post them from **Admin → Breakdowns**, choosing the type, the week and (for dailies) the day:

- **Daily breakdown**: Monday to Friday
- **Weekly Breakdown**: the recap of the week
- **Weekly Outlook**: the plan for the week, opens it before Monday (pick the week it plans)
- **Advanced Breakdown**: a separate chain, only for the Enlightened role

Members work through each week in this order: Weekly Outlook (the plan for that week) → Monday → … → Friday → Weekly Breakdown (the recap) → next week's Outlook.
Each one opens once the previous one's **notes and mark-ups** are handed in (or approved, if Hand-ins is set to "After I approve").
Anyone who can sign in gets the main chain; Advanced needs the Enlightened level (role or promotion) and isn't shown before that. Locked breakdowns show only their day and are blurred:
titles, videos and notes never leave the server.

## For admins: catching members up

**Admin → Progress** is the one place for this:
1. Tick members (**Select all**, or search).
2. Tick lectures, lesson parts, breakdowns or homework (**Select all** per chapter, **Select everything**, or shift-click a range).
3. Pick an action at the bottom: **Unlock + mark done** (the usual one), Mark done, Unlock, Lock, Undo done or Reset.

With one member ticked, every item shows where they are (Done, Open, Locked, Handed in…). In **Members → Details**,
"Unlock or mark done for …" jumps to Progress with that member already ticked.

All three admin accounts (`1313595031466021026`, `484654761757507584`, `1195730656043487295`) have all of this, see every lesson and breakdown, and aren't covered by the focus shield.

## Recording deterrents (and their limits)

A website can't detect screen-recording software, so the portal makes recordings traceable and awkward instead:
- a faint, drifting watermark with the member's @username, Discord ID and the date across the whole portal and the moving name tag on the video;
- videos keep playing when you switch to another tab or window (so members can take notes elsewhere); watch progress still only counts real playback, so skipping ahead in a background tab doesn't work;
- PrintScreen, Win+Shift+S and Cmd+Shift+3/4/5/6 blank the page, try to clear the clipboard, and are logged against the member (Members → Flags).

A recorder running in the background (like OBS) can still capture the screen, which is why the watermark matters. Only
DRM video (Widevine, via a host such as Mux or Bunny Stream) makes the video itself record as black.

## Videos: upload or YouTube

A lesson, part or breakdown video can be an uploaded MP4 (Admin → Upload) or a YouTube link (watch, youtu.be, shorts or live).
YouTube videos follow the same rules: no skipping ahead on the first watch, and the lesson completes when it ends.
Set YouTube videos to **Unlisted** with **Allow embedding** on. Note that anyone who gets an unlisted link can watch it on
YouTube outside the site, so uploaded MP4s (signed links that expire) are the more locked-down option.

## Journal and points

**Journal tab**: each member first creates their journal by writing their rules. The rules sit next to the entry form.
Every trade entry needs: pair, account type, session, trade date & time, contracts, outcome (TP / SL / BE), trade P&L,
trade overview, entry model (BOS, MITIGATION, Chained OBs or DIV + OB), 1–12 screenshots, and "Did you follow your rules?". It won't post without all of them.
A "No trades today" entry needs the date, session, a short overview and the rules answer (one per day).
Members can delete their own entries for 7 days. Admins can **Void** an entry (0 points) in Members → Details.

**Journal points** (v2 has no leaderboard tab; points still add up per member):

| Entry | Points |
|---|---|
| Rules followed + TP | 3 |
| Rules followed + SL or BE | 1 |
| Rules followed + no trades that day | 1 |
| Rules not followed (or voided) | 0 |

## Homework

Assign it in Admin → Homework. Tick the lectures it goes with: members see it once one of those lectures is open for
them (tick none to show everyone). Members open an assignment, hand in notes + files, and see your feedback. The Homework
tab shows a count of open assignments, and a small reminder pops up in the corner once per visit.
"Review hand-ins" on an assignment opens Admin → Hand-ins filtered to it.

## Admin: hand-ins and bulk changes

**Hand-ins**: members on the left (with how many are waiting), their hand-ins on the right. Filter by Waiting / Reviewed /
All and by Lessons / Breakdowns / Homework, or search a member. **Clear all hand-ins** deletes every member hand-in
(items you marked done are kept). All hand-ins were cleared once automatically after this update.

**Progress**: see "catching members up" above.


## Advanced lectures (inside Lectures)
Advanced lectures sit under **Lectures → Advanced**, with a Course | Advanced switch at the top of Lectures. Only
three groups can see them: members with the **Enlightened Discord role**, **moderators** (IDs in `MOD_IDS`, default
`505505326532132868`; moderators can open every one) and **admins**. Reaching the level another way doesn't open them.
The server enforces this: anyone else never receives them. Add lectures in **Admin → Advanced** (section, title, video,
summary, homework). They unlock one at a time, like breakdowns, and are grouped by section.

## Homework notifications
New homework and work that's sent back or approved show as notifications at the top of the Homework tab and as a popup
in the bottom-left corner (once per visit, until it’s handed in). The Homework tab shows a red count of homework not handed in yet. "Watch the lectures for this" opens the videos an assignment is linked to.

## Journal reviews and calendar
New journal entries are **pending** until an admin approves them in **Admin → Journal**. Only approved entries score on
the psych leaderboard. Denying needs a short note, which the member sees. Entries posted before this update count as
approved. The member's journal opens on a month calendar: green days made money, red days lost it, and clicking a day
shows its entries.

## Admins: preview as a member
The **View as** menu in the top bar (admins only) shows the site the way a member on one step sees it: Awakened,
Illuminated or Enlightened, with the same locks and blur, as a brand-new member with nothing done. The Admin tab stays. Hand-ins are off in the
preview, and your own progress is left alone. Pick **Admin view** (or "Back to admin view") to see everything again. The choice is
remembered in that browser.

## Portal background
The letter rain was removed. The portal background is now the faint chart grid and soft glows only, which is lighter on
phones and quieter behind lessons.

## Admins: going through journals by day
**Admin → Journal → By day** lists the days journal entries were uploaded (or switch to **Trade date**), with how many
are waiting. Pick a day to see everyone's entries from it, then **Walk through on a call**: one entry at a time with big
screenshots, the trade details and the member's rules next to it. Keys: ← → move, **A** approves, **D** denies (type a
short note first), **Esc** closes. Dots along the bottom show what you've approved (green) and denied (red).

## Payouts
Members add payouts on their **Profile** (payout certificate + amount + the day it was paid). An admin checks them in
**Admin → Payouts**, confirms or corrects the amount, and **Certifies** it (or denies it with a note). Certified payouts
show under **Wins** and, if the member allowed sharing, post to the Discord payout channel (`DISCORD_PAYOUT_WEBHOOK`).
There is no payout leaderboard in v2. Certified payouts can't be deleted by the member.

## Admin notifications
Admins get a bell in the top bar. It checks every 90 seconds (and whenever you come back to the tab) for new hand-ins,
journal entries, payout or funded certificates and promotion requests. New ones pop up in the top-right corner and the
bell shows how many you haven't seen; click one to jump straight to it. The panel also shows how much is waiting, and the
Hand-ins, Journal and Payouts buttons in Admin carry red counts.


## Journal points (admin picks the points)
When you approve a journal entry you choose how many points it's worth (0–3 buttons, or keys 0–3 in the by-day
walkthrough). The site suggests a number:

| Entry | Points |
|---|---|
| Live/funded, rules followed, TP | 3 |
| Live/funded, rules followed, SL or BE | 1 |
| Paper/demo, rules followed, TP | 1 |
| Paper/demo, rules followed, SL or BE | 0 |
| No-trade day, rules followed | 1 |
| Rules not followed | 0 |

The suggested numbers live in `basePoints()` in `api/_gate.js` (and `entryWorth()` in `index.html`). Entries approved
before this update keep exactly the points they already had, so nobody's leaderboard total changes.

## Journal stats
Journal → **Stats** (members see their own; admins see everyone or one student, under Admin → Journal → Stats). Filter by
this week / month / last 30 days / all time. Shows trade days vs no-trade days, how often students sit out, win rate,
P&L, rules followed, the times trades are taken (30-minute buckets), a weekday table, whether there was high-impact news
on no-trade days (and which news), and breakdowns by session, entry model and account. Admins also get a per-student table.

## No-trade days and news
No-trade entries can carry up to 12 screenshots (optional) for mark-ups and price action, and every entry asks whether
there was high-impact news that day (and which: CPI, FOMC, NFP…). Older entries without this simply show as "not said".

## Breakdowns and playback speed
Breakdown homework can be handed in without watching the video (people watch them live), and breakdown videos can be
skipped through freely. Lectures still need watching first. Every video has a speed button that cycles 1× → 1.5× → 2×
(2× is the maximum), and a **CC** button for YouTube's captions (auto-captions work). Both are remembered per browser.

## Performance
The background is lighter (no letter rain), the moving background layers are static, and the top bars no longer blur what's behind them.

## Stats tab
A **Stats** tab in the top bar puts every student's journal together: trade days vs no-trade days, when trades get taken,
weekdays, news on no-trade days, sessions, entry models and accounts. Pick a period (this week / month / last 30 days / all
time).
- **Members** switch between **Everyone** (all journals combined, with no names, notes or screenshots) and **Me**.
- **Admins** get a dropdown: everyone combined, yourself, or any one student, plus a "By student" table (click a name to
  open just that student).
Denied entries are left out. The combined numbers are cached for up to 2 minutes and refresh as soon as someone posts or an
admin reviews an entry. Days are calendar days: twelve people trading on Friday is one trading day with twelve trades. A no-trade log counts as
sitting out only if that student didn't also log a trade that day.

## The trade form (trimmed to what the big journals ask for)
A live strip across the top shows **Net P&L, R multiple, planned R and time held** as you type. The fields sit in four cards:
- **Trade:** symbol, long / short, account, date, entry time, contracts, setup (entry model), entry style (Limit, Market,
  Stop, Internal manip).
- **Result:** TP / SL / BE, net P&L, stop size. Stop size is what you'd lose if the stop got hit, always a positive number.
  A minus typed in front is read as the same size, and the server stores it as a positive number too.
- **Prices** (folded away unless used): entry, stop, target and exit price, exit time, the time zone the times are in.
- **Review:** setup grade, how you felt, mistakes, notes, screenshots, then tags, news and "did you follow your rules?".
- The session (Asia / London / NY AM / NY PM) is worked out from the entry time in New York time.

Price and dollar boxes add commas as you type (27998 becomes 27,998); the saved value is the plain number.
**R multiple:** P&L ÷ stop size when both are in; otherwise it comes from the prices. A blank P&L no longer counts as $0,
which used to show 0R ("like you didn't hit the trade"). With prices and stop size but no P&L, the strip shows an
estimated P&L (R × stop size). It also warns when the outcome and the numbers disagree.

Dropped from the form: HTF bias, bias and entry timeframes, liquidity swept, confluence, management, MAE / MFE. Old
entries keep those values, and editing an old entry doesn't erase them. The stats and the Excel export still use them where they exist.
The choice lists are in `TD` in `index.html` and in `api/member.js`; keep the two in step when you add an option.

## What works best (Stats tab)
Ranks every condition (model, session, half-hour of the day in NY time, weekday, direction, bias alignment, timeframes,
liquidity swept, confluence, grade, emotion, management, mistakes, planned R, hold time, 1st/2nd/3rd trade of the day,
instrument, account, news, rules) and common pairings (model + session, model + time…) by:
- **Win rate:** TP ÷ trades.
- **Reliable WR:** the low end of the 95% range for the true win rate (Wilson). It stops a 3-for-3 condition from outranking
  45-for-70, so it's the default ranking.
- **Avg R, profit factor and P&L.**
You can set the minimum number of trades a condition needs before it's ranked (3 / 5 / 10 / 20). Denied entries are left out.

## Excel export
Stats tab → **Export to Excel** downloads a real .xlsx built in the browser: Trades (every field, one row per trade),
No-trade days, What works (every condition), Combinations, and By student when there's more than one student. Admins export
whatever they're looking at (everyone or one student, for the chosen period) with names. Members can only export their own
journal. Screenshot links aren't included because they expire; the sheet shows how many screenshots each entry has.

## Days, W / L / no-trade
- **Days journaled / Trading days:** calendar days, across everyone in the combined view.
- **No-trade logs:** each time a student logged that they sat a day out ("No-trade days" when looking at one student).
- **W / L / No-trade:** wins, losses, break-evens and sit-outs, overall (with a bar and percentages) and for every day in
  the **By day** table (latest 10 days, "Show all" for the rest). The weekday table has the same split.
- The Excel export has a **By day** sheet with the same columns plus a total row.
- Periods: this week, this month, 30 days, 90 days, this year, all time. Everything is computed from the stored entries
  each time, so nothing is lost or rolled up, and the numbers stay right as months of data build up.
- New entries default to the last trading day: before 5am counts as the day before, and weekends go back to Friday.
  Dating a trade on a Saturday asks for confirmation first.

## Which trades the stats count
Stats (the Stats tab, Journal → Stats, and the analysis sheets in the Excel export) only count **Funded** and
**Evaluation** trades. Paper, demo and personal / live trades stay in the journal and on the leaderboard but are left out
of every stat. No-trade days always count. The export's Trades sheet still lists every trade, with a "Counted in stats"
column. To change which accounts count, edit `STAT_ACCOUNTS` in `index.html` and the matching line in
`communityStats()` in `api/member.js`.

## Screenshot viewer
Clicking any screenshot (journal entries, homework hand-ins, payout certificates, the admin walkthrough) opens it in a
viewer over the page instead of a new tab. With several files you can move between them with the arrows, ← →, the
scroll wheel or trackpad, swiping on a phone, or the thumbnails along the bottom. Click the image to zoom to full size
(click again or press Esc to zoom out), and press Esc or click outside it to close. "Open original" still opens the file
in a new tab, and Ctrl/Cmd-click does too. PDFs show an "Open PDF" button in the viewer. The code is `lightbox()` in
`index.html`.

## Who sees what in Stats
- **Students, Stats tab:** only the combined summary for everyone: days, trades, no-trade logs, W / L / no-trade with the
  bar, win rate, P&L, rules followed, avg R, profit factor, avg win and avg loss, with a period filter. No student picker,
  no "Me", no Excel. The server only sends them the fields that summary needs, anonymised.
- **Students, Journal → Stats:** their own full stats (by day, times, weekdays, news, sessions, models, accounts, What
  works best), like a personal TradeZella dashboard. Nobody can see another student's stats.
- **Admins, Stats tab:** everything: everyone combined, any single student, yourself, the By student table, all the
  breakdowns, and Export to Excel. When you preview the site "As Awakened" etc., you see the student version.

## Phones and tablets
Tested at phone (390px) and iPad (820px) widths, signed in as a member and as an admin. Nothing scrolls sideways.
- **Videos:** phones only start a YouTube video when the tap lands on YouTube's own player. If the play button doesn't
  start it, the next tap goes straight to the video ("Tap the video once more to start it"), and the site's controls
  take over once it plays. While a video plays, one tap shows the controls and the next pauses. Full screen fills the
  screen on iPhone, which can't do real full screen for a page. The player also stays usable when the phone is sideways.
- **Protections that misfired on touch:**
  - A long-press no longer counts as a right-click (no alarm, warning or flag).
  - The developer-tools size check is skipped on phones and tablets (the keyboard and pinch-zoom tripped it).
  - Opening the photo picker to add screenshots doesn't trigger the "Paused" cover.
  - The two overlays that both had `id="shield"` are now `#shield` (developer tools) and `#pshield` (focus cover).
- **Layout:**
  - The tab bar scrolls sideways with faded edges, and the current tab is kept in view.
  - The homework pop-up is a slim bar at the bottom.
  - Text boxes use 16px text so iPhones don't zoom in when you tap them.
  - Lectures and Breakdowns have an "All lessons" / "All breakdowns" button to jump to the list.
  - Journal → Stats no longer runs off the side.
  - Bigger touch targets on the video controls.
- The phone and tablet rules are in the `phones & tablets` block at the end of the main stylesheet in `index.html`.

## Approving a hand-in unlocks the next one automatically
Admin → Hand-ins → "When does the next lesson unlock?" → **After I approve**. Approving a hand-in unlocks the next lesson
or breakdown on the server straight away, with nothing to unlock by hand. A student who has the site open sees it within
about 45 seconds (or as soon as they come back to the tab), with a message like "✓ Approved: Lesson name. The next one is
unlocked." Sending a hand-in back shows them a message too. The page waits to update if they're watching a video, typing,
or uploading, so nothing they're doing is interrupted. The code is `pollUnlocks()` in `index.html`.

## Feedback for members
- **Bell (members):** members now have a bell in the top bar. It lists every approval and send-back on lectures,
  breakdowns, advanced lectures and homework (with the mentor's feedback), journal entries an admin commented on or didn't
  count, and payout certificates certified or not. Clicking an item opens that lesson, homework or journal day. The red
  number counts unread items. Reviews from before this update start as read. Admins keep their own Activity bell.
- **Profile → Feedback from your mentor:** everything above in one list, newest first, with filters (All, With comments,
  Lectures, Breakdowns, Homework, Journal).
- **Journal approvals can carry a comment:** the note box when reviewing a journal entry is now "Comment for the member
  (optional; needed to deny)". On approved entries the member sees it as "Mentor: …".
- Updates arrive on their own: hand-in reviews within about 45 seconds, journal and certificate reviews within about 2
  minutes, or straight away when the member opens the bell. The code is `fbItems()` / `paintFb()` in `index.html`.

## Sign-in on phones, and 12 attachments
- The sign-in `state` sent to Discord is now signed and valid for 15 minutes, so `/api/callback` accepts it even when the
  phone dropped the state cookie (iPhone browsers can lose cookies set on a redirect, and a double tap on Sign in
  replaced it). Both cases used to show "expired". A state this site didn't sign is still refused.
- Sign-in errors show inside the sign-in card instead of a floating message.
- On phones and tablets the Japanese wordmark sits on its own line above PROJECT instead of overlapping it.
- Hand-ins (lecture homework, homework assignments, breakdown mark-ups) take up to **20** files each (`MAX_HANDIN_FILES`); journal entries (trade and no-trade) take up to **12** screenshots
  (`MAX_FILES` in `index.html` and `api/member.js`). If a student picks more, they're told how many weren't added.

## Backups
Admin → **Backups & safety**.
- **Download backup now:** one JSON file with everything in the database (members, progress, hand-ins, journals, points,
  payouts, certificates, feedback, content, settings, snippets). Screenshots and videos stay in Blob storage; the backup
  keeps their links.
- **No automatic backups (v2):** the nightly Discord backup was removed. Download one by hand when you want a copy.
- **Restore:** pick a `.json` (from the download button) or an older `.json.gz` from the v1 Discord backup channel and type RESTORE. A backup of the site
  as it is now downloads first, so a restore can be undone.
  - **"Only add what's missing"** puts back deleted records and deleted entries inside them, e.g. one journal entry or
    one hand-in, without changing anything that exists.
  - **"Replace with the backup's version"** overwrites the records in the file.

  Keys that aren't in the file are never touched.

## Streaks, weekly recap, quiet students
- **Journaling streak:** weekdays in a row with at least one entry that wasn't denied (trade or no-trade), using New York
  dates. Today isn't missed until it's over, and weekends neither count nor break it. It shows at the top of the
  member's Journal and as 🔥 N on the leaderboard (2+ days). The logic is `streakOf()` in `api/_gate.js` and `index.html`.
- **Week in review:** a Journal sidebar card (This week / Last week) with W / L / no-trade, win rate, P&L (Funded and
  Evaluation only), rules followed, best setup, most common mistake, and one thing to focus on. Every Monday the bell
  gets "Your week in review".
- **Quiet students (admins):** Admin → Members starts with students who haven't journaled, handed in or finished a
  lecture in 3, 5, 7 or 14+ days, with what they last did. "Copy message" copies a friendly check-in DM. The admin bell
  and the Members tab show how many have been quiet for 5+ days.

## Saved feedback snippets & student report (admins)
- **Snippets:** every review box (hand-ins, journal entries, the walkthrough) has one-tap feedback lines underneath.
  Tapping one adds it to the comment. "Edit snippets" changes the list for every admin (stored in the `snippets` key).
- **Report:** Admin → Members → Report (also on the quiet list). One screen for a 1:1 call:
  - streak and last work
  - trading summary (this week / 30 / 90 days / all time)
  - this week and last week
  - course progress and hand-ins waiting
  - the last 10 journal entries, with screenshots
  - every piece of written feedback you've given them

## Wins: testimonials + payouts (with Discord feeds)
- **Wins tab:**
  - **Testimonials:** students submit a star rating, a review and an optional result line. After an admin approves it,
    it shows here with the average rating.
  - **Payouts:** a feed of certified payouts that students chose to share.
- **Admin → Testimonials:** approve, deny (with a reason the student sees) or take down. Admins can't edit what a
  student wrote. The bell and the tab show how many are waiting.
- **Discord feeds:** two Vercel settings, each the URL of a channel webhook (Channel → Edit → Integrations → Webhooks →
  New Webhook → Copy URL):
  - `DISCORD_TESTIMONIAL_WEBHOOK`: approved reviews are posted with stars, text, name and picture.
  - `DISCORD_PAYOUT_WEBHOOK`: certifying a payout posts "💸 Certified payout: $X" with the student's note and payout date.
    The certificate image is attached only if the student ticked "Include my certificate image".

  Each item posts once, @mentions are switched off, and the Testimonials screen shows whether each channel is
  connected.
- **Student consent:** when uploading a payout certificate, students choose whether to share it and whether the
  certificate picture goes to Discord (both ticked by default). Unshared payouts never leave the site's admin screens.
- **Certificate picture in Discord:** when certifying, admins see "Include their certificate picture" and can untick it
  (e.g. an account number is showing). They can't include a picture a student chose not to share. Certificates uploaded
  before students were asked can be included by ticking it. Images show inside the post; PDFs are attached as a file.
  Files over about 9.5 MB are skipped, and the amount still posts.
- **Tagging:** Admin → Testimonials → Discord feeds → "Who gets tagged" lets you pick, for reviews and payouts
  separately: Nobody, @here, @everyone, or a role (paste the role ID). The post's first line then pings them, e.g.
  "@everyone 💸 Ava just got paid $2,400". It's saved in the `feed-settings` key and applies to new posts.

## Security hardening
- **Headers (`vercel.json`), on every response:**
  - `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`: the site can't be loaded inside
    another site's frame, which stops clickjacking.
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`: still lets YouTube embeds play.
  - `Permissions-Policy` turns off camera, microphone, location, payment and USB.
  - `Access-Control-Allow-Origin` is pinned to `https://05project.com`, replacing Vercel's default `*` on static files.
    The API never sent it.
- **Rate limits** (Redis counters, `rateLimit()` in `api/_lib.js`):
  - sign-in starts: 20 per 10 minutes per IP address (then "Too many sign-in attempts")
  - upload requests: 60 per 10 minutes per member
  - member actions: 300 per 10 minutes per member

  Blocked-action flags are never limited, so they're always recorded.
- **Certificate delete:** an ID that isn't one of your own certificates returns 404. Members could only ever delete from
  their own record.
- **"Send a backup now"** is a POST.
- **Developer tools already open when the page loads:** for members on a computer, no lesson data (including video
  links) is requested at all. The block screen shows, and the page reloads once developer tools are closed. Admins
  aren't affected.
- **Already in place:**
  - the session cookie is `HttpOnly; Secure; SameSite=Lax`
  - uploads are checked on the server: PNG, JPG, WebP, GIF, HEIC and PDF only (no SVG or HTML), max 25 MB, only into
    the member's own folder
  - files are in a private Blob store, reachable only through signed links that expire after 6 hours

## Breakdowns: newest on top
The Breakdowns list shows the newest week first, and the newest breakdown first inside each week. Numbers and the
unlock order don't change: members still work through them in the order they were posted.

## Journal: edit, tags, day notes, entries list
- **Edit any entry later** (Edit button on the entry). Changing the date, result, account, rules answer or kind on an
  entry an admin already reviewed sends it back to "waiting" for review; fixing notes, screenshots or trade data
  doesn't. Edited entries show an "Edited" tag for admins.
- **Only the essentials are required:** trades need date, result (TP/SL/BE), account type and "followed my rules";
  no-trade days need date and the rules answer. Everything else (time, instrument, P&L, notes, screenshots, trade data)
  is optional. A trade with no P&L shows "—" and counts as $0.
- **Tags** (up to 8 per entry, e.g. `A+`, `london`, `revenge`) with suggestions from tags already used.
- **Day notes:** click any day on the calendar (including today, before any trade) to write a **Plan** before the
  session, a **Recap** after, and a mood. Days with notes get a small dot.
- **Entries view:** every entry in one searchable list, filterable by result, account, model and tag, with a running
  total (trades, TP %, net P&L).

## Journal: import trades from a CSV
Journal → **Import CSV**. Export the trade history from the trading platform, pick the file, check the preview, pick the
account type, and import. Each trade becomes an entry (marked "Imported") that the member can add notes and screenshots
to later. Up to 200 trades per file.
- **Tradovate** (Performance → export): read automatically, including long/short from the buy and sell times.
- **TopstepX / ProjectX, NinjaTrader, Rithmic, TradingView and most others:** columns are guessed from their names;
  anything guessed wrong can be fixed with the dropdowns. Times with a time zone are converted to the member's time.
- Negative P&L in any common form works (`-20`, `$(20.00)`, `-$20`). If the file has a fees column, fees can be taken
  off the P&L.
- Importing the same file twice skips the trades already there. Imported trades go to admins for review like any entry.
- Limit: 5,000 journal entries per member.

## Admin: daily recap (for the group calls)
Admin → Journal → **Daily recap** (the default view). Pick a trading day (it starts on today, or Friday at the weekend):
- the totals: how many students journaled, TP · SL · BE, no-trade days, net P&L, % of rules followed;
- one card per student with their plan, recap and mood for that day, then each entry (time, instrument, side, result,
  P&L, tags, notes). Click an entry, or **Walk through everyone**, to go through them full-screen on the call;
- **Haven't journaled this day:** everyone with a journal who has nothing for that day;
- **Copy summary:** a short text version to paste into Discord.

## Security alerts
Suspicious activity is listed under Admin → **Settings → Security & backups → Security alerts** (last 200 kept; v2 no longer posts them to Discord):
- dev tools opened on the site;
- 5 or more blocked actions within 10 minutes (right-click, save, view source, print, screenshot keys…);
- too many requests (300 actions in 10 minutes) or uploads (60 in 10 minutes);
- too many sign-in attempts from one IP address (20 in 10 minutes);
- a non-admin calling admin-only actions (e.g. trying to change their own role);
- a request that came from another website (blocked; see below).

One alert per person per kind every 30 minutes.

## More security (this round)
- **Cross-site requests are refused:** any POST/PUT/DELETE whose `Origin` is a different website gets 403 (and an
  alert). Requests without an `Origin` (Vercel's own callbacks) still work.
- **Size limits:** 5,000 journal entries and 3,000 day notes per member; CSV imports are written in one go.
- Edits only work on your own entries (anything else returns 404), and an edit can't change review status, points or
  who reviewed it.


## Paste screenshots instead of saving files
In the journal's screenshot box and the homework / breakdown hand-in box, members can paste instead of saving a file first:
- **TradingView "Copy chart image"** (Ctrl+Shift+S, or ⇧⌘S on a Mac), then Ctrl+V / ⌘V anywhere on the form.
- **TradingView "Copy link"** (Alt+S / ⌥S, a `tradingview.com/x/…` snapshot link): the site fetches that snapshot's
  image and adds it as a screenshot. If the link is pasted into a text box it stays there as text too.
- **Any copied screenshot** (Win+Shift+S, ⌘⇧4 with Control, Snipping Tool…).
- **Drag and drop** files onto the box.

Pasted images upload exactly like picked files (same private storage, same limits). The TradingView link lookup runs in
`api/upload.js` (`GET /api/upload?tv=<id>`), accepts only TradingView snapshot IDs and PNG images up to 10 MB, and is
limited to 40 per 10 minutes per member.

## Sunday counts as Monday
Futures open Sunday evening for Monday's session, so anything dated **Sunday** belongs to **Monday's** trading day:
journal entries, imported trades and day notes. A Sunday-dated entry is saved under Monday with a "Sunday open" tag (the
form says so when a Sunday is picked). Older Sunday entries and notes are shown under Monday when read, without changing
what's saved; a Sunday plan and a Monday plan show together. Daily recap, By day, the calendar, streaks, weekly recaps
and leaderboards all follow this. On Sunday evening the new-entry date and the admin Daily recap start on Monday.

## Arrow keys: jump 10 seconds
On any video, **→** jumps forward 10 seconds and **←** goes back 10 seconds (a "+10s" / "−10s" badge flashes on the
video). Breakdowns and lectures already completed can be jumped through freely. On a lecture's first watch, ← always works
and → only goes as far as already watched (no skipping ahead). Works in full screen too. The keys act on the video you
last clicked or the one playing, and are ignored while typing in a text box or when the image viewer or walkthrough is open.

## Share cards: results for TikTok / Instagram
**Phone vs computer:** on a phone the share card offers the 9:16 story styles below (1080×1920, Instagram and
TikTok's story size). On a computer it shows only the **PC card**: a wide 16:9 card drawn at 3840×2160 in the style of
copy-trading group cards. A header with the diamond and "Group P&L Card" / "P&L Card" plus the date; the picture
tile and name (role colour) with role; a headline figure top-right (win rate for the group, trade count for a person);
the big P&L panel with a trend arrow; and three figures along the bottom (group: record, average win : loss, trades;
person: total R, profit factor, best trade). Discord pictures are fetched at 512px for both.

**Students:** Stats → **📱 Share my P&L** (also in Journal → Stats). **Admins:** Stats → **📱 Share card**, then pick whose:
**Everyone (the Project)** (admin-only: the data behind it only loads for admins), **Me**, or any student. Each card is a
1080×1920 image for **Today**, **This week** or **This month**.
- **Everyone card:** two styles (admins pick; remembered per device):
  - **Profile** (default): The Project with the diamond as its picture, "Today's Group P&L" with a trend arrow, then win
    rate, record and average win : loss.
  - **Ledger:** the group total ("Across 4 traders · 79% win rate"), then every trader with trades, win % and P&L,
    best first. Each name is in that person's role colour.
  Same pool and numbers as Stats for that period (everyone with a journal).
- **Personal card:** two styles, picked on the card (remembered per device):
  - **Profile** (default): avatar, name in their role colour, @handle · role, then the P&L in its own panel with a trend
    arrow.
  - **Ledger:** brand + who + date, the total ("Across 2 trades"), then every trade (time, market, TP/SL, P&L) or, for a
    week or month, every day. The card sizes itself to the rows (up to 9, then "+N more").
  The number, arrow and glow are green when up and red when down. Everything sits in the middle of the image, clear of
  the bars Instagram and TikTok stories put at the top and bottom. The Discord picture is used when Discord allows it;
  otherwise the first letter of the name in their colour.
- Funded / Evaluation trades only, denied entries left out, Sunday counts as Monday.
- **Save image** shares the PNG straight to apps on a phone (Instagram, TikTok, Photos) or downloads it on a computer.
  Or tap the card to hide the buttons and take a normal screenshot; tap again to bring them back.

## Stats periods
Stats (and Journal → Stats) use one dropdown: **Today**, This week, This month, Last 30 / 60 / 90 days, Last year, All
time. Weeks start Monday, Sunday counts as Monday. The "By day" table under the totals lists P&L day by day.

## Pictures load cleanly
Just-pasted or just-picked pictures (journal screenshots, hand-ins, certificates) show straight away from the member's
own device, since the private storage only gives a viewing link once the entry is saved. A picture that still can't
be shown (e.g. an unsaved draft after a refresh) appears as a tidy picture tile, never a broken-image icon.
Screenshots, hand-in files and certificates show a soft shimmer while they load instead of an empty box or the
browser's broken-picture icon. In the screenshot viewer every picture starts loading as soon as it opens, and moving
to the next one keeps the current picture up (with a small spinner) until the next one is ready. Share cards are drawn
straight onto the page, so they appear instantly and switching style or period never flashes.

## Highlighted tabs and buttons
Every tab row and option group shows which one is selected the moment it's clicked: the main tabs, the Admin sections,
filters, views, periods and the share card's options (including places that don't redraw the whole page).

## Sign-in intro: Signature
After "Continue as …" (or straight back from Discord) the PROJECT wordmark is drawn on stroke by stroke like an ink
signature ("THE" fading in beside it), fills in, and a glowing teal line draws underneath. Then the member appears
below: their Discord picture inside a slowly turning ring in their role colour with a green check, "Welcome back,
Name" revealed left to right (name in role colour), and "VERIFIED MEMBER · ROLE". Then it dissolves into the portal
(about 3.5 seconds). If the account is still loading, the teal line gently pulses until it's ready. With reduced motion
on, it shows briefly without the animation. No Discord picture: the first letter of the name in their colour. On phones
the picture sits above the welcome line.

## Name colours and titles
Names on share cards and in the sign-in intro use Discord role colours. Staff are set by Discord user ID in
`STAFF_COLORS` / `STAFF_TITLES` in index.html (colour and title only; admin access is still `ADMIN_DISCORD_IDS`):
- `1313595031466021026`: Moderator, yellow `#F1C40F` (also an admin)
- `505505326532132868`: Moderator, yellow `#F1C40F` (not an admin)
- `484654761757507584`: Admin, red `#E74C3C`
Everyone else: Enlightened `#00C853`, Illuminated `#AA00FF`, Awakened `#3498DB` (highest level role wins), otherwise the
site's green.

## Share cards: sharp after Instagram / TikTok
Story cards stay exactly 1080×1920 and PC cards 3840×2160 (PNG), so the apps don't rescale them. The canvas draws text
at geometric precision and scales images at high quality. Glows are drawn in two soft layers, then the text again on top
with no shadow, so the edges stay sharp. A faint grain (±3/255) goes over the whole card so dark gradients and glows don't
band into steps when the apps recompress the image.

## The diamond
`diamond-gem.png` is the standalone diamond, a clean cut-out with its glow on a transparent background. It is used on
share cards (recoloured red on a red day) and anywhere the diamond appears on its own. The tab icon and phone/app icons
(`favicon.ico`, `favicon-16/32.png`, `apple-touch-icon.png`, `icon-192/512.png`) are the same diamond on the site's dark
background. The turning diamond in the sign-in scene is still `diamond.mp4`.

## Logo
- `logo-word.svg`: the full name (THE PROJECT). `logo-tp.svg`: the TP mark. Both are white vector artwork, so they stay
  sharp at any size. The site gives them the white-to-mint finish and glow.
- **Sign-in screen:** the full name with the turning diamond floating right beside it. On computers and phones, the
  logo, the tagline and the sign-in card are centred.
- **Top bar (computer and phone) and the other brand spots:** TP | full name side by side (`.lockup`).
- **Sign-in intro:** the full name draws itself on, then fills in.
- **Share cards:** the TP mark in the corner (story cards and the PC card header). The diamond stays as the group
  card's picture.
- `diamond.mp4` was re-encoded so the diamond turns in place. The bob is now a gentle CSS float that starts level with the
  logo.

## Coaching: mentor and student, every step
Everything below adds to what's stored. Journal entries, hand-ins and notes are never changed or removed by it.
- **Conversations:** every journal entry, hand-in and trading day has a two-way thread ("Talk to your mentor" /
  "Conversation"). Messages can include pictures, **voice notes** (recorded in the browser, up to 3 minutes) and a
  **mark-up**: the mentor (or student) draws on one of the student's screenshots with a pen, box or arrow in four colours.
  The drawing is saved as a see-through layer over the original. The student is notified in their bell. When a student
  writes, their mentor is notified, and it shows in the admins' bell. Every student's mentor is **Osman** by default
  (env `DEFAULT_MENTOR` changes it); an admin can pick a different mentor on the student's page. The default isn't
  written anywhere, so nothing in the `mentors` hash changes.
  - **Live:** an open conversation checks for new messages every 4 seconds (every 15 after 3 quiet minutes, paused when
    the tab is in the background), so replies show up without a refresh, for students and mentors alike. New messages
    are added at the bottom, so a voice note that's playing keeps playing. With the conversation closed, a student's
    bell picks up a mentor reply within about 45 seconds, with a "New message from your mentor" pop-up.
  - Storage: `thread:<student>:<item>` (messages), `tmeta:<student>` (one line per thread), `tunread:<reader>`.
  - Uploads go to `members/<id>/thread/` in Blob. `vercel.json` now allows the microphone on this site
    (`microphone=(self)`) for voice notes.
- **Weekly focus goal:** one goal per student per week, shown in the journal sidebar. The student or a mentor sets it.
  Once a mentor sets it, the student can't change it. Every journal entry that week asks "Did you keep your focus goal?"
  (`goalKept` on the entry). Storage: `goals:<id>` (week = the Monday).
- **Weekly scorecard + Progress (Journal → Progress):**
  - This week: rules kept %, goal kept, days journaled, P&L, win–loss, top mistake.
  - Week-by-week table for the last 8 weeks.
  - Prop accounts.
  - Every conversation.
- **Prop accounts:** name, firm, type, starting balance, profit target, max drawdown (trailing intraday, end-of-day
  trailing or static; it stops trailing at the starting balance unless unticked) and a daily loss limit. Pick the
  account on a journal entry (`acctId`) and the card shows the balance, distance to the target and room before the
  drawdown limit. Storage: `paccts:<id>`.
  - **Existing trades count.** Journal trades that aren't linked to an account count toward the account of the same type
    (Evaluation / Funded / Personal) from its **First trading day** on (empty = all of them), so a newly added account
    shows the right balance, wins and losses straight away. The card says how many it picked up. If two accounts of the
    same type could take a trade, the one that started latest gets it. Untick "Count trades already in my journal" to
    count only linked trades (`pullOld`). Nothing on the trades is changed; it's worked out when the card is drawn.
  - **Consistency rule (%)**, for evaluation and funded accounts alike: the best trading day can't be more than this
    share of the total profit. The card shows the best day as a % of profit and, if it's over, how much more profit is
    needed (without a bigger day) to meet it. "Profit target reached" only counts once the rule is met, and Triage flags
    a student who is at the target but not consistent yet.
- **Admin → Coaching (first tab):**
  - **Triage:** every student, most urgent first. It flags:
    - messages waiting for a reply
    - rules broken 2+ journaled days in a row
    - a big losing day (2× their usual losing day, or $1,000+)
    - overtrading
    - no journal for 3+ trading days
    - accounts within 25% of the drawdown limit or past it, and daily loss limit hit
    - journal entries and hand-ins waiting for review
    - no focus goal this week

    Chips open the conversation or the review. "My students" shows only the students assigned to you.
  - **Student page:** mentor assignment, focus goal (set or change), scorecard, week by week, accounts, conversations,
    course progress, their rules and latest entries (each with its conversation).
- **Discord daily recap:** add **`DISCORD_RECAP_WEBHOOK`** (a Discord channel webhook) in Vercel.
  - Weekdays around 4:30 pm New York, the second Vercel Cron posts how many students journaled, rules kept %, the group's
    funded + evaluation P&L and who kept every rule. Then it posts a warning for every student (not admins or mods)
    with at least one reason, one line each:
    `@member, you're on a warning. If you continue the lack of effort, you will be demoted. Reason why: @reason`
  - The recap's **Group P&L** is the same number as Stats → Everyone combined → Today: every journal (staff included),
    funded + evaluation trades only, denied entries left out, to the cent.
  - Never called out (daily warnings or the "not on the website" callout): roles **1569879952361529494** (Japan),
    **1570233175882338455** (Bum), **1553546449474555964** (Hustla), **1570237524784193667** (Friend), and user **533891270771343391** (`NUDGE_SKIP_USERS`, comma-separated user IDs).
  - Members with a skipped role are never warned and aren't counted as students in the recap
    (their funded/eval trades still count in Group P&L, same as Stats). Change or add roles with **`NUDGE_SKIP_ROLES`**
    (comma-separated role IDs). Roles are read from the member's last sign-in.
  - Reasons (several can show, comma-separated):
    - **lack of journals**: nothing journaled today (or no journal set up)
    - **lack of breakdown notes**: the breakdown they're on has been out 3+ days and they haven't handed in notes
    - **no response**: a mentor wrote to them over a day ago and they haven't replied
    - **inactivity**: not on the site and no work for 5+ days
  - To change the wording, add **`NUDGE_MESSAGE`** in Vercel: `@member` becomes the tag and `@reason` the reasons. Up to 20 tags per
    Discord message, so a big list goes out as a few messages.
  - It needs `CRON_SECRET`, as the backup does. "Send today's now" in Admin → Coaching posts it on demand.
  - This uses both of the free plan's cron jobs (backup + recap).

## Simpler places
- **Wins** is one page: **Payouts** (a feed of the most recent certified payouts, newest payout first), **Top earners**
  (everyone with a certified payout, ranked by all-time total) and **Reviews**. The Leaderboard tab is the psych leaderboard only.
- **Journal → Stats** for students opens with the summary. "Deeper stats" (time of day, day of week, session, setup,
  what works best) is one click away. Admins always see everything.
- Kept on purpose: the Chrome-only lock, and the dev-tools shield and alerts (lesson content stays protected).

## Sign-in intro: the lockup
After sign-in (about 4 seconds):
1. The TP mark draws itself in one stroke and fills with the mint finish.
2. It slides left as the full name wipes out beside it, then the teal line draws.
3. The member's Discord photo (spinning ring in their role colour) appears with "Welcome back, <name>" in their role
   colour and "VERIFIED MEMBER · <ROLE>".
4. The portal fades up and the lockup flies into its place in the top bar (`sigDock`), so the intro hands straight into
   the site with no cut.

The intro has the same proportions as the top-bar logo, so the landing matches exactly. "Reduce motion" skips the
movement. Markup is `#sig`/`.sig-lock`; the styles start at `.sig-lock`.

## Lesson videos
- Once a video has started, pausing it no longer darkens the frame: the paused picture shows as normal with just the
  play button over it. Before the first play the cover stays (it hides YouTube's title and branding).

## P&L only counts funded + evaluation
Paper, demo and personal/live trades stay in the journal but never count toward P&L, win rate or stats. That now
holds everywhere: Stats, the journal sidebar, the calendar (a paper-only day shows "Not counted"), the entry list summary
(it says how many trades weren't counted), Triage, the admin journal day view, the daily report and its copied summary,
the Discord recap, share cards and the leaderboards. Denied entries don't count either.

## Sign-in → top bar
The logo now lands exactly on the top bar's logo: the TP, the divider and the name ease into the bar's spacing and glow
on the way, and the flight is aimed at where the bar's logo is on every frame (checked to within a quarter of a pixel on
computer and phone).

## Not on the website yet (Discord callout)
Finds everyone in the Discord server who has one of the program roles (Awakened, Illuminated, Enlightened,
plus any in `JOIN_ROLES`; the free-content role
1546326599119671407 is never involved) but has never signed in to the website, and tags them in Discord:
`@member, you haven't joined the website yet. Sign in at <site> with Discord to start your journal and lectures.`
- Left out: admins, the moderator(s), bots, and anyone with a role in `NUDGE_SKIP_ROLES` (default: the Japan, Bum, Hustla and Friend roles) or listed in
  `NUDGE_SKIP_USERS` (default 533891270771343391).
- **Automatic:** posted with the weekday 4:30 pm recap, on Mondays by default (no extra cron job). `JOIN_CALLOUT` =
  `monday` (default) · `daily` · `off`.
- **By hand:** Admin → Coaching → "👋 In the Discord but not on the website" shows the list (read live from Discord when
  opened) and has a **Call them out now** button.
- Needs a bot so the site can read the member list:
  1. discord.com/developers/applications → your app (the one used for "Sign in with Discord") → **Bot**.
  2. Turn on **Server Members Intent** → Save. Press **Reset Token**, copy it.
  3. **OAuth2 → URL Generator**: tick **bot** (no permissions needed) → open the URL → add it to your server.
  4. Vercel → Settings → Environment Variables: `DISCORD_BOT_TOKEN` = the token. Redeploy.
- Optional: `SITE_URL` (the link in the message; defaults to your Vercel production address), `JOIN_MESSAGE`
  (`@member` = tag, `@site` = link), `JOIN_WEBHOOK` (a different channel; defaults to `DISCORD_RECAP_WEBHOOK`),
  `JOIN_ROLES` (extra role IDs, comma-separated).
- Uses `DISCORD_GUILD_ID` (already set). Nothing is stored except when the last callout went out (`join-last`).

## The day you pick is the day it counts
Journal as many entries a day as you like: every entry stays on the date picked in the form, whatever time it was
taken or logged. (An earlier rule moved trades logged at 6 pm New York or later to the next day; students already pick
the trading day for Asia trades, so that pushed some a day too far. It's gone, and every entry it moved shows on its
original day again. Nothing saved was rewritten; editing one of them keeps its review.)
- For an Asia trade, pick the trading day it belongs to (Wednesday night's Asia → Thursday). The next day's 4:30 pm
  recap includes it.
- Only a **Sunday** date still counts as Monday (the Sunday open), tagged "Sunday open".
- The journal calendar now runs **Sun · Mon · Tue · Wed · Thu · Fri · Sat**.

## Times for people outside New York (Osman: UK)
Market hours and sessions stay on New York time (that's how the futures day runs), but everyone also sees them on their
own clock, worked out from their browser's time zone, with summer/winter time handled:
- The session pill in the top bar shows **your** time (UK shows "04:34 UK"; New York shows "23:34 NY"); hover for both.
- "Discord daily recap: on, weekdays ~4:30 pm New York (21:30 UK)", the "Not on the website" box, the Asia hint
  ("6 pm New York (23:00 UK) or later") and Stats' "Most trades: … New York time (… UK)" add your own time.
- "Today" (Stats, Triage, prop accounts, the admin day view) is New York's trading day for everyone, so a UK admin after
  midnight still sees the same day as the students in America; that night's Asia trades show from the next day.
- Trades are still logged in whatever time zone the student picks under "Times are in" (UK time works as is).

## Phone fixes
- Share card: the card now fits the space under the buttons on any phone height (it used to slide up over the hint and
  buttons on shorter screens). Tapping the card for a clean screenshot still fills the screen.
- Sign-in welcome on phones: smaller avatar (56 px), name (21 px) and role line, in proportion with the logo above.

## Developer tools lock-out (and calmer flags)
- **Caught two ways**, every half second, for signed-in members on a computer (admins and phones are skipped):
  docked tools shrink the page on one side, and a `debugger;` trap that does nothing normally but freezes the page
  whenever developer tools are open, docked or in their own window.
- **What happens:** the portal is emptied straight away (lessons, videos, data removed from the page, so the Elements
  panel shows nothing worth taking), a wall says developer tools aren't allowed, and the page reloads clean once they're
  closed. While they stay open, the trap keeps freezing the page, so it can't be used.
- **Flagged and reported to admins** only when the trap confirms tools were opened (once per visit). Chrome's side panel
  can look like docked tools; that only covers the page, it's never flagged.
- **Still blocked + flagged:** F12, Ctrl/Cmd+Shift+I/J/C/K, Cmd+Option+I/J/C (tools shortcuts), Ctrl/Cmd+U (view source),
  screenshot keys.
- **No longer flagged (pointless ones):** right-click, save (Ctrl/Cmd+S), print (Ctrl/Cmd+P). Save and print are still
  stopped quietly.
- **Right-click works in text boxes** (journal, chat, forms) so spelling suggestions show; elsewhere there's simply no
  menu, with no warning.
- Honest limit: no website can stop a browser opening its own tools (the Chrome menu always can). What this does is
  make them useless on the site and tell you who tried.

## Automatic 5-minute timeout
Heavy abuse locks a member out of the whole site for 5 minutes, automatically:
- 5+ serious flags in 10 minutes (developer tools shortcuts, view source, screenshot keys, developer tools opened),
- developer tools opened twice in 30 minutes,
- 300+ requests in 10 minutes, or 60+ uploads in 10 minutes.
Right-clicks, save and print never count. Admins are never timed out.
- While timed out every request is refused (423) and the page shows "Timed out" with a countdown and the reason; it
  comes back by itself when the time's up (refreshing doesn't skip it). Staff get a "Timed out for 5 minutes" alert,
  and the member's flags show a `timeouts` count.
- Stored as `timeout:<id>` in Redis with a 5-minute expiry; nothing else about the member changes.

## Flags = real actions only (update)
- Developer tools are now caught **only** by the debugger trap, which fires only when they're really open. Window size
  is no longer used, so full-screen video, zoom, resizing and Chrome's side panel can't set anything off.
- Tools shortcuts (F12, Ctrl/Cmd+Shift+I/J/C, view source) still don't work, but pressing them is **no longer flagged**;
  only actually opening developer tools is.
- What's flagged now: **developer tools opened** (confirmed) and **screenshot keys**.
- Timeouts: developer tools opened twice in 30 minutes, or request / upload spam. Screenshots alert staff at 5 in
  10 minutes but never time anyone out. (This replaces the earlier lists above.)

## Right-click menu (no "Inspect")
Chrome's own right-click menu always includes "Inspect", so it's never shown anywhere on the site now. In text boxes
a small menu of the site's own appears instead: Cut, Copy, Paste, Select all (Paste may ask for clipboard permission
once; Ctrl/Cmd+V always works). Spelling mistakes are still underlined as you type, but Chrome's spelling suggestions
lived in its menu, so they're no longer offered on right-click. Phones are unchanged (long-press keeps working).

## Skipped roles: always on, and read live
- The Japan, Bum, Hustla and Friend roles and user 533891270771343391 are built in. `NUDGE_SKIP_ROLES` /
  `NUDGE_SKIP_USERS` now only **add** to them (before, setting either replaced the list, which could let them back in).
- With the bot set up (`DISCORD_BOT_TOKEN`), the daily recap reads everyone's roles live from Discord, so a role given
  since someone's last sign-in counts straight away, and anyone who has left the server isn't warned. Without the bot it
  uses the roles from their last sign-in.
- Sign-in diamond on iPhone: when the phone refuses to autoplay (Low Power Mode, data saver) it used to show a play
  button on the diamond. Now the diamond shows as a still picture instead and starts moving on the first tap.

## Journal notebook (from Elevare)
`api/_notebook.js`, reached through `/api/member` (no new function):
- Lecture notes: posted under each module lesson's video (stamped with the moment), stored per lesson and shown in the Journal under Lectures / Breakdowns. Free members can post under free lessons only.
- Daily Thesis (#daily-plan: game plan, check-in, streak), Hindsight markups, and the member's own categories and channels.
- Mentors reply under any entry (coaching thread item `n:<channel>.<entry>`); admins see every member's notes on a lesson.
- Export: the whole journal as one HTML file.
Admins: the "View as" switch in the top bar shows the site as Grounded (free), Awakened, Illuminated or Enlightened.
