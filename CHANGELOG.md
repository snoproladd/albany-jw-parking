# Changelog

All notable changes to this project will be documented here.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/).

## [3.36.0] — 2026-12-30

Message people straight from the Scheduler. No migration.

### Added
- **Message these people…** in the Scheduler's menu for several picked names, and
  **Message this crew…** in a location's menu. Either opens Campaign Center in a
  new tab, on Announcement, with those people selected. Nothing is sent from the
  Scheduler. Shown to people who can send campaigns, and not on a past year.
- Campaign Center reads the people from the end of the address (`#people=`),
  which the browser doesn't send to the server, then removes it.
- **Filters and sort** in the Scheduler's sidebar can be hidden to leave more room
  for the names. The button says how many filters are on, and the choice is
  remembered in that browser (`public/js/schedulerFilters.js`).

### Fixed
- **Scheduler sidebar on a short window:** the list of names was squeezed to a few
  rows. It now keeps about ten, and the whole sidebar scrolls.

## [3.35.0] — 2026-12-30

Paste a list of recipients in the Campaign Center. No migration.

### Added
- **Paste a list** (Campaign Center, step 3): paste people, one on each line, and
  see who was found before anyone is added. Reads the Scheduler's Copy Crew List
  and Copy names, "Last, First", and lines with a phone or an email. Only a
  certain match is ticked. Two people with one name, a similar name, or a name
  and phone that don't belong together are left for you to choose. Not shown for
  a Reminder. `public/js/recipientPaste.js` (reading and matching),
  `public/js/recipientPasteModal.js` (the window).
- `scripts/testRecipientPaste.js` checks the reading and matching; it needs no
  database.

### Changed
- `public/js/smartSearch.js` exports its spelling and sound helpers.

### Fixed
- **Campaign Center volunteer list:** clicking someone's name selected them and
  unselected them again; only the rest of the row worked. The name works now.

## [3.34.0] — 2026-12-30

The To-Do List. **Run `scripts/migrations/oversight_todos.sql` before
deploying.** It only adds, so the version before it keeps working.

### Added
- **To-Do List** (Tools → Department, `/oversight/tools/todos`): what a
  department's oversight has to do in a year, shared by everyone in it. Due
  dates, who is on it, running notes, done and undone, and a Mine list.
  `routes/todoRoutes.js`, `lib/todos.js`, tables `oversight_todos` and
  `oversight_todo_notes` under row-level security.
- **Dashboard card** with what is open, overdue and yours, and the next three.
- **To Lessons Learned** starts a lesson from an item. The item stays on the
  list until it is marked done, and the lesson form says so.
- **New years:** a panel offers what last year left open and what is done every
  year. Nothing comes over by itself, and past years are read-only.
- Permissions `todos.view` and `todos.manage` (both Overseer and up).

### Changed
- `docs/DEVELOPMENT.md` and the build summary describe the two app servers and
  how they are deployed.

### Fixed
- **Lessons Learned reports page:** the year list was blank, so a past year's
  report couldn't be picked. It lists the years again, and sits in the page
  header where it can be read.

## [3.33.5] — 2026-12-30

### Fixed
- **Times in notes and texts:** a suggested blackout for a time ("July 3 at 200",
  "leave by 3") never had one, and AI guessed or asked about AM and PM. The time
  is now worked out from the volunteer's words, with that day's shifts deciding
  between AM and PM (`lib/noteTimes.js`). If both fit, the time is left for the
  reviewer. The Notes Report shows it. No migration.

## [3.33.4] — 2026-12-30

### Changed
- AI requests have a time limit: notes and texts 60 seconds, tried twice, and a
  schedule analysis 3 minutes. Before, one could hang for half an hour.
- The log shows how long each AI request took and its size, never its text.

## [3.33.3] — 2026-12-29

### Fixed
- **Note analysis:** a note analyzed with Analyze All always said "Note has
  changed since this analysis was run", and one analyzed by itself was analyzed
  again on every Analyze All. The two compared notes in different ways. Notes
  analyzed one at a time before this are analyzed once more. No migration.
- The analysis shows the model that wrote it, instead of always gpt-4o.

## [3.33.2] — 2026-12-29

### Fixed
- **What would you like to do?** gave up too easily. AI now offers the closest
  page unless the request has nothing to do with the site, and questions such as
  why someone is missing from the Scheduler get steps to check. No migration.

## [3.33.1] — 2026-12-29

### Fixed
- **What would you like to do?** could say nothing fits when AI found nothing for
  a request the site knows, such as "delete a shift". The page listed for that
  phrase is now offered, with its steps, and AI is told such requests are only
  for directions. No migration.
- Its steps left out some of the guide's warnings, such as what goes with a
  deleted shift.

## [3.33.0] — 2026-12-29

"What would you like to do?" on the dashboard. No migration.

### Added
- **Dashboard box** (`dashboardAsk.js`, `lib/askSite.js`, `routes/askRoutes.js`):
  pages that fit appear while typing, without a request. Ask (or Enter) lets AI
  pick up to three and, for people with tools, writes how-to steps from the
  matching sections of `docs/AI_HELPER_GUIDE.md`. Only pages the person can open
  are offered. Questions aren't stored or logged; 20 an hour each. The demo has
  the matches only.
- `src/config/toolHelp.js`: everyday phrases and guide sections for every tool.
  Find a Tool and the site map's search use the phrases too.
- Custom messages `dashboard.ask_title` and `dashboard.ask_hint`.
- `npm run audit:routes` fails when a tool has no help entry, a guide section it
  names is gone, or the two guides differ.

### Changed
- One connection to AI for everything (`lib/aiClient.js`, was three copies). It
  also works with reasoning models (gpt-5 and later), which refuse `max_tokens`
  and `temperature`, so a deployment that is upgraded keeps working.
- Privacy page: what AI is used for.

### Fixed
- **Dates in notes and texts:** AI wasn't told the year or the convention's days
  and guessed the weekday of a date such as "July 2". It is now given the days,
  and the weekday comes from the calendar (`lib/noteDates.js`). A date that isn't
  a convention day no longer points at one.

## [3.32.0] — 2026-12-29

One copy runs the background jobs, so the app can run on two servers at once.
Nothing changes with a single copy. No migration.

### Added
- **Jobs leader** (`lib/jobsLeader.js`): each running copy tries to hold a lock
  in Valkey (`albanyjwparking:jobs-leader`, 45 s, renewed every 15 s). Only the
  holder runs the shift alert scheduler, grant expiry and the maps sync. If it
  stops, another copy takes over within 45 s; a clean shutdown hands over at
  once. A copy that cannot renew for 45 s (Valkey unreachable) stops its jobs.
  The log says `jobs leader: this copy` or `jobs leader: other copy`.
- `/health` adds the header `X-Jobs-Leader: true|false`; the body is still `OK`.

### Changed
- Grant expiry can be stopped (it returns a handle), so the jobs move cleanly
  between copies.
- Shutdown stops this copy's jobs and releases the lock before the server
  closes.

Unchanged per copy: the volunteer cache refresh, the Twilio and email
watchdogs, the rate-limit sweep.

## [3.31.3] — 2026-12-29

### Fixed
- **Login:** the Google button stayed on the page beside "Login Successful!". No
  migration.

## [3.31.2] — 2026-12-29

### Fixed
- **Notes Report:** dismissing or restoring a note from an earlier year, or saving
  an account page with the note unchanged, made it show among this year's notes.
  `volunteer_notes.updated_at` now moves only when the words change. No migration.

## [3.31.1] — 2026-12-29

### Fixed
- **One address for the live site** (`middleware/oneAddress.js`): browsers keep a
  separate sign-in for the address with and without `www`, so a link could look
  signed out. A page opened at one now goes to the same page at the site's own
  address. Forms, `/health`, Twilio's webhooks and the demo are unaffected. No
  migration.

## [3.31.0] — 2026-12-29

### Added
- **Find a tool** and the site map's search understand other words for the same
  thing ("texting" finds messages and alerts, "cars" the Parking Counter), word
  endings ("messaging" finds Messages), misspellings ("shedule") and words that
  sound alike ("sine" finds Signs). "Sign in" isn't taken for signs. The words are
  in `public/js/smartSearch.js`. No migration.

## [3.30.1] — 2026-12-29

### Fixed
- **Congregations** counted everyone on file as its volunteers, last year's and
  deleted people included. It now shows this year's (they confirmed their details,
  asked to serve or are active) beside everyone on file.
- **Volunteers Not Matched** and the dashboard's count put this year's people
  first; the dashboard counts only them. No migration.

## [3.30.0] — 2026-12-29

The tools, regrouped, and the same list everywhere. No migration.

### Changed
- **One list of tools** (`src/config/tools.js`) behind the header's Tools menu, the
  Tools page, its sidebar and the site map, which were kept by hand and had
  drifted apart. The header menu was missing seven tools.
- **New groups:** Recruiting, Volunteers, Scheduling, Messages, Convention Days,
  Signs, Reports, Department and Convention-Wide, some with sections. Maps,
  Schedules and the published Lessons Learned report are only under Resources.
- **Header menu:** opens at the group you're in, with the current tool marked.
- **Sidebar:** each group opens to its tools.
- `npm run audit:routes` fails when a tool's page doesn't exist or someone who
  sees it couldn't open it.
- README and guides brought up to date, including where the site is hosted.

### Added
- **Find a tool** on the Tools page.

### Fixed
- Garage Capacity said "Coming soon" on the Tools page.
- SMS Management was offered to people who couldn't open it.

## [3.29.0] — 2026-12-29

Fewer misspelled congregations, and none that surprise Decently, which uses the
same list. No migration.

### Changed
- While the new congregation list is waited for, people choose from every
  congregation the site knows. **Congregation not listed?** lets them type one,
  and offers known names that look or sound alike ("Skodak" finds "Schodack").
- Once the list is in, someone whose congregation isn't on it has to choose again
  at their next sign-in, even if they had checked their details.
- **Decently export** leaves out people whose congregation isn't on the list and
  names them on the page, with **Include Them Anyway**.
- When the list is made ready, volunteers' records get its capitals.

### Added
- The dashboard shows how many approved people can't go to Decently because of
  their congregation, and convention admins see how many aren't matched.
- Recruits marks people whose congregation isn't on the list.

### Fixed
- The congregation search box on My Account and sign-up could show text that
  wasn't on the list and wasn't saved. It now goes back to what is chosen.

## [3.28.2] — 2026-12-29

### Fixed
- The department menu said "Could not load departments" when the session had
  ended. It now says you're signed out, with a link to sign in, and its messages
  can be read on the dark menu. No migration.

## [3.28.1] — 2026-12-29

### Fixed
- Check Your Details and What's New were off-center on wide screens. No migration.

## [3.28.0] — 2026-12-29

People see what changed on the site. Migration `whats_new.sql` first.

### Added
- **What's New** (link in the footer, signed in): each release in plain words,
  with only what concerns the person reading.
- **Dashboard notice** after an update, until they open the page or dismiss it.
  New accounts start at the current version. Not on the demo site.
- The texts are in `src/config/whatsNew.js`: add an entry with every release
  that changes something for the people using the site.

## [3.27.0] — 2026-12-29

Every convention year starts with a new congregation list and with everyone
checking their details. Migration `details_check.sql` first.

### Added
- **Yearly details check:** at their first sign-in of the convention year,
  everyone confirms their details or changes them before using the site. A new
  sign-up counts as checked. People who answer Yes to an invitation are asked
  to do it next. Not on the demo site or for shared counting accounts.
- Recruits and Edit Volunteer show who hasn't checked, with a filter. Oversight
  can mark it for someone.
- **Congregations → Start a New List**, **Use Last Year's List** and **The List
  Is Ready**. Until a new list is ready, people type their congregation, and
  convention admins see a banner.
- **Volunteers Not Matched** on the Congregations page: who has a congregation
  that isn't attending, with the likely right one.
- **Dashboard:** people who run Decently see how many volunteers wait for
  approval and how many are ready to send.
- Tours for the dashboard and the details check; the others cover what changed.

### Changed
- Starting a convention year clears the congregation list. Nothing is deleted.
- Starting a convention year removes everyone's positions and individual
  permissions unless ticked to keep. Department admins no longer start ticked.
  Convention admins stay convention admins.

### Fixed
- Edit Volunteer hid the "not approved" panel after picking a volunteer from
  the list.

## [3.26.1] — 2026-12-29

### Fixed
- Congregation names are limited to 50 characters, which is what the database
  holds. A longer one is now marked in the preview of an upload; before, it
  would have stopped the whole upload. No migration.

## [3.26.0] — 2026-12-29

The list of congregations people choose from can be managed on the site.
Migration `congregations_manage.sql` first.

### Added
- **Congregations** (Tools → Administration, convention admins only): add, edit,
  attending or not, delete, and download the list.
- **Upload a CSV**, with a preview of what is new, already there or has a problem.
  Nothing is saved until confirmed; an upload never renames or deletes.
- Correcting a name also corrects it on the records of the volunteers who have it.
- Permission `convention.manageCongregations`.

### Changed
- Pages offer only the congregations attending. Someone whose own is no longer
  offered still sees it.

### Fixed
- Edit Volunteer showed the visiting city, state and language blank, so saving
  that section could clear them.

## [3.25.2] — 2026-12-29

Getting old values back on My Account and Edit Volunteer. No migration.

### Added
- **CANCEL** next to a section's SAVE puts back what it showed before.
- An email or phone that has changed shows **Was: …** under it, with **Put back**.
- **Undo** after Finalize Changes saves the earlier values again, until the page
  is left.
- Edit Volunteer asks before saving a section with an emptied email or phone.

### Fixed
- **Finalize Changes** on My Account sent a second, empty save, whose "saved"
  message could cover up a refusal from the real one.

## [3.25.1] — 2026-12-29

Contact details are checked when they change, not only when an account is made.
No migration.

### Changed
- **My Account:** a phone number or email someone else has is refused, by the
  server as well as the page. A **new email** is confirmed from a link sent to
  it; the old one stays until then, and gets a notice after.
- **Editing a volunteer (oversight):** an email in use is refused. For a phone
  number in use, an alert says whose it is, and a second click saves it.
- **Create Volunteer:** **Create New Anyway** no longer goes past a matching
  email, only a matching name or phone number.
- Phone numbers are compared by their digits everywhere.
- `scripts/checkDuplicateContacts.sql` lists what is shared today (read-only).

### Fixed
- Saving Contact on the oversight edit page marked the person as unable to
  receive texts, which stopped their shift reminders, and cleared their
  WhatsApp ID. Saving Contact on My Account cleared the WhatsApp ID too.
- My Account's "phone number already in use" message never appeared.
- **Create New Anyway** could ask a second time.

## [3.25.0] — 2026-12-29

Sign in with Google, for everyone. Migration `google_accounts.sql` first. Off
until `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` are set.

### Added
- **Sign in with Google** on the sign-in page, **Sign up with Google** on the
  sign-up page, and Google as a choice on the set-password page.
- **My Account → Google Sign-In:** connect any Google account, disconnect it, or
  turn off the password. The password keeps working until it's turned off.
- An address that Google doesn't run itself is confirmed by an emailed link the
  first time. An address nobody here uses asks before starting a registration.
- Emails when Google is connected or disconnected, or a password is turned off;
  their wording is in Department Settings → Messaging.

### Changed
- Privacy page: added Google, and corrected where the site is hosted.

### Fixed
- Signing in to a locked account showed a server error instead of saying so.

## [3.24.1] — 2026-12-29

Development copies: safe mode, and no Azure needed. The live site works as
before. No migration.

### Added
- **Safe mode** (`lib/outbound.js`): unless the app runs as production, texts and
  emails go only to the people in `DEV_ALLOWED_RECIPIENTS`, and nothing is
  uploaded to SharePoint. The startup log says SAFE MODE or LIVE.
- `npm run dev:storage`: local file storage (Azurite), with the app's containers.
- `npm run check:env`: which settings `.env` has, names only.

### Changed
- `npm run dev` no longer needs `AZURE_KEY_VAULT_URL`, and refuses to run as
  production.
- A development copy's links in emails and texts point to itself, not to the
  live site.
- `docs/DEVELOPMENT.md` and `docs/BACKUP.md` describe the self-hosted database.

## [3.24.0] — 2026-12-29

Clearer role standards on Department Settings → Roles. No migration.

### Changed
- The ways-in editor says in words **who may serve**, updated as you change it.
- A way in that leaves out the yearly level is marked in yellow. Saving
  changed standards with one, or with no ways in at all, asks first (Save
  anyway is allowed).
- **Department standards:** Save works only when there is something to save,
  the section header shows **Unsaved changes**, and leaving the page with
  unsaved changes asks first.
- **A role's own standards** are marked "Own — replaces the department's" in
  the roles list and spelled out in words. The role form says they replace the
  department's, and its button is now **Save role and its standards**.
- Closing a way in is **Close** (was Done, which looked like a save).

### Fixed
- Sign-up said "Email is valid and available" for an email that already had
  an unfinished registration; it now says "Email is valid".

## [3.23.0] — 2026-12-29

Safer account setup and password links. No migration, no new dependencies.

### Changed
- **Create Volunteer and the Decently import** no longer set a temporary
  password: people set their own from a link. Create Volunteer has a ticked
  **Email them a link to set their password** box. New accounts can still be
  scheduled right away.
- **Set-password links work for 7 days** after they were last sent. One that
  still works is sent again rather than replaced. A new email address or phone
  number cancels the link sent to the old one.
- An expired, used or replaced link shows a page with a way to get a new one
  (it was a 404).
- Signing up with an email that already has a registration now emails a link to
  that address.
- The number of links that can be requested without signing in is limited.

### Added
- Custom messages on Department Settings → Messaging: the welcome and
  set-your-password messages (**Account messages**) and the pages around them
  (**Account pages**).
- `docs/AI_HELPER_GUIDE.md` kept in step with the Oversight Guide.

### Removed
- Temporary passwords set by oversight. Anyone still using one is emailed a
  link to set their own.

## [3.22.0] — 2026-12-20

Self-host independence: the app no longer needs Key Vault, Azure blob storage
or Azure deploys. With none of the new settings, it behaves exactly as 3.21.1.
No migration, no new dependencies.

### Changed
- **Key Vault is optional** (`src/config/azureConfig.js`). With
  `AZURE_KEY_VAULT_URL` unset or empty, every setting comes from the
  environment and the log says `Key Vault disabled - using environment only`.
  The Key Vault client is only created when a URL is set.
- **Blob storage by connection string** (`lib/blobStorage.js`). New
  `BLOB_CONNECTION_STRING` (Azurite or any account) takes precedence over
  `SIGN_PHOTOS_STORAGE_ACCOUNT`. One shared `getBlobService()` replaces the
  five copies of the client setup (sign photos, published files, lessons
  learned, maps files, Decently files).
- **Builds go to GitHub Container Registry** (`.github/workflows/main.yml`):
  `ghcr.io/snoproladd/albanyjwparking`, signed in with `GITHUB_TOKEN`. The
  Azure login, registry and App Service deploy steps are gone.

### Added
- **`deploy/deploy.sh`** for the server: deploys one tag, waits for `/health`
  and rolls back to the previous tag automatically if it fails.
- `docs/DEVELOPMENT.md`: deploying on the server, running without Key Vault,
  blob storage without Azure.

### Fixed
- A push to `testing` deployed to production. Now `testing` builds only
  `test-*` images and `main` only `prod-*`; nothing deploys by itself.

## [3.21.1] — 2026-12-04

Current year on the Notes Report and the dashboard. No migration.

### Changed
- **Notes Report** and the dashboard's Notes card show only this convention
  year: intake notes written or changed, texts received and actions created
  since the year started. Older ones stay saved but out of view; each year
  starts empty. The page has no year (`?year=` is dropped).
- Notes Report: the first tab reads **All** with "N notes · M texts", as on
  the dashboard card.

### Fixed
- Dashboard Reports card used the computer's calendar year (so 2026 between
  the rollover and New Year); it now uses the active convention year.
- Reports → Garage Capacity listed the current year's days whatever year was
  picked; it now follows the year picker (`GET /api/counts/days?year=`).

## [3.21.0] — 2026-12-04

Tours refreshed site-wide. No migration.

### Added
- **Recruits tour** (`public/js/tours/recruitsTour.js`): the steps and step
  bar, step 1 review, step 5 confirm, Confirmed (Remove for the year),
  Declined by you (Re-invite), the sign-up link, the Decently buttons,
  Volunteer Services' card and the Decently history. Steps appear only for
  the parts on the page; first-visit prompt as on other pages.
- Department Settings tour: the Department, Setup and Messaging tabs; role
  order (drag within a tier) and Not needed; a role's own standards replace
  the department's; a way in with no standing asks for none.

### Changed
- Decently Export and Import pages and tours: in years with Recruits they
  describe what happens then — the export holds the requests you approved
  and moves them to step 3; the import moves people to step 5 or marks them
  not approved, and makes nobody active. Earlier years keep the old wording.
- Reports tour names all seven reports; Volunteer Account Oversight tour
  says confirming on Recruits makes people active.

### Fixed
- Sign Map tour: the location list step never showed (it looked for an old
  class name).

## [3.20.1] — 2026-12-04

Backups that include every department. Scripts and docs only; no app change.

### Added
- `scripts/backupLive.ps1`: a complete `.bacpac` of the live database. It
  copies the database on Azure, turns row-level security off on the copy
  only, checks the copy's row counts match with and without it, exports the
  copy to `C:\SqlBackups\backups`, drops the copy (also after a failed
  step) and keeps the newest 5 backups. An export of the live database
  itself misses every department's rows, because row-level security hides
  them from the export session.
- `docs/BACKUP.md`: making a backup and restoring one (row-level security
  back on after an import).

### Changed
- `docs/DEVELOPMENT.md` (Local SQL Server): the export step points to the
  backup script; turn row-level security back on after importing one.

## [3.20.0] — 2026-12-04

Recruitment check in Campaign Center. No migration.

### Added
- Campaign Center: while the year has no recruitment campaign, **Send** on a
  new invitation that asks for a reply, with **Recruitment campaign**
  unticked, asks "Is this your <year> recruitment?" — **Yes** ticks the box
  and sends, **No** sends as a regular invitation (not asked again until the
  page is reloaded), **Cancel** sends nothing. The checkbox itself is
  unchanged.
- Custom message `campaigns.recruitment_check` (Department Settings →
  Messaging, group "Campaign Center") with `{year}`.
- Campaign Center tour and Oversight Guide mention the check.

## [3.19.0] — 2026-12-04

CSRF protection on every write. No migration.

### Added
- **CSRF token on every page:** `index.js` gives each GET a token
  (`res.locals.csrfToken`); the shared header passes it to the new
  `public/js/csrfFetch.js`, which adds `X-CSRF-Token` to the page's own
  POST / PUT / PATCH / DELETE requests that don't send one already.
- `scripts/auditRoutes.js --strict` also fails on a write route without
  `csrfProtection` (signature-checked Twilio webhooks excepted);
  `docs/ROUTE_AUDIT.md` lists them.

### Changed
- `csrfProtection` added to the 37 write routes that lacked it: capacity
  alerts, constraint suggestion delete, counts (heartbeat, submit, manual
  submit, location delete), lesson photo upload, note analysis, notes report
  actions, schedule analysis and rules, conflict-grid delete, scheduler
  column preferences, campaign name suggestion, bug report, tour dismissal
  and sign-out. The counts heartbeat sent while leaving the page carries the
  token in its body.
- Twilio webhooks `/webhook/sms/incoming` and `/webhook/sms/status` refuse
  every request in production when no Twilio auth token is configured
  (they skipped the signature check).

### Removed
- `POST /api/admin/check-duplicates` (nothing called it; the create flow
  checks duplicates itself).

## [3.18.2] — 2026-12-04

Wording only. No migration.

### Fixed
- Shift Alerts page and tour pointed to **Crews & Roles** (its old address
  opens Department Settings, not the Crews tab) and to Department Settings
  → **Messages**. Both now say and link **Department Settings → Crews** and
  **Department Settings → Messaging**. Oversight Guide uses the tab's name,
  **Messaging**.

## [3.18.1] — 2026-12-04

Clean-up after 3.18.0. No migration.

### Changed
- Scheduler: a past year's day no longer shows **Undo** / **Redo** (nothing
  can change there; the server already refused the writes).

### Removed
- Unused stylesheet rules `.year-picker-select` and `.loc-year-picker-select`
  (the old year pickers were replaced by the shared picker in 3.18.0).

## [3.18.0] — 2026-12-04

Past years after the rollover. Migration `volunteer_year_crews` (run before
deploying).

### Added
- **One year picker** on Timelines, Locations & Tasks, Rendezvous Points,
  Shift Alerts, Reports, Attendance Report, the Scheduler and the Invitation
  Tracker (`views/partials/yearPicker.ejs`, `public/js/yearPicker.js`). It
  lists only convention years that exist and appears once there is more than
  one; picking a year reloads the page with `?year=` (the current year drops
  it). A closed year opens read-only as before.
- **Crews per year:** `volunteer_year_crews` (volunteer, year, crew,
  department; row-level security). The rollover now saves the closing
  year's crews there (step 1b; the summary says how many). Crews themselves
  still carry over unchanged.
- **Scheduler for a closed year:** the day list, grid and pool are that
  year's. The pool is everyone active in the department that year, with that
  year's crews and the positions they held then
  (`getSchedulerVolunteersForYear`, `GET /api/scheduler/volunteers?year=`).
  No dragging, no Publish, no standards, and the right-click menu leaves out
  Remove, Move to, duty and blackouts.

### Changed
- **Reports** charts follow the page's year; they used the computer's
  calendar year, so between the rollover and New Year they showed the
  closed year.
- Demographics: ages are counted as of the year's first convention day (today
  only if the year has no days yet), so people don't age during years they
  sat out. A closed year counts the people active that year.
- Crew staffing for a closed year counts that year's crew members who were
  active that year; crews that are inactive now still show if they had
  members or shifts that year.
- **Invitation Tracker** shows only the year's campaigns, invitations and
  days (it showed every year's invitations); `getInvitationsForTracker({ year })`.
- **Timelines** for a closed year: seats of roles that were hidden or
  retired since show the role's name instead of "Retired role"
  (`getCrewRoles({ year })`).
- Attendance Report and Shift Alerts read `?year=`.
- The Timelines and Locations & Tasks year pickers no longer offer years
  that don't exist (they listed next year and two years back).

### Fixed
- Closed years: a seat's duty (`PATCH /api/scheduler/slots/:id/duty`) is now
  refused on the server like the Scheduler's other writes.

## [3.17.0] — 2026-12-04

Decently files kept with each run. Migration `decently_run_files` (run
before deploying); new private blob container `decently-files` (create it
before deploying).

### Added
- Every Decently **export** keeps the exact CSV that was downloaded, and
  every **import** keeps the file as uploaded, in Azure Blob Storage
  (private container `decently-files`, `[demo/]<department>/<year>/<run
  id>-<export|import>.csv`; outside production the name starts with `dev/`,
  so local and rehearsal runs never overwrite live files). Recruits → Decently history → a run → **Download
  original** (`GET /api/recruits/decently-runs/:runId/file`, `decently.run`,
  the department's own runs only; streamed through the app, never a public
  link). Download CSV (rebuilt from the log) stays.
- `decently_runs.blob_name`, `file_bytes`, `file_removed_at`.

### Changed
- **Retention:** when a rollover closes a year, that year's Decently files
  are deleted and the people in its runs (`decently_run_people`) removed;
  the runs and their counts stay (history says the names were removed).
  Runs after the rollover transaction and never blocks it.
- The import page now sends the file itself with its rows; that request may
  be up to 2 MB (was the 100 KB default).

## [3.16.5] — 2026-12-04

Recruits page layout and the last approval check. No migration.

### Changed
- Recruits: every list is an accordion item with a count; lists that need
  action (step 1 and step 5 for the department, steps 2–4 for Volunteer
  Services) start open, and what you open or close stays that way while
  you work (this browser tab).
- Department lists in step order: Step 2 · With Volunteer Services, Step 3 ·
  Waiting on the congregation, Step 4 · Approved by the volunteer's
  congregation (through the Decently app), Step 5 · Ready to confirm, then
  Confirmed, **Not approved by the congregation**, **Not approved by
  Volunteer Services** (Send again), **Declined by you** (Re-invite) and Said
  No. Steps 3 and 4 used to share one list, and both kinds of "not
  approved" another.
- A **step bar** at the top of each card: one chip per step with its count
  (short names, full name on hover), highlighted where people wait on you;
  click a chip to open that list. Steps 1–5 always show, even when empty;
  the side lists show only when someone is in them. Steps that aren't
  yours show a lock and say whose they are on hover: for a department,
  steps 2–4 (view only; open to someone who is also Volunteer Services);
  for Volunteer Services, steps 1, 5 and Confirmed, with every
  department's totals (`getRequestStatusCounts`).
- Wording: the Volunteer Services note now reads "Approve here, or let the
  volunteer's congregation approve through the Decently app — either way
  the request moves the same."

### Added
- Volunteer Services, step 4: **Approve** on someone who doesn't meet the
  requirements, or has no standing set, takes a second click ("… — approve
  anyway?"). Approve all that meet requirements is unchanged.

## [3.16.4] — 2026-12-04

Recruits and invitation-answer fixes found in rehearsal. No migration.

### Fixed
- Recruits: Approve, Deny, Confirm and the other request buttons failed
  with "invalid or expired" — the page was missing its security token
  (`<meta name="csrf-token">`), so every action was refused since 3.15.0.
- Recruits: the detail line showed the answer that opened a request
  ("answered Maybe") even after the person changed it; it now shows the
  answer as it is.
- Changing an answer on an invitation no longer reopens a request the
  department declined at the last step; only **Re-invite** does (someone
  who only said No still reopens with a Yes or Maybe).
- Invitation answer page: an answer sent from a page opened before the
  answer changed elsewhere (another tab or device) no longer overwrites the
  newer answer — the page shows the current answer with a note instead
  (`seen_response`). Going Back to the page loads it fresh instead of
  showing buttons stuck on "Saving…".

### Added
- Recruits → Confirmed: **Remove for the year** (two clicks) — inactive for
  the year, moved to Declined (Re-invite brings them back); and a **Now
  says No / Maybe** flag when a confirmed person changes their answer.
- Custom message **Answer changed in another window**
  (`invite.answer_changed`, group *Invitation page*).

## [3.16.3] — 2026-12-04

Roles are put in order by dragging. No migration.

### Changed
- Department Settings → Roles: the **Order** column and the Order box in
  the Add / Edit Role form are gone. Drag a role by its handle (or focus
  the handle and use the up and down arrow keys) to move it among the roles
  of its own tier; the order saves at once (`POST /api/crew-roles/order`,
  `department.manage`). A new role, or one moved to another tier, goes
  after the others of its tier.

## [3.16.2] — 2026-12-04

Roles before the 2027 rollover. Migration `crew_role_not_needed` (run
before deploying); one-off scripts `scripts/setRoleDefaultCountOne.sql`,
`scripts/clearParkingRoles.sql`.

### Changed
- **The app sets up no roles.** A new crew starts with none (it used to copy
  the first crew's roles, or get Lead / Assistant / Volunteer); each
  department adds its own on Department Settings → Roles.
- **Default count 1.** New roles start at 1 (form and database default);
  `setRoleDefaultCountOne.sql` set every existing role to 1.
- **New locations** get seats for the department-wide roles too, not only
  the crew's own.
- **Rollover:** a new year's locations copy seats only for roles still in
  use (retired or deleted roles don't carry over).
- Roles tab: the role counts on the section headers line up; the roles
  tables scroll inside their own box, and the Standards column wraps.
- Roles tab: a crew's section no longer repeats the department-wide roles'
  table — a closed **Department-wide roles on this crew** list (Role ·
  Duties · Not needed) keeps their per-crew duties text.
- Seats stay hand-entered per location in Timelines: nothing fills them in
  across locations.

### Added
- **Not needed:** a crew can switch off a department-wide role it doesn't
  use (`crew_role_overrides.not_needed`; `PUT
  /api/crew-roles/:id/overrides/:categoryId` takes `notNeeded`). Timelines
  doesn't offer it for that crew's locations, new locations don't get its
  seats, and it isn't the crew's default role for its tier. Seats it
  already has stay until removed in Timelines; the row shows how many.
- A crew's duties text left blank on a row kept only for "Not needed" uses
  the role's own duties (Scheduler).

## [3.16.1] — 2026-12-03

Crews and roles move into Department Settings. No migration.

### Changed
- **Department Settings → Crews** (new tab): the crew list, Add / Edit
  Crew and Schedule Access, moved from the Crews page
  (`views/partials/crewsPanel.ejs`, `crewsModals.ejs`,
  `public/js/crewsEditor.js`, split out of `timelines.js`). The old address
  `/oversight/tools/timelines/event-types` redirects here (with `?roles=` to
  the Roles tab). Tools card, Tools menu, Timelines' Manage Crews and the
  site map point here.
- **Department Settings → Roles** is one accordion: the department's
  standards, then department-wide roles and **every** crew (crews with no
  roles yet are listed too). Roles are added and edited in place, standards
  included (`views/partials/rolesPanel.ejs`, `public/js/crewRoles.js`); the
  roles box is gone. A crew row's Roles button and the Scheduler's Roles
  links open that crew's section.
- Crews and roles need **`department.manage`** (was `eventTypes.manage`;
  that key is no longer used by any route and will be retired).
- Tours: a **Department Settings** tour (tabs, crews, roles) replaces the
  Crews tour.

## [3.16.0] — 2026-12-03

Role standards: who may serve in each role (TODO #9, last part). Migration:
`scripts/migrations/role_standards.sql` (run before deploying). Nothing is
seeded: each department enters its standards on Department Settings → Roles.

### Added
- **Department Settings → Roles** (`department.manage`): the department's
  **standards** and each role's. Standards are **ways in**: each way in is a
  set of conditions that must all hold (brother or sister, minimum and
  maximum age on the first convention day, any one of the listed
  assignments, minimum stamina, and a yearly level kept by Volunteer
  Services), and a person qualifies through any one way in. Every role uses
  the department's standards unless its **Use department standards** switch
  is turned off and it is given its own. Roles open in the same roles box as
  on Crews & Roles (`views/partials/crewRolesModal.ejs`), which links here.
  Retired roles aren't listed on the tab.
- **Roles box**: retired roles are hidden behind **Show retired roles**;
  shown, they can be ticked and removed with **Delete checked** (two clicks).
  Only retired roles not used in the active year or later can go: one used
  in past years is kept for them (`crew_roles.deleted_at`) and leaves every
  list, one never used is removed (`POST /api/crew-roles/delete`,
  `eventTypes.manage`).
- **Recruits**: each request is flagged against the role standards — the
  roles the person fits, or what they miss — with an **Under 18** note.
  Flags only: the app tells nobody, the department does. Volunteer Services
  records each person's yearly level (or a Decently file's optional
  `Standing` column does; a file showing someone not approved clears it), and
  step 4 gets **Approve all that meet requirements** (people with no level
  set are left out).
- **Scheduler**: dropping someone on a seat whose role standards they don't
  meet opens a box with no Place Anyway — **Put in <role>** (an empty seat
  here of a role they fit), **Add a role** (Department Settings → Roles) or
  **Return to Pool**. The server refuses the seat too (`role_standards`).
  Schedule Analysis reports people already seated in such a role as a
  **Role Requirement** finding.

### Fixed
- Recruits: Volunteer Services' lists and the unassigned pool are read
  across departments, as intended (3.15.0 read them in the department's
  scope, so Volunteer Services saw only its own requests and other
  departments' members looked unassigned).

## [3.15.0] — 2026-12-03

Recruits: yearly requests to serve, department by department (TODO #9,
second part). Migration: `scripts/migrations/volunteer_requests.sql` (run
before deploying; needs `account_switches.sql`). Applies from the year in
the `recruits.first_year` convention setting (2027); earlier years keep the
previous Decently behaviour.

### Added
- **Requests** (`volunteer_requests`): one per person, department and year.
  A person serves in a department for a year only when the department
  **confirms** their request after the department and convention reviews.
  Requests come from a Yes or Maybe to a recruitment campaign, a sign-up, a
  re-invite or "Ask to join". Maybes can't be confirmed until they say Yes.
- **Recruits** page (Tools → Recruits & Decently):
  - department view (`department.approveVolunteers`): approve or decline who
    asked (Approve all), confirm or decline who came back approved
    (Confirm all), send again, re-invite, the department's sign-up link, and
    the Decently export and import;
  - Volunteer Services view (`departments.approveVolunteers`): every
    department's requests waiting on the convention, with a department menu
    for people several departments asked for, and the unassigned pool
    (show only);
  - a "waiting on you" badge on the Tools card.
- **Sign-up**: `/join/<department>` links, a required "Which department
  invited you?" step after email and password, and "Ask to join" for people
  already signed in. In request years a new sign-up no longer joins Parking
  automatically.
- **Decently log** (`decently_runs`, `decently_run_people`): every export and
  import with who ran it, the file, counts and each person's result; history
  with search, CSV download and an export-against-import comparison.
- **Campaign Center**: non-recruitment campaigns leave out inactive volunteers
  unless **Include inactive volunteers** is ticked; anyone declined for the
  year is on no list.
- Permissions `department.approveVolunteers` (given to positions with
  `department.manage`) and `departments.approveVolunteers` (Volunteer
  Services; given with `departments.runDecentlyForAll`).

### Changed
- In request years the Decently export sends the requests the department
  approved, and the import answers requests instead of activating anyone;
  a Maybe turning to Yes no longer activates anyone either.

## [3.14.0] — 2026-12-03

Accounts (TODO #9, first part) and the phone-sharing consent message
(TODO #10). Migration: `scripts/migrations/account_switches.sql` (run before
deploying). Recruitment by department, the pool and approvals follow in 3.14.1.

### Added
- **Standard accounts can be turned off** (System Variables → **Accounts**,
  convention-wide, `convention.manageDays`; `PUT /api/convention-settings/accounts`).
  New table `convention_settings`; `accounts.basic_enabled` is seeded **0**
  (off). Off: Create Profile shows one plain **Create account** card (no
  Standard / Enhanced wording, also in the sign-up's "Is this you?" box), `/nonProfile` and
  `/submit-nonProfileInfo` send people to `/email-pass`, and Continue
  Registration offers only the upgrade. The routes stay, so it can be turned
  back on.
- **Scheduling needs an Enhanced account** (Department Settings → Messaging →
  Scheduling; `departments.schedule_requires_account`, on for Parking). On:
  people with a Standard account show greyed out in the Scheduler pool with a
  **NO PASSWORD** badge and can't be placed (single drops, group drops, Move
  to); the server refuses the seat too (`no_account`). People already placed
  get a **Standard Account** finding in Schedule Analysis.
- **Finish your account from an invitation**: someone with a Standard account
  who answers **Yes or Maybe** while Standard accounts are off is taken
  straight to a **Finish Your Account** page (a one-time set-password link,
  `/reset-password/:hash?finish=1`). The answer is saved first. The invitation
  page keeps a **Set my password** step until they do
  (`POST /invite/respond/:token/account`).
- **Accounts to upgrade** card on the home page (`volunteers.view`): the
  department's people with a Standard account who are active this year or
  said Yes or Maybe to this year's recruitment, with **Send link**
  (`volunteers.sendSignInLinks`) to email and/or text them the
  finish-your-account page (`GET /api/accounts-to-upgrade`,
  `POST /api/accounts-to-upgrade/:volunteerId/send`).
- **Phone-sharing consent message** (`lib/accountMessages.js`): once per
  person per convention year, the first time they finish registering or set
  their first password, answer Yes to an invitation, or are on a published
  schedule. Skipped when they already answered the sharing question this
  year (`volunteer_in.share_phone_answered_at`, now stamped by registration
  and My Account). New table `phone_consent_messages` keeps it to once a year.
- New message group **Account messages** (Department Settings → Messaging):
  phone sharing (text and email, plus the email subject) and finish your
  account (text and email, plus the subject). New Scheduler callout **Needs an
  Enhanced account**.

### Fixed
- Setting a password from a `/upgrade` or reset link now makes the account an
  Enhanced one (`accountType = 'registered'`). Before, someone who upgraded
  that way kept `non-registered` and sign-in never found them.
  `account_switches.sql` fixes the people already stuck (10 live): every
  account with a password is marked `registered`, so they can sign in with
  the password they set.

## [3.13.0] — 2026-12-03

Scheduler multi-select (TODO #2, was #14): move several people at once.
No migration, no new routes.

### Added
- **Picking people** (`public/js/schedulerSelection.js`): Ctrl/Cmd+click
  toggles a name, Shift+click picks a range (pool: the names shown; grid:
  the same shift block), and the pool's **Select** button turns on a tick-box
  mode with **Select all shown** / **Clear**. Pool and placed names are
  separate selections; Escape or a day change clears.
- **Group drag**: dragging any picked name moves the group (the dragged name
  shows "N people"). On a seat they fill that role's empty seats at that
  location first — a box asks **who takes each lead / assistant seat** when
  there are more people than seats — then the location's other empty member
  seats; anyone left over stays put, with a summary note. Placed groups move
  to the new location or, dropped on the pool, go back to it.
- The crew, role and conflict boxes offer **Do the same for the next N**
  during a group placement.
- **Group menu** (right-click a picked name): Return all to pool, Highlight
  on Grid, Copy names, Text / Email their schedules, Add to crew
  (`POST /api/crews/batch/:crewId`), Clear selection.
- **Undo / redo of a group action in one step** (`schedulerHistory.js`
  `beginBatch()` / `endBatch()`); a batch that partly fails to undo keeps the
  rest on the stack.
- Scheduler tour: a multi-select step.

### Changed
- `schedulerDomActions.js`: the drop pipeline is an awaitable
  `placeOnSeat()` (the `scheduler:slotAssigned` event still uses it), plus
  `unplacePill()` and `noteCrewAdded()`. `schedulerDraggable.js`:
  `setGroupDragHandlers()`, `putPillInSeat()`.

## [3.12.3] — 2026-12-02

Photo uploads work again. No migration.

### Fixed
- **Photo uploads lost the department** (Lessons Learned photos, sign
  photos, meet-up point photos). multer reads the upload from a stream and
  hands on without the request context, so the route ran with no department
  (and on the demo site, against the real database): the lesson, sign
  location or meet-up point wasn't found and Lessons Learned answered 404.
  New `rebindRequestContext` (`middleware/demoContext.js`) puts the context
  back right after each multer `.single()`.
- Lessons Learned said nothing when a photo wasn't saved: the upload now
  reports the server's reason ("Photo not uploaded: …"), and the server says
  "Lesson not found", "Only image files can be attached", etc.

## [3.12.2] — 2026-12-02

Lessons Learned asks in its own dialog (part of TODO #16). No migration.

### Changed
- **Publish selected**, **Un-publish** and **Delete photo** confirm in a
  dialog on the page (`#ll-confirm-modal`, `confirmDialog()` in
  `public/js/lessonsLearned.js`) instead of the browser's confirm box. Cancel
  has the focus; Delete photo has a red button. Deleting a lesson keeps its
  own dialog.

## [3.12.1] — 2026-12-02

Highlights you can see, and a tidier Department Settings. No migration.

### Changed
- **Highlights** (shared by Schedule Analysis' Fix links, the Scheduler's
  back-to-back count and the name menu's **Highlight on Grid**;
  `public/js/fixHandoff.js`): a **spotlight** — a ring that starts large,
  shrinks onto the first target and fades, dimming the rest of the screen
  for a moment (`.fix-spotlight`; off with reduced motion). Inner scrolling
  boxes (a busy shift's seat list) scroll to the target too.
- Scheduler: a pill's highlight is drawn inside it (the seat clipped the
  outline, so the back-to-back button seemed to do nothing), and the
  person's shift blocks are outlined too.
- Scheduler day banner: the back-to-back count steps through people — each
  click goes to the next ("Name · 2 of 10"), with ‹ › to go back and forth
  (`highlightVolunteer()` in `schedulerChains.js`).
- **Highlight on Grid** (name menu) uses the same highlight instead of the
  old block flash.
- **Department Settings** has three tabs, in the address (`#department`,
  `#setup`, `#messaging`): **Department** (name, icon, description; Save
  department), **Setup** (the cards) and **Messaging** — a note that these
  are the department's defaults which crews can override in Crew Messages,
  then accordions: **Scheduling** (combine window and back-to-back gap; Save
  scheduling, `PUT /api/department/scheduling`) and one per message group,
  each marked **Crews can override** or **Department only** with how many
  messages are reworded (`customMessagesEditor.js` `mount(…, { accordion:
  true })`).
- The message group "Scheduler" is now "Scheduler callouts".

## [3.12.0] — 2026-12-02

Back-to-back shifts in the Scheduler (TODO #1, was #6): see at a glance who
goes straight from one shift to another, and who is on duty too long without
a break.

**Upgrading:** run `scripts/migrations/back_to_back_shifts.sql` (both
schemas) **before deploying**. Then set Security's long-stretch limit (Crews
→ edit → Scheduler) if its shifts run long on purpose (0 = no limit).

### Added
- **Back-to-back** (Department Settings → **Back-to-back gap**, default 15
  minutes, 0–60; `departments.back_to_back_gap_minutes`): two of a person's
  shifts on one day that don't overlap, the second starting within the gap
  of the first's end. At a different location or crew, both pills get a
  purple **back-to-back** badge (running figure; the tooltip names the other
  shift, its time and the minutes between).
- **Stays on**: the same crew and location with no gap — a faint **link**
  badge only (the person simply carries on).
- **Long stretch** (Crews → edit → **Scheduler** → **Long-stretch warning**,
  default 6 hours, 0 = no limit; `scheduler_categories.long_stretch_hours`):
  a run of two or more touching, back-to-back or overlapping shifts longer
  than the limit gets an orange **hourglass** badge. A run mixing crews
  uses the highest limit; any crew with no limit in the run means none.
- Dropping someone into a back-to-back shift or a long stretch shows a short
  note at the bottom of the screen. The drop is never blocked.
- Day banner: **N back-to-back · M long stretches** (people); click to
  highlight their pills.
- Schedule Analysis: **Back-to-Back** (low) and **Long Stretch** (medium)
  findings, with **Fix in Scheduler** (the person's shifts highlighted) and
  Remove buttons. The schedule hash now includes locations and these
  settings, so the first analysis after the upgrade (or after changing a
  setting) runs again.
- Messages (Department Settings → Messages, group **Scheduler**):
  `scheduler.back_to_back`, `scheduler.stays_on`, `scheduler.long_stretch`
  — the badge tooltips and drop notes (TODO #29).
- Scheduler tour: a back-to-back step.

### Changed
- `getSchedulerData()` locations carry `locationId` (`locations_tasks.id`);
  shift blocks get `data-location-id`.
- The rules live in `public/js/shiftChains.js` (no DOM), shared by the
  Scheduler (`public/js/schedulerChains.js`) and `lib/scheduleAnalyzer.js`
  (`getPlacementsForChains()` in `lib/dbSync.js`).

## [3.11.1] — 2026-12-02

Tell volunteers about phone sharing when they sign up (3.11.0's setting
was only in My Account).

### Added
- Registration (contact step): **Share my phone number with the volunteers
  on the shifts next to mine**, ticked by default, with a short explanation;
  saved through `POST /submit-volunteerInfo` → `updateDraftNamePhone()`
  (`sharePhoneWithNeighbours`).
- Privacy Policy (section 3) and Terms ("Messages from us"): volunteers on
  neighbouring shifts may see your name and, if you allow it, your phone;
  leads' phones are always shown to their crew.

No migration.

## [3.11.0] — 2026-12-02

Who works with you, before you and after you on your schedules (TODO #5,
the pages half), and a privacy setting for sharing your phone with them.

**Upgrading:** run `scripts/migrations/schedule_neighbour_contacts.sql`
(both schemas) **before deploying**. Then turn the new switch on for the
crews that should show neighbours (Crews → Texts and schedules).

### Added
- Per crew: **Neighbouring shifts' contacts on schedules**
  (`scheduler_categories.page_neighbour_contacts`, off by default). Under
  each of the crew's shifts the dashboard (and its day switcher), My
  Schedule, oversight's Volunteer Schedule and the schedule text / email
  (**Send**) list **Before you** (the shift at the same location, same crew,
  same day, ending as this one starts), **With you** (the others on this
  shift at the location; leaders keep their own rows) and **After you**; with
  nobody before or after, the first / last-shift line. The published PDF is
  unchanged (leaders' phones only).
- My Account: **Share my phone number with the volunteers on the shifts
  next to mine** (`volunteer_in.share_phone_with_neighbours`, on by
  default). Off: neighbours see the name only — on schedules and in 3.10.0's
  "who you relieve / who relieves you" text lines. Lead and assistant seats
  always show their phone.
- Custom messages, group **Schedule pages**: `page.with`, `page.before`,
  `page.after` (headings), `page.first_shift`, `page.last_shift` (lines);
  per crew or department, on Department Settings → Messages and Crew
  Messages.
- `lib/scheduleNeighbours.js` (`neighbourGroups()`, `neighbourGroupLines()`);
  `lib/dbSync.js` `getNeighbourContacts()`.

### Changed
- Crews edit form: "Reminder texts" is now **Texts and schedules**, with the
  new switch.
- `getVolunteerShiftsForDay()` / `getVolunteerScheduleReport()` return
  `neighbours` per seat; `updateUserContact()` takes
  `sharePhoneWithNeighbours`.
- Tours: Crews, My Account, Volunteer Schedule.

## [3.10.1] — 2026-12-02

### Fixed
- The deploy's strict route audit (`scripts/auditRoutes.js --strict`)
  failed on 3.10.0: the three message routes (`/oversight/tools/crew-messages`,
  `PUT /api/custom-messages`, `POST /api/custom-messages/clear`) passed
  their permission keys to `requirePermission()` as constants, which the
  audit can't read, so it listed them as custom gates. The keys are now
  written out. No change in who can open them. 3.10.0 was never deployed;
  its `crew_shift_texts.sql` migration is all 3.10.1 needs.

## [3.10.0] — 2026-12-02

Shift texts for hand-offs (TODO #3, #4, the texts half of #5) and the first
customizable messages (TODO #29: no hard-coded messages). Security can now
get an end-of-shift text with where to hand off and to whom.

**Upgrading:** run `scripts/migrations/crew_shift_texts.sql` (both schemas)
**before deploying**. Then turn on what each crew needs on Crews & Roles —
nothing changes for volunteers until you do, except as noted below.

### Added
- **End-of-shift reminder** per crew (Crews & Roles → Reminder texts; off
  by default): texted N minutes before the shift ends (default 10, 1–60).
  It gives the next shift's meet-up point at the location (the hand-off)
  and who relieves you; with nobody after you, the last-shift line ("return
  radios and equipment…"). Not sent to someone who also works the next
  shift at the same location. Logged as **Shift end** in the Send Log.
- **Neighbouring shifts' contacts in texts** per crew (off by default): the
  15-minute text lists who you relieve (or the first-shift line when nobody
  works the location before you); the end text lists who relieves you.
  Neighbouring = same location, same crew, same day, times matching
  exactly.
- **Meet-up point in texts** per crew (on by default, as before): turns the
  meet-up details in the 15-minute and end-of-shift texts on or off.
- **Custom messages** (`custom_messages`, `lib/customMessages.js`): the
  15-minute texts (single, combined opening, combined per-shift block, who
  you relieve, first shift) and the end-of-shift texts (text, who relieves
  you, last shift) can be reworded per department (**Department Settings →
  Messages**) and per crew (new **Crew Messages** page, Tools → Scheduling),
  with placeholders, a live preview and Clear (back to the department's
  wording, then the built-in). Built-in texts use `{siteName}`.
- Permissions (scope_all | scope_own . area . action):
  `departments_own.messages.manage` (given to holders of
  `department.manage`), `crews_all.messages.manage` (given to holders of
  `eventTypes.manage`), `crews_own.messages.manage` (crews you hold a
  lead-tier seat on this year, or every crew with a department admin
  position; given to nobody), `departments_all.messages.manage` (convention
  level, no page yet).
- `routes/customMessagesRoutes.js`: `GET /oversight/tools/crew-messages`,
  `PUT /api/custom-messages`, `POST /api/custom-messages/clear`.
- `lib/dbSync.js`: `getShiftEndCandidates()`, `getCustomMessages()`,
  `saveCustomMessage()`, `clearCustomMessage()`, `getOwnedCrewIds()`;
  crews read and save the reminder settings.
- `lib/alertScheduler.js`: `buildT15Message()`, `buildShiftEndMessage()`,
  `dueShiftEndRows()`, `sendShiftEndRows()`.
- `scripts/testSmsFormat.js`: who-you-relieve, first-shift and
  end-of-shift cases.

### Changed
- The 15-minute texts are built from the custom messages; with nothing
  customized they read exactly as before.
- Shift Alerts: a T-15 Rolling schedule no longer shows a message box (its
  wording never applied; it is now on Department Settings → Messages and
  Crew Messages). A line under the title points to the crew settings and
  the message pages.
- `buildCombinedT15Message()` and `sendT15Groups()` take the department's
  custom messages first.
- Tours: Crews (edit form) and Shift Alerts mention the new settings.

## [3.9.0] — 2026-12-02

Combined 15-minute reminders (TODO #23): a volunteer whose shifts start
close together gets one text listing them all instead of several texts
minutes apart.

**Upgrading:** run `scripts/migrations/t15_combine_minutes.sql` (both
schemas) **before deploying** — Department Settings reads and saves the new
column. (The alert scheduler alone would fall back to 30 minutes.)

### Added
- `departments.t15_combine_minutes INT NOT NULL DEFAULT 30` (0–60, check
  `CK_<schema>_departments_t15_combine`), set on Department Settings as
  **Combine 15-minute reminders**. `PUT /api/department` takes an optional
  `t15CombineMinutes`.
- `lib/dbSync.js`: `getT15CombineMinutes()` (never throws; 30 on a failed
  read), `isValidT15CombineMinutes()`, `T15_COMBINE_DEFAULT_MINUTES`,
  `T15_COMBINE_MAX_MINUTES`; `updateDepartmentBasics()` saves
  `t15CombineMinutes` when given.
- `lib/alertScheduler.js`: `groupT15Rows()`, `sendT15Groups()`,
  `buildCombinedT15Message()`.
- `scripts/testSmsFormat.js`: single and combined T-15 cases.

### Changed
- T-15 rolling reminders: when a volunteer's crew shift is due, their other
  crew shifts starting within the department's window (from the first
  one's start) go in the same text, sent 15 minutes before the first. Each
  shift is listed with its time, crew, role, code, duty, leads and meet-up
  (a shift with no meet-up names its location). Each shift is logged with
  that text's Twilio SID, so it gets no second reminder, and each code
  checks in only its own shift (the reply handler is unchanged). 0 minutes
  combines only shifts starting at the same time — including two seats on
  one shift, which used to get two identical texts. Meetings still get
  their own text. A single shift's text is unchanged.
- The alert tick passes its department to `tick()` to read the setting.
- `scripts/testSmsFormat.js` exits by itself when done (still run it with
  `node --env-file=.env`).
- Shift Alerts' placeholder help mentions combined T-15 texts.

## [3.8.2] — 2026-12-02

Clean-up after crew roles (3.4.0) and crews by data (3.3.0): the old seat
and crew columns are gone. Deleting a convention day no longer fails.

**Upgrading — order matters (unlike earlier releases):**
1. `scripts/checkLegacyColumns.sql` (read-only) — expect check 7 to FAIL
   until step 2 (`shift_slot_assignments.slot_type` is NOT NULL).
2. `scripts/migrations/legacy_columns_prepare.sql` — **before deploying**.
   3.8.1 keeps working after it.
3. Deploy 3.8.2.
4. `scripts/migrations/drop_legacy_seat_columns.sql` — **after deploying**
   (3.8.1 still writes the columns, so never before).

### Removed
- Columns, in both schemas: `shifts.has_keyman`, `has_keyman_asst`,
  `volunteer_need`; `schedule_assignments.vol_min`, `volunteer_need`,
  `vol_max`; `shift_slot_assignments.slot_type`;
  `schedule_publish_snapshots.slot_type`; `volunteer_in.crew_lots_garages`,
  `crew_signs`, `crew_security`, `crew_dropoff_pickup`,
  `crew_mobile_support`, `crew_desk`. Seats come only from
  `shift_role_slots` / `role_id`; crews only from `volunteer_crews`.
- `lib/dbSync.js`: `legacySlotTypeSql()`, `tierFromSlotTypeSql()`,
  `syncLegacyFromRoleSlotsSql()`. Saving a seat (`saveSlotAssignment`,
  `POST /api/scheduler/slots`) needs `role_id`; the pre-3.4.0 `slot_type`
  path is gone, and so is `lowerSeat.slotType` in the role box's refusal.
- Shift create / update no longer take `volunteer_need` (no editor since
  3.4.0); the Timelines shift card's old "N needed" line is gone.
- The Scheduler's `data-slot-type` seat attribute and its fallback lookup.
- `scripts/checkCrewRoles.sql` (compared the old columns with the roles).

### Changed
- `shift_slot_assignments.role_id` is NOT NULL, and `uq_ssa_role_slot` is
  no longer filtered — scripts that write seats no longer need
  `SET QUOTED_IDENTIFIER ON` for it.
- Reports: the coverage summary's "needed" and the crew staffing chart's
  **Need** add up the role seats' Target (leaders included), as the old
  columns did. Meeting locations have no role seats, so their old numbers
  no longer count.
- Publishing compares a person's seats by role. If the last snapshot has
  no roles at all (saved before 3.4.0, before the prepare step), it
  compares by shift and location only instead of re-notifying everyone.
  The prepare step gives old snapshots their role (the shift's crew role of
  the old seat type).
- Schedule Analysis: role counts are `min_count` / `target_count` /
  `max_count` (were named `vol_min` / `vol_ideal` / `vol_max`); the AI
  prompt no longer names Keyman.
- The Scheduler's displaced-people report names the role a person left
  (`fromRole`) instead of the old seat type.
- `shiftCrewSize()` (`public/js/schedulerTimeUtils.js`) sums the
  locations' role counts (`'min' | 'target' | 'max'`).
- `scripts/seedDemo.js` seeds role seats straight from its roster numbers
  and now gives every demo location an **Assistant** seat as well as a
  Lead; it no longer writes the crew columns.
- `crew_roles.sql` and `volunteer_crews.sql` skip their steps that read the
  old columns once those are gone (still safe to re-run).

### Fixed
- **Deleting a convention day failed** when Schedule Analysis had findings
  for it (and could fail on publish history, volunteers' blackouts for the
  day, AI blackout suggestions or campaigns). Deleting a day, session or
  shift now runs in one transaction and also clears those (shift-level:
  findings naming the shift). Campaigns are kept and unlinked from the
  day / shift. A day with **parking counts** is refused with a message
  ("This day has N parking counts…") and nothing is deleted.
  (`deleteShiftsSql()`, `DayDeleteError`; `DELETE
  /oversight/tools/timelines/days/:id` answers 409 `day_has_counts`.)

### Added
- `scripts/checkLegacyColumns.sql` — read-only check before the drop
  (seats without a role, snapshot fill, counts that would be lost, crew
  flags vs memberships, dependent objects, NOT NULL columns).
- `scripts/migrations/legacy_columns_prepare.sql`,
  `scripts/migrations/drop_legacy_seat_columns.sql` (see Upgrading).

## [3.8.1] — 2026-12-01

Demo seed brought up to date. No migration needed to deploy; an optional
demo clean-up migration is included.

### Fixed
- **`scripts/seedDemo.js` could not connect to a local SQL Server**
  (self-signed certificate): it now reads `SQL_PORT`, `SQL_INSTANCE`,
  `SQL_ENCRYPT` and `SQL_TRUST_SERVER_CERT` the way `lib/sql.js` does, and
  names the server and database it seeds.

### Changed
- `seedDemo.js` no longer uses event types or `shifts.department` /
  `event_type_id`: each shift is inserted with its crew (`category_id`,
  from its crew key, or its old event type when the key is blank) or as a
  meeting (`is_meeting`), as the app saves shifts. `demo.event_types` is
  emptied while it still exists (a later migration can drop it and the two
  old shift columns).
- New step 8c: Parking's crew icons and the department icon on the demo
  where none is set (skipped before `crew_icons.sql`).
- A check at the end prints days, sessions, shifts with / without a crew,
  meetings, locations, role seats, volunteers, crew memberships and
  positions held. Logins are listed by position.
- New migration `scripts/migrations/demo_drop_event_types.sql` (demo
  schema only, optional): drops `demo.event_types`,
  `demo.event_view_sensitivity` and `demo.shifts.department` /
  `event_type_id`, which nothing uses any more.

## [3.8.0] — 2026-12-01

Department Settings. **Migration:** run
`scripts/migrations/department_settings.sql` (local, then production)
before deploying — after `crew_icons.sql` (3.7.0).

### Added
- **Department Settings** page (Tools → Administration,
  `/oversight/tools/department`; `routes/departmentSettingsRoutes.js`,
  `views/authentication_and_accounts/departmentSettings.ejs`,
  `public/js/departmentSettings.js`, `public/styles/departmentSettings.css`):
  - **This department** — name, description and header icon, saved with
    `PUT /api/department`, with a preview of the header.
  - **Setup** — a card per setup page the person may open, with counts
    (`getDepartmentSetupSummary()`): Crews & Roles, Positions, Layers of
    Oversight, Locations & Tasks, Schedule Rules, Shift Alerts, Capacity
    Alerts. Cards with nothing set up say **Not set up yet**.
- New permission **`department.manage`** (Admin tier, Department
  administration). The migration gives it to every position (and
  individual grant) holding `eventTypes.manage`.

### Changed
- The department's name in the switcher now comes from the database
  through the same five-minute cache as its icon (`getDepartmentDisplay()`),
  so a rename reaches everyone within five minutes (the saver at once).
- The 3.7.0 department icon row on the Crews page is replaced by a link to
  Department Settings; `PUT /api/department/icon` is removed (use
  `PUT /api/department`).
- A failed department read (database down, migration not run) is logged
  once per minute instead of on every page, and the header keeps the car.

## [3.7.0] — 2026-12-01

Crew and department icons (TODO #24). **Migration:** run
`scripts/migrations/crew_icons.sql` (local, then production) before
deploying.

### Added
- **Crew icons**: the crew form on the Crews page has an **Icon** picker —
  about 160 Font Awesome icons in groups (Parking and vehicles, Directions
  and signs, People and help, Safety and security, Desk, counting and
  admin, Places and things, Shapes) with search and **No icon**
  (`public/js/iconPicker.js`, `public/styles/iconPicker.css`). The Crews
  list has an Icon column.
- Crew icons show before the crew's name in the Scheduler (column headers,
  column buttons, Crew Legend), crew chips (My Account, dashboard, My
  Schedule), Crew Assignments column headers, the Schedule Report's crew
  headings, My Schedule's crew badges and the dashboard's shifts. A chip
  with an icon shows the icon in the crew colour instead of the dot.
- **Department icon**: a row on the Crews page sets the department's icon,
  shown in the site header for everyone signed in to the department
  (`PUT /api/department/icon`, `eventTypes.manage`; read through a
  five-minute cache in `getDepartmentIcon()`). No icon, and signed-out
  pages, keep the car. It moves to a Department Settings page later.
- Parking's defaults (set by the migration, both schemas): department
  `fa-car-side`; L&G `fa-square-parking`, Signs `fa-sign-hanging`, Security
  `fa-shield-halved`, D/P `fa-person-walking-luggage`, MS `fa-van-shuttle`,
  Desk `fa-circle-info`, Count `fa-calculator`, Support `fa-hands-helping`.

### Changed
- `lib/dbSync.js`: `getSchedulerCategories`, `getActiveCrews`,
  `getVolunteerCrews`, the Schedule Report, My Schedule and dashboard shift
  queries carry the crew's icon; `createSchedulerCategory` /
  `updateSchedulerCategory` save it; new `normalizeIconName`,
  `getDepartmentIcon`, `setDepartmentIcon`.
- Crews tour, Oversight Guide (Crews), `DATABASE.md` and the migrations
  README describe icons.

## [3.6.1] — 2026-12-01

No database migration.

### Fixed
- **Notes Report times showed hours ahead** (the same bug 3.5.1 fixed for
  Schedule Analysis): note dismissed / read times, action created / solution
  found / completed times, note analysis times, inbound text received times
  and AI blackout suggestion times are saved in UTC but were sent without a
  "Z", so the browser read them as local time. `lib/dbSync.js` now sends
  them as UTC (`CONVERT(…, 127) + 'Z'`); no other code changes.

## [3.6.0] — 2026-12-01

Scheduler navigation (TODO #22): right-click menus and prompts that send you
where a problem is fixed. No database migration.

### Added
- **Shift menu** (right-click a shift): **Edit Shift in Timelines** and
  **Edit Seats in Timelines** open Timelines in a new tab at the day, with
  the shift's session open, the shift highlighted and its form (or the
  location's seats form) open (`?goto=shift|seats&shiftId=&saId=`, handled
  in `timelinesFix.js`); **<Crew> Roles** opens the Crews page with that
  crew's Roles box open (`?roles=<id>`, `crewRoles.js`); **Copy Crew List**
  (one line per person: role, name, phone — for a group text, an email to
  the lead or a sign-in sheet).
- **Crew menu** (right-click a crew column header): Crew Roles, **Who Is on
  This Crew** (Crew Assignments filtered to the crew, `?crew=<id>`,
  `crewMatrix.js`), Shift Alerts, Hide This Column.
- **Name menu**: **Open Their Schedule**, **Text / Email Their Schedule…**
  (replaces the disabled "Message Volunteer").
- **Prompts**: the day banner shows **N findings from the last analysis**
  (linked to the Conflict Grid); filtering the pool to a crew nobody is on
  says so with a link to Crew Assignments; the "no scheduler data" state
  links to that day in Timelines.
- `public/js/schedulerNav.js` (links, permission checks, send schedule,
  toast, prompts). Links only show with the permission the page needs.

### Fixed
- **View / Edit Volunteer** in the Scheduler opened the volunteer search
  instead of that person (`/editVolunteer/:id`).

## [3.5.1] — 2026-12-01

No database migration.

### Fixed
- **Schedule Analysis showed the run time (and acknowledged times) hours
  ahead**, labelled with your own time zone. The times are saved in UTC but
  were sent without a "Z", so the browser read them as local time.
  `getLatestScheduleViolationRun()` now sends them as UTC (`…Z`), and they
  show in your own time.
- **Analyze all notes skipped saving suggested blackouts.** The batch route
  (`POST /api/notes/analyze/batch`) used an undefined `volunteerId` when the
  AI suggested blackout times, so the volunteer was counted as failed after
  the analysis was already saved, and their suggestions were lost (a later
  batch skips them because their note counts as analyzed). Fixed; re-run
  **Analyze** on those people one by one to get their suggestions.
- **Analyze All said nothing.** Its result only went into the button's
  tooltip, so a run with nothing to analyze, a failed run and a successful
  one all looked the same. A short message next to the button now says what
  happened ("Nothing to analyze — every note is up to date.", "Analyzed 5
  notes.", "Analyzed 4 of 5 — 1 failed", or why it didn't run), and the list
  reloads after a run that analyzed something.

## [3.5.0] — 2026-12-01

Schedule Analysis findings link to where they can be fixed (TODO #27, the
first piece of #22 Scheduler navigation).

### Upgrading
- Run `scripts/migrations/schedule_violation_links.sql` **before deploying**
  (local, then production). It adds `schedule_violations.schedule_assignment_id`
  and `.role_id`.

### Added
- **Fix in Scheduler** on every rule finding (Conflict Grid → Schedule
  Analysis). Opens the Scheduler in a new tab at the finding's day and
  highlights what it is about: the location's (empty) seats of the role for
  Missing Lead and Understaffed, or the person's name on the finding's
  shift(s) for overlaps, blackouts, overloads and Role Requirement.
- **Change numbers in Timelines** on Missing Lead and Understaffed: opens
  the day with the shift's session open, the shift and location highlighted,
  and an **Edit seats** button for that location's seats by role.
- **Banner** on the page it opens: the finding's type and text, what to do
  there, the AI suggestion if any, a note when the person or location has
  moved or its crew column is hidden, and buttons to the other page.
- `public/js/fixHandoff.js` (shared: links, hand-over, banner, highlight),
  `public/js/schedulerFix.js`, `public/js/timelinesFix.js`,
  `public/styles/fixHandoff.css`. The Scheduler now announces
  `scheduler:dayReady` when a day has finished loading.

- **Schedule Analysis: Bad Shift Times and Duplicate Location** (high), with
  **Fix in Timelines**. A shift that ends at or before it starts draws as a
  collapsed block whose seats can't be reached; a location attached to a
  shift twice draws both copies on top of each other, so one person can be
  placed in both (found on Saturday Signs · Morning). `getShiftSetupProblemsForYear()`
  in dbSync; the migration widens the type check.
- **Easier drops in the Scheduler.** A seat now takes the drop when the
  mouse pointer is over it (it went by the centre of the dragged name, which
  is held by its left edge and is wider than a seat). The seat that will
  take the drop lights up and grows a little; over a taken seat, the empty
  seat of the same role the name will go to lights up instead. (The old
  hover highlight was never shown: the library's class name didn't match the
  stylesheet.)
- **Compact drag over the grid.** A dragged name shrinks to a seat-sized
  chip with the person's initials, centred on the pointer, with the full
  name in a small label under it, so it no longer covers the seats being
  aimed at. Over the pool it is the full card again.

### Changed
- Schedule Analysis saves the location and crew role of Missing Lead,
  Understaffed and Role Requirement findings (`insertScheduleViolation`,
  `getLatestScheduleViolationRun`, `getRoleRequirementGapsForYear`).
- **Timelines refuses a shift that doesn't end after it starts** ("Shifts
  can't run past midnight — split it into two shifts"), on create and edit.
- **A location can be on a shift only once.** Adding it again is refused
  ("That location is already on this shift."); Copy Day copies a location
  attached twice on the source shift once.

### Fixed
- Highlighting a finding in the Scheduler scrolled the whole page, which put
  drag-and-drop out of line with the pointer until the window was resized.
  Only the grid area scrolls now.

### Privacy
- The page address carries ids only. The finding's text (which can name
  people) goes to the new tab through browser storage under a one-time key,
  is deleted as soon as it is read, and unread hand-overs are cleared after
  an hour.

## [3.4.0] — 2026-12-01

Crew roles: every seat on a shift location belongs to one of the crew's
roles, instead of one of three fixed slot types (Keyman / Keyman Asst /
Volunteer). Departments name their own roles, set who may fill them, and
set Min / Target / Max per role at each location. Schedules, texts,
reminders and Schedule Analysis follow the roles.

### Upgrading
- Run `scripts/migrations/crew_roles.sql` **before deploying** (local, then
  production), and **once more right after deploying** — a seat saved by
  3.3 code in between gets its role then. Check with
  `scripts/checkCrewRoles.sql` (read-only; expect 0 failures).
- The migration seeds each crew's roles from today's setup (Parking:
  Keyman `K` — needs `shifts.lead`, Keyman Asst `KA`, Volunteer `V`; demo:
  Lead `L`, Assistant `A`, Volunteer `V`), fills role seats from the old
  Keyman switches and volunteer numbers (same seats as before), points
  every placed person at their role, and widens Schedule Analysis's type
  check.
- Because the new unique index on seats is filtered, any script that writes
  `shift_slot_assignments` must run with `SET QUOTED_IDENTIFIER ON`.
- Re-run `crew_roles.sql` after a demo reseed only if `seedDemo.js` reports
  shifts without a crew.

### Added
- **Crew roles** (`crew_roles`, `crew_role_overrides`, `shift_role_slots`;
  `shift_slot_assignments.role_id` / `.duty`;
  `schedule_publish_snapshots.role_id`; all under `rls_department`). A role
  has a name, short label, tier (lead / assistant / member), duties, colour,
  default count, and an optional requirement — a permission **or** a
  position. Roles belong to a crew or to the whole department (a crew can
  override a department role's duties).
- **Roles panel** on Timelines → Crews (`public/js/crewRoles.js`;
  `GET/POST /api/crew-roles`, `PUT /api/crew-roles/:id`,
  `PUT /api/crew-roles/:id/overrides/:categoryId`, `eventTypes.manage`).
- **Seats by role** in Timelines → Assign Location: Min / Target / Max per
  role (replaces the shift's Keyman / Keyman Asst switches and the location's
  volunteer numbers). Shift cards summarise them, e.g. "K 1 · KA 1 · V 2/4/6".
  Copy Day copies each location's roles.
- **Scheduler by role**: seats are grouped and labelled by role (short
  label, role colour). Dropping someone who doesn't meet a role's requirement
  opens a box with **Return to Pool**, **Place as** a lower role, or **Give**
  them a qualifying position (`positions.assign`) — enforced on the server,
  no "place anyway". Right-click: **Move to** another role, **Set Duty**.
  Duties stay with the person through moves, undo and redo.
- **`lib/crewRoleText.js`**: one place for how roles read in texts and
  emails. Lead and assistant seats are always tagged; a member seat only
  when its location has more than one member role. Duties follow the tag.
- **Shift alert placeholders** `{role}` (" as Keyman"), `{roleName}`,
  `{duty}` and `{leads}` (the location's lead(s) with phone, T-15 only). The
  default templates use `{role}`; the T-15 default adds `{duty}{leads}`.
- **Schedule Analysis** types **Missing Lead** (a lead role below its Min,
  high) and **Role Requirement** (someone seated in a role they don't
  qualify for, with Remove from Shift). Understaffed is now per role
  ("short of Wand: 1 of 2").

### Changed
- **Schedule Report (and PDF), Volunteer Schedule / My Schedule and the
  dashboard** show each person's role and duty, and list every lead and
  assistant at the location as contacts, labelled with their role (was one
  KM and one KA). Volunteer Schedule labels the badge "Your Role" ("Role"
  when a scheduler views someone else's).
- **Publish texts and emails** tag roles and duties through
  `crewRoleText.js`; differential publish always notifies anyone in a lead
  or assistant seat, and a role change counts as a change (compared by
  role; the first publish after the upgrade compares by the old slot type,
  so it doesn't re-notify everyone). Email wording: "The schedule has been
  updated" (was "The parking schedule").
- **Send schedule** text and email tag the role and duty.
- **Scheduler names** read "Last, First" and sort by last name.
- `shifts.lead` now reads "Can be placed in a crew role that requires it".
- Tours (Scheduler, Timelines, Schedule Report, Volunteer Schedule) name
  roles from the department's own setup instead of "Keyman".
- `scripts/seedDemo.js` links seeded shifts to their crew, gives crews
  without roles Lead / Assistant / Volunteer, and gives each location a Lead
  seat plus member seats.

### Fixed
- Schedule Report: the Keyman row was styled as a Keyman Assistant row.
- Dashboard shift list escapes names and labels when it redraws for another
  day.

### Kept for one release
- `shifts.has_keyman` / `has_keyman_asst`, `schedule_assignments.vol_*` and
  `shift_slot_assignments.slot_type` are still written, in step with the
  roles, so 3.3 code keeps working during the deploy. They and
  `volunteer_in.crew_*` are dropped in a 3.4.x clean-up.

## [3.3.2] — 2026-12-01

No database migration.

### Changed
- **Dashboard weather comes through the server** and follows the convention
  venue. New `GET /api/dashboard/weather` (`lib/weather.js`,
  `getActiveConventionVenue()` in `lib/dbSync.js`) finds the active year's
  venue (System Variables city / state / ZIP) with Open-Meteo's geocoding,
  fetches the forecast in the venue's time zone and keeps it for 30 minutes,
  so page loads share one request. If Open-Meteo is down (as on 12/1, HTTP
  503), the last forecast is shown for up to 6 hours with an "Updated *time*"
  line, then "Weather unavailable". No venue city → Albany, NY as before; a
  city that can't be found → "Weather unavailable".
  `public/js/dashboardWeather.js` calls the new route (no more hard-coded
  "Albany, NY" or coordinates), and the browser no longer needs
  `api.open-meteo.com` in the CSP `connect-src`.

## [3.3.1] — 2026-12-01

No database migration.

### Fixed
- **The "Has the next convention year begun?" prompt** opened only on pages
  that load Bootstrap before the footer (My Account, Edit Volunteer). Since
  3.1.1 every script is deferred and runs in page order, and on most pages
  (the dashboard included) the footer's `rolloverPrompt.js` ran before the
  page's Bootstrap script, found no Bootstrap and gave up. It now starts on
  `DOMContentLoaded`, after every deferred script has run.

## [3.3.0] — 2026-12-01

Crews by data: crew membership is a table linked to each department's own
crews, and every page that listed Parking's six crews reads the
department's crews instead. The Scheduler's crew check covers every crew,
explains itself, and is enforced on the server.

### Upgrading
- Run `scripts/migrations/volunteer_crews.sql` **before deploying** (local,
  then production). It creates `volunteer_crews`, adds
  `scheduler_categories.short_label`, and on its first run copies everyone's
  `crew_*` flags into the new table, printing members per crew — check them
  against Crew Assignments.

### Added
- **`volunteer_crews`** (migration `volunteer_crews`): who is on which crew
  (`scheduler_categories`), per department, under `rls_department`. A person
  can be on crews in several departments. New in `lib/dbSync.js`:
  `setVolunteerCrews()`, `setVolunteerCrew()`, `batchSetVolunteerCrew()`,
  `getVolunteerCrewIds()`, `getActiveCrews()`, `crewShortLabel()`.
- **Crew short labels**: `scheduler_categories.short_label`, edited on
  the Crews page (blank = first four letters of the name); used for
  Scheduler badges and column buttons, Crew Assignments headers and the
  Conflict Grid.
- **Scheduler crew box** (option B): dropping someone on a shift of a crew
  they aren't on opens **Not on this crew** — Return to Pool, or, with
  `crews.assign`, **Add *name* to *crew*** (adds them and places them in one
  transaction). No Place Anyway; undo removes the seat only. The server
  refuses the save otherwise (`not_on_crew`, 409, with the crew and
  `canAddToCrew`; `POST /api/scheduler/slots` accepts `addToCrew`, 403
  without `crews.assign`). New `public/js/schedulerCrews.js`.
- **Crew Assignments** guide section.

### Changed
- **Every crew list comes from the department's crews** (active
  `scheduler_categories`, with name, short label and colour): Crew
  Assignments columns and filter (toggles now by crew id:
  `PATCH /api/crews/:volunteerId/:crewId`, `POST /api/crews/batch/:crewId`);
  Edit Volunteer crew boxes (`POST /edit-volunteer/assignment` takes
  `crewIds`); Scheduler crew filter (plus **No crew**), legend, pill badges,
  column buttons, context menu and crew sort; Campaign Center Crew filter
  (crew ids, plus **No crew**); Shift Alerts crews (still stored as crew
  keys — Desk now listed); Conflict Grid legend, header tints and labels;
  Schedule Report crew filters and colours; Reports crew-staffing chart (one
  bar per crew); dashboard shift pills. `getCrewMatrix()`,
  `getSchedulerVolunteers()` and `getVolunteersForMessaging()` return
  `crews` as crew ids; `getVolunteerCrews()` and `getCrewStaffingSummary()`
  read `volunteer_crews`.
- **Crew colours from data**: `.crew-badge`, `.crew-dot` (styles.css),
  Scheduler column buttons, Conflict Grid, Schedule Report and dashboard
  pills use `--crew-color` / `--crew-text`; `public/js/crewColors.js` picks
  black or white text per colour and exposes `window.CrewColors`. The
  per-crew-key colour rules in `scheduler.css`, `crewMatrix.css`,
  `conflictGrid.css`, `schedulerReport.css` and `index.css` are gone.
- The `volunteer_in.crew_*` columns are no longer read or written (dropped
  in a 3.4.x clean-up). `scripts/seedDemo.js` seeds `volunteer_crews`.
- **Event Types / Scheduler Categories is now called Crews** (Tools card,
  Tools menu, page title and heading, Add Crew, Timelines' **Manage Crews**
  button). The address is unchanged.
- Tours: Scheduler, Crew Assignments, Crews, Shift Alerts, Schedule Report,
  Conflict Grid, Volunteers.

### Fixed
- The Scheduler's crew check missed **Desk**, and blocked silently (the zone
  just didn't light up); Shift Alerts and the context menu didn't list Desk.
- Crew Assignments' column badges had no styles (`.crew-badge` lived only in
  `scheduler.css`).
- Removed an unreachable second render in `POST /selectVolEdit`.

## [3.2.1] — 2026-12-01

Small additions and fixes. No database migration.

### Added
- **Volunteers see their crews** (TODO #16): "Your crews" chips under the
  dashboard greeting, at the top of My Account and on My Schedule (and the
  Volunteer Schedule for whoever is looked up), named and coloured from the
  department's crew setup. `getVolunteerCrews()` in `lib/dbSync.js` maps the
  six `volunteer_in.crew_*` columns to `scheduler_categories` by `dept_key`
  (only that query changes when Crew Roles replaces the columns);
  `views/partials/crewChips.ejs`, `public/js/crewColors.js`, `.crew-chip`
  styles. My Account tour step.
- **Archived signs can be seen and restored** (TODO #13): Sign Library
  **Show archived (N)** (`/signs?archived=1`) lists archived templates
  (dashed, **Archived** badge) with **Restore** (`POST /signs/:id/restore`,
  `unarchiveSign()`), `signs.manage` only. Archive and Restore confirm in a
  Bootstrap dialog instead of `window.confirm` / `alert`. Sign Library tour.

### Fixed
- **Dashboard layout** (TODO #8): the card rows touched (each `.row g-4`'s
  negative top margin cancelled the gap); Notes Report / Conflict Analysis
  split 6/6 at `md` while Shifts / Oversight split 7/5 at `lg`, so the edges
  didn't line up; and the two insight cards had different heights. Rows are
  now 1.5rem apart (`.db-dashboard > .row ~ .row`), both pairs split 7/5 at
  `lg`, the insight cards are equal height, and Conflict Analysis's
  All / Unacked buttons sit on the same line as the severity pills.
- **Dashboard greeting** used the server's UTC hour ("Good afternoon" at
  8 am Eastern); it now uses the convention's time zone
  (`dashboardGreeting()` in `index.js`).

## [3.2.0] — 2026-12-01

Ready for 2027 recruitment: last year's replies in the Campaign Center,
past campaigns as new drafts, and last year's lessons on Lessons Learned.
No database migration.

### Added
- **Last year's recruitment reply in the Campaign Center.** Each name shows
  the reply from the previous closed year's snapshot (`volunteer_year_status`,
  taken at rollover, per department): Yes / Maybe / No / Other / No reply /
  New (not in the department that year), with a matching "*year* reply"
  filter. `getVolunteersForMessaging(lastYear)` and
  `getPreviousConventionYear()` in `lib/dbSync.js`. Hidden until a year has
  been closed (i.e. from 2027).
- **Start from a past campaign.** Campaign Center step 1 (New invitation,
  Announcement) can copy any campaign of this department — this year or a
  past year — into a new draft: name with the year moved forward, message,
  answer settings, Recruitment flag; the respond-by date is dropped, and so
  is the event when it belongs to another year. Opt-in **Select the same
  people** ticks the old campaign's recipients who can still be messaged.
  The Invitation Tracker's cards get a **Use as new draft** (copy) button
  (`?draftFrom=`). New `GET /oversight/tools/campaigns/batches/:id/draft`;
  `draftFromCampaign()` in `routes/oversightRoutes.js`;
  `getConventionYearsUpTo()` in `lib/dbSync.js`.
- **Lessons Learned "From last year" panel**: last year's published lessons
  (area, notes, overseer comments, link to that year's PDF) in a collapsible
  panel at the top of the page, each with **Carry forward** — New Lesson for
  this year, pre-filled "From *year*: …" with the same area. Uses the existing
  lessons API; the page now gets `activeYear`.
- Tours: Campaign Center (past-campaign drafts, last-year replies),
  Invitation Tracker (Use as new draft), Lessons Learned (From last year).

## [3.1.1] — 2026-11-30

Polish release: site icon, faster first paint, styled error pages and a
Save bar on Positions → People.

### Added
- **Site icon** (TODO #18): `public/favicon.svg` (a "P" parking sign) with a
  `favicon.ico` fallback, linked from the shared head partial
  (`views/partials/metaDescription.ejs`) so every page has it. Ends the
  `/favicon.ico` 404 in the console (Lighthouse Best Practices).
- **Styled error pages** (TODO #17): `res.errorPage(status, message, options)`
  (`middleware/errorPage.js`) renders `views/errors/error.ejs` — same look as
  the 403 page, the route's own message, Go Back (`public/js/errorPage.js`),
  My Account and Home — or JSON `{ success: false, error }` for API / AJAX
  callers (`wantsJson()`, now shared with the global error handler). 78
  `res.status(n).send("…")` responses across the routes and `index.js` use
  it; the global 500 handler too. Left as plain responses: `/health`, the
  Twilio webhook, and photo proxies used in `<img>` tags.
- **Positions → People Save bar** (TODO #21): the change summary and Save
  changes / Undo all sit in a bar stuck to the bottom of the screen while the
  form is in view, highlighted when there are unsaved changes. Leaving with
  unsaved changes asks first — links and other forms on the page (the
  volunteer picker's Open, Log out) open a Save / Discard / Stay dialog;
  closing the tab, reloading or typing an address gets the browser's own
  prompt (`public/js/positionsPeople.js`, `public/styles/positions.css`).

### Changed
- **Faster first paint** (TODO #19, from a Lighthouse report on the home
  page): every classic `<script src>` in the views (152 tags, 67 pages and
  the footer) now has `defer` — they were all at the end of `<body>` but
  still counted as render-blocking; order is unchanged (deferred scripts and
  modules run in page order, before DOMContentLoaded). The Font Awesome solid
  icon font is preloaded from the shared head partial (its CSS uses
  `font-display: block`, which held up first paint ~400 ms); PDF templates
  skip it (`skipIconFontPreload`).
- The 404 page is rebuilt on the error page template, with a proper title
  (it said "Convention Volunteer Home Page"). Unknown `/api/…` addresses
  answer JSON.

### Fixed
- An expired session on a form outside registration showed **"Page Not
  Found"** (the CSRF fallback rendered the 404 page, which ignored its
  message). It now shows **Session expired** with what to do.

## [3.1.0] — 2026-11-30

Scheduler release: double booking is now chosen per shift and crew instead
of hard-coded, the conflict box says exactly what clashes, and the server
uses the same slot rule as the Scheduler grid (TODO #11).

### Upgrading
- Run, locally first and then on production, **before deploying**:
  1. `scripts/migrations/slot_assignment_cleanup.sql` — the new code relies
     on its unique index. It prints who it moved or returned to the pool;
     re-place anyone returned.
  2. `scripts/migrations/shift_double_booking.sql` — the code reads the new
     table on every Timelines and Scheduler load.
- **Overlaps start disallowed.** Security and Signs used to be allowed to
  overlap any shift; from 3.1.0 no overlap is allowed until a shift is set
  to allow it (Timelines → edit the shift → Allow double booking → tick the
  crews). Set this up before scheduling.

### Added
- **Allow double booking (by crew).** In the Timelines shift form, the new
  switch shows a list of the department's crews (scheduler categories); tick
  the ones this shift may overlap with. "Manage crews" links to the
  Scheduler Categories page for anyone who can manage them. Shift cards show
  "may overlap: …". Stored in `shift_double_booking` (department row under
  row-level security; copied by Copy Day and the year rollover).
  - Scheduler rule (`overlapAllowed()` in `public/js/schedulerConflicts.js`):
    two overlapping placements may both stand when **either** shift allows
    the other's crew. Replaces the hard-coded Security / Signs exemption in
    `schedulerDomActions.js` and `schedulerDraggable.js`.
  - The shift's own crew is greyed out in the list (it follows the
    Scheduler Dept picker); **Allow overlapping shifts of the same crew** is
    a separate switch (stored as the own crew's row, rebuilt from the shift's
    current crew on every save).
  - Shift cards show a **May overlap:** line with one coloured chip per crew.
  - **Schedule Analysis** no longer reports allowed double bookings as Time
    Overlap violations, and the **Master Conflict Grid** shows them as **DB**
    (allowed double booking) instead of SC (`getConflictGridData()` returns
    each shift's allowed crews).

### Changed
- **Allowed overlaps are still called out** (an allowed double booking
  splits a person between two shifts, which affects manpower on both):
  - Scheduler: the box is titled **Allowed Double Booking**; the person's
    pills get a light-blue **double booked** badge (the red `⚠` stays for
    overlaps the shifts don't allow).
  - Schedule Report (printed and published PDF): "Double booked — also …"
    (or "Conflict — also …") under the person's name, and a "N double
    booked" count on each shift header (`getSchedulerReportData()`).
  - Schedule Analysis: allowed overlaps are reported as the new
    informational type **Double Booking** (`double_booking`; the type check
    on `schedule_violations` is widened by `shift_double_booking.sql`);
    descriptions and Remove buttons name the crew with the shift
    ("Signs · Morning").
  - Volunteers are told about overlaps, split by whether the shifts allow
    them (`markOverlappingAssignments()` / `overlapAllowedByCrews()` in
    `lib/dbSync.js`, shared with the Schedule Report):
    - Allowed (double booked): blue "Double booked with Signs · Morning.
      Please see overseer(s) to coordinate between conflicting shifts." on
      the Volunteer Schedule; publish texts add "(overlaps …)" and emails
      "— DOUBLE BOOKED with …", plus that sentence.
    - Not allowed (a scheduling conflict): amber "Schedule conflict with …
      Your overseer(s) will confirm which shift to work — please check
      with them before the convention."; texts add "(conflict w/ …)" and
      emails "— SCHEDULE CONFLICT with …", plus that notice. The oversight
      view of the page also tags these "Not allowed".
- **Volunteer Schedule:** a dropdown of the department's volunteers
  active this year sits beside the search box, and the search now returns
  only active volunteers (it listed inactive ones too). The Crew chips,
  card stripes and crew badges come from the department's own crews and
  colors instead of a fixed Parking list. The saved "Overlap: …" note is
  no longer repeated under the overlap callout (`scheduleDisplayNote()`
  in `lib/dbSync.js`); other notes still show.
- **Timelines shift cards:** the May overlap line spans the full card
  width, and the time row's "·" separators no longer dangle at the end.
- **Timelines sessions:** Manage Sessions & Shifts jumps down to the day's
  sessions; they all start collapsed (the first used to open), and opening
  one closes the others. A saved edit still reopens its session.
- **Clearer conflict box.** It names the crew, shift and location of each
  clash ("Already assigned to Signs · Morning at Signs Install/Remove
  (5:30 – 6:30 AM)"), or says "this shift" when the overlap is on the same
  shift. Place Anyway appears only when every overlap is allowed (blackouts
  can always be overridden); otherwise only Return to Pool, with a line
  saying which crews don't allow double booking and where to change it.
  Placing a person twice on the same location is refused here too. The box
  is built with text only (names were inserted as HTML before).
- **Overlaps are no longer blocked silently.** A drop that overlaps a shift
  it isn't allowed to now lands and opens the conflict box with Return to
  Pool, instead of the drop zone simply not highlighting.
- Conflict notes and badge tooltips name the crew and location
  ("Overlap: Signs · Morning at Signs Install/Remove (5:30 AM–6:30 AM)").

### Fixed
- **Schedule Report left out the Keyman** unless a Keyman Assistant was
  also placed (and would have crashed with an assistant but no Keyman); the
  printed and published schedule now always shows the Keyman.
- Master Conflict Grid showed allowed overlaps as SC (each person's shift
  list lacked the crew data); Schedule Analysis Remove buttons showed
  "Shift #19" instead of the shift's name.
- **Slot assignments the grid didn't draw.** A location shows
  max(0, Max − Keyman − Keyman Assistant) volunteer slots (Max falls back to
  Target). Editing a shift compared against the shift's own volunteer need
  (always empty) and ignored the Keyman slots, and editing a location's
  numbers changed nothing, so people stayed saved in slots that no longer
  existed ("_loadDayAssignments: no DZ found") and still counted for alerts
  and reports. One person could also be saved twice on one location.
  - `slot_assignment_cleanup.sql`: keeps one place per person per location;
    moves anyone in a slot the grid doesn't draw into an empty slot on the
    same location, or back to the pool; adds unique index
    `uq_ssa_assignment_volunteer` (one place per person per location;
    `uq_ssa_slot` already kept one person per slot).
  - `lib/dbSync.js`: `slotCapacitySql()` mirrors the grid;
    `reconcileSlotsSql()` runs after `updateShift()` and
    `updateScheduleAssignment()` (replacing the old prune): people who no
    longer fit move into an empty slot on the same location, or go back to
    the pool. Both functions now return who was moved or returned, and take
    `{ preview: true }` to roll back and only report.
  - **Timelines asks first.** Saving a shift or a location's numbers that
    would send anyone back to the Scheduler pool lists them in the form;
    press Save again to go ahead. Moves into an empty slot need no
    confirmation.
  - **Slot saves are checked on the server.** `saveSlotAssignment()` refuses
    a slot that doesn't exist, is taken, or a person already on that
    location (`POST /api/scheduler/slots` answers 409 with the reason). The
    Scheduler takes the pill back off the grid and says why, instead of
    leaving an unsaved pill in place (before, a taken slot gave a plain
    server error). Undo / redo show the same message.

## [3.0.1] — 2026-11-30

Clean-up after the 3.0.0 cutover. No database migration.

### Changed
- **Scheduler ignores admin-type positions.** The pool pill's position badge
  and the **Responsibility** sort now use a person's highest position below
  tier 4 that isn't a department-admin position, so Admin and Assistant Admin
  don't count. Someone who is both Overseer and Admin shows and sorts as
  Overseer; the badge's hover text still lists every position, and the
  Position filter still matches any position held.
  - `positionSummarySql()` (`lib/dbSync.js`) adds `role_tier` /
    `role_position`, returned as `roleTier` / `rolePosition`; only
    `getSchedulerVolunteers()` selects them. `tier` / `topPosition` are
    unchanged everywhere else.

### Removed
- **Role-era scripts and files** (retire roles, step B):
  `scripts/seedPositions.js`, `scripts/verifyPositions.js`,
  `scripts/positionsFromRoles.js`, `lib/legacyRoleMap.js`,
  `src/config/roles.js`, and `syncLegacyPositions()` / `DESIRED_SQL` in
  `lib/positions.js`. They only served the 3.0.0 cutover seed and read
  columns that `drop_roles` removed. `LEGACY_PERMISSION_MAP` stays (the route
  audit uses it).
- Stale role references in `docs/ARCHITECTURE.md` and code comments; the
  migrations README notes the removed scripts.

### Fixed
- Removed the stray gitlink `gridTest/pedantic-wozniak-fadab9` (a leftover
  worktree recorded as a submodule with no `.gitmodules`, which made GitHub
  checkouts warn); `gridTest/` is now ignored.

## [3.0.0] — 2026-11-30

Multi-department release. Departments share one site and one database, kept
apart by SQL Server row-level security; positions with a permission catalogue
replace the old role ladder and Permission Matrix; one convention time zone
drives every time on the site. Rehearsed end to end on a copy of production
before release (see "Upgrading").

### Upgrading
- **Run the migrations in this order, with the site stopped** (the 2.x code
  stops working once the first one moves the role column): phase 2
  `department_membership`, `volunteer_notes`, `department_scope_columns`,
  `department_switch_role`, `department_switch_active_decently`,
  `department_switch_notes`, `lessons_learned_department`,
  `department_hardening`, `department_rls` (row-level security created off),
  `department_short_names`, `department_default_strict`; then `positions`,
  `position_grants`, `position_edit_log`; then `scripts/seedPositions.js` and
  `scripts/verifyPositions.js` (dbo and `--demo`; verify must report no
  differences); then `capacity_alert_positions`, `default_positions_backfill`,
  `message_deliveries`, `campaign_sends`, `rsvp_changes`,
  `alert_delivery_tracking`, `capacity_alert_last_sent` (already applied in
  2.89.2; skips), `convention_time_zone`, `shift_alert_fire_time_local`,
  `drop_roles` (one-way), and `department_rls_enable` last.
- **Make the convention admins:** `node scripts/grantConventionAdmin.js <email>`
  (otherwise nobody gets the next-year rollover prompt).
- **App Service settings:** `APP_BASE_URL=https://albanyjwparking.org` (texts
  sent on a timer need it for delivery callbacks and links); Key Vault
  `GoogleServerApiKey` (Geocoding and Time Zone APIs, for "Set to convention
  city").
- Admin sessions in sqlcmd / SSMS need
  `EXEC sp_set_session_context N'scope', N'system';` to see rows.

### Added — departments
- **Departments** (`dbo.departments`): Parking (1) and Volunteer Services (2).
  A person can belong to several; membership, the active flag and Decently
  status are per department (`dbo.department_members`). Intake notes moved to
  `dbo.volunteer_notes`.
- **Row-level security**: every department table carries `department_id`, and
  SQL Server filters and blocks rows by the request's department
  (`SESSION_CONTEXT`). Signed-out pages act as Parking.
- **Department switcher** in the header for people in more than one
  department; **convention admins** sit above departments (convention days,
  sessions and the year rollover are theirs).
- **Volunteer Services** runs Decently for every department: export and import
  per department (importing someone makes them a member); **People &
  Departments** lists everyone and their memberships.

### Added — positions and permissions
- **Permission catalogue** (`src/config/permissions.js`): 74 keys in 15
  areas; every route is gated by one (`requirePermission`) or declared public
  / any-signed-in. `scripts/auditRoutes.js --strict` checks it (CI).
- **Positions** per department (Volunteer, Desk, Keyman, Overseer, Assistant
  Admin, Admin, Sign Placement, Parking Counter, and any you add), each holding
  a set of permissions. **Positions page**: by position, by permission (who
  holds a key, with the lowest position highlighted) and **People**
  (individual grants and tier-down). Nobody can grant a permission they don't
  hold. A change applies on the person's next page load.
- **Yearly reset** in the rollover: positions and the oversight structure are
  snapshotted and reset (department admins keep theirs), with "Copy from last
  year".
- The 403 page names the missing permission.

### Added — messaging
- **Delivery tracking** (`dbo.message_deliveries`, Twilio status callback
  `/webhook/sms/status`) for schedule publishes, campaigns, shift reminders,
  capacity alerts and meet-up alerts: Delivered / Pending / Not delivered with
  the reason. Shown on the publish modal, the Invitation Tracker's sends, the
  Shift Alerts log, Capacity Alerts' recent sends, the meet-up editor and the
  Campaign Center results card (live for two minutes after a send).
- **Campaign Center in five steps** (what, event, who, message with preview
  and SMS segments, review), with a Respond-by date.
- **Invitation Tracker grouped by message**: one card per campaign and its
  follow-ups, each send listed with the exact message and who got it; People
  list with Set answer, per-person **Remind**, Revoke and Reinstate.
- **Answering invitations:** the RSVP page takes a first answer any time
  (late after Respond-by) and changes until Respond-by or the event; texted
  replies 1/2/3 answer the newest invitation, and a waiting one is re-sent.
  Any change alerts the department's incoming-text recipients.
- **Meet-up points:** the change notice links to a details page with a photo
  preview; the editor previews photos and follows delivery; "Add / View / edit
  meet-up point" in the scheduler's right-click menu; the Rendezvous Points
  page lists every crew shift of a day, with or without a point.

### Added — convention time zone
- **Convention venue & time zone** on System Variables (per convention year):
  "Set to convention city" from the venue's city, state and ZIP, or pick a US
  zone. Shift reminders, "today", rollovers and texted times all follow it,
  daylight saving included.
- Sessions and shifts are entered and shown in convention time; moments (sent
  at, created at) show in the viewer's own zone with its abbreviation; texts,
  emails and PDFs use the convention zone, labelled.
- **Shift Alerts fire times** are stored as convention clock time
  (`fire_time_local`).

### Changed
- **Capacity alerts** notify chosen positions instead of a minimum role, and
  only people who have agreed to texts; the rule editor shows who has texts
  off.
- **Schedule publishing** runs in the background (one per department), texts
  only people who have agreed to texts, uploads to the department's own
  SharePoint folder, and test runs change nothing real.
- Scheduler pool, Crew Matrix, Campaign Center and Contact Directory use
  positions (badge, filter, "Sort: Responsibility") instead of roles.
- "Oversight Tools" is now **Tools**; the Magic Links page can create links.
- Registration "finished" comes from `registration_status`, so self-registered
  volunteers get the default position.

### Removed
- **Roles** (`drop_roles.sql`): `department_members.role`, the Permission
  Matrix (`role_permissions`, `roles`), `capacity_alert_rules.recipient_role`,
  the `extra_signs_placement` / `extra_parking_count` flags (now the Sign
  Placement and Parking Counter positions) and the positions' `legacy_*`
  columns. The Permission Matrix and Role Management pages are gone (use the
  Positions page).

### Fixed
- Fire times of 8 PM or later fired a day early; winter dates were an hour
  off (fixed Eastern summer offset).
- Several "today"s were taken in UTC (counts went to the next day in the
  evening) or in the server's zone.
- `lessons_learned_department.sql`: the column change and the new key were in
  one batch (refused by SQL Server); found in the rehearsal.

### Security
- Archived, deleted and compromised accounts can't sign in, and their sessions
  end on the next request; deleting someone revokes their magic links.
- Rate limits on `/api/volunteers/exists` and failed sign-ins.
- Published schedule PDFs get unguessable names.
- CSRF checks on the System Variables and location write routes.
- No inline styles left in Shift Alerts or the attendance pages.

## [2.89.2] — 2026-11-25

Database fix only: one missing column. No code, route or dependency changes.

### Fixed
- **Capacity alerts could never fire** (since 2.81.0, 2026-07-03). The resend
  cooldown added in 2.81.0 reads and writes `capacity_alert_rules.last_sent_at`
  (`getActiveCapacityAlertRulesForLocation()` and `disarmCapacityAlertRule()`
  in `lib/dbSync.js`), but no migration ever created the column. Every count
  then failed to load its location's rules ("Invalid column name
  'last_sent_at'", logged as `[capacityAlerter] failed to load rules`), so no
  alert was sent or logged. With the kill switch seeded on in 2.86.3, it went unnoticed. New
  migration `scripts/migrations/capacity_alert_last_sent.sql` (both schemas;
  run on production 2026-11-25). Found while testing the multi-department
  branch on a local copy of the database.

## [2.89.1] — 2026-11-20

Bug fixes. No schema, route or dependency changes.

### Fixed
- **Decently import failed** (`applyDecentlyImport` in `lib/dbSync.js`).
  Since 2.87.0 the matched step's `UPDATE … OUTPUT` contained subqueries for
  the active convention year, which SQL Server refuses ("Subqueries are not
  allowed in the OUTPUT clause", Msg 10705). Any import with matched
  volunteers stopped with an error before changing anything, so no one was
  marked imported, activated or deactivated. The active year is now read into
  `@activeYear` once at the top of the batch, and the `OUTPUT` clause reads
  the disapproval year from `deleted.` instead of the updated table's alias
  (also refused by SQL Server). Re-run any import attempted since 2.87.0.
- **Intake notes gained whitespace on every save** in Volunteer Account
  Oversight. The edit textarea spanned three lines in the template, so the
  indentation became part of the note each time it was saved. The textarea
  is now on one line, and `updateUserNotes` trims the note (an all-blank note
  is stored as empty).

## [2.89.0] — 2026-11-19

The app can connect to a SQL Server outside Azure — a local SQL Server 2025
Express instance for development, and later the personal server. Production
on Azure is unchanged. No schema or dependency changes.

### Added
- **SQL login option for the main database pool** (`lib/sql.js`). Set
  `SQL_AUTH=sql` with `SQL_USER` and `SQL_PASSWORD` to use a SQL login instead
  of Azure auth. Unset (the default), it behaves exactly as before: managed
  identity on App Service, `DefaultAzureCredential` locally.
- **`SQL_INSTANCE`** for a named instance (e.g. `SQLEXPRESS`); the port is then
  resolved by the SQL Server Browser service.
- **`SQL_TRUST_SERVER_CERT=1`** accepts the self-signed certificate a fresh
  local SQL Server uses, and **`SQL_ENCRYPT=0`** turns encryption off. Both
  apply to the main and demo pools; the defaults (encrypted, certificate
  verified) are what Azure requires.
- `docs/DEVELOPMENT.md` has a "Local SQL Server" section: install, TCP/IP,
  contained users, bacpac export/import, app login and `.env` settings.

## [2.88.1] — 2026-11-19

Security fix. No schema, route-list or dependency changes.

### Security
- **`POST /upgrade/test-sms` could send a text to any number.** The "dev-only"
  test endpoint had no environment or role check, so any visitor with a CSRF
  token from a public page could make the server send SMS through the Twilio
  account. It now returns 404 unless `NODE_ENV` is exactly `development`, and
  403 unless the caller is a signed-in ADMIN.

## [2.88.0] — 2026-11-19

One source for role ordering. Groundwork for multi-department support; no
schema, route or dependency changes, and no change in who can see or do what
(one scheduler sort fix below).

### Changed
- **Role ordering comes only from `ROLE_HIERARCHY`** in `src/config/roles.js`,
  through two new helpers, `roleLevel()` and `isRoleAtLeast()`.
  - Views use the `roleLevelOf()` / `isRoleAtLeast()` app locals. The 14
    per-page copies of the role list are gone (12 of them were missing
    COUNTER).
  - Hard-coded tier checks such as `role === "ADMIN" || role ===
    "ASSISTANT_ADMIN"` call the helper instead: extra-permission grants in
    Volunteer Account Oversight, the rollover prompt and route, sensitive
    category access at login, the publish recipient filters, Lessons Learned
    resources, Notes Report "Analyze All" and Timelines.
  - Capacity alert recipients are built from `ROLE_HIERARCHY`; COUNTER
    accounts are never recipients.
  - Client modules import the same helpers from the new `public/js/roles.js`,
    which reads a `#app-roles-json` data island
    (`views/partials/roleData.ejs`, included by the header; CSP-safe). The
    scheduler and the Rendezvous page no longer keep their own role tables.

### Fixed
- **Scheduler "Sort: Rank" put DESK volunteers at the bottom.** The
  scheduler's own role table left DESK out; it now sorts between KEYMAN and
  REGISTERED.

### Removed
- `views/partials/roleGuard.ejs` — never included anywhere; its helpers could
  not reach the including template anyway.

## [2.87.1] — 2026-11-19

Mailer pooling and missing scheduler styles. No schema, route or dependency
changes.

### Changed
- **Email sends reuse one pooled SMTP transporter** (`getMailTransporter` in
  `lib/messaging.js`) instead of building a new connection per message, so
  Campaign Center bursts connect and authenticate once. The transporter is
  rebuilt when the SMTP settings change, and the SMTP watchdog now resets it
  on a failed check (`resetMailTransporter`), as it already did for Twilio.

### Fixed
- **Scheduling constraint panel was unstyled.** The `sched-constraint-*`
  classes used by `schedulerConstraintPanel.js` are now defined in
  `scheduler.css`.
- **Pending-constraint badge on pool pills was unstyled**
  (`.pill-constraint-badge`).

### Security
- **The mailer no longer logs part of the SMTP password.** It used to log the
  password's length and first three characters on every send; it now logs
  host, port and user once, when the transporter is created.

## [2.87.0] — 2026-11-19

Convention years. The app now knows which convention year is active, starts
the next one from a dated prompt, keeps earlier years as read-only reference,
and runs recruitment through Decently every year. Three migrations; no new
dependencies.

### Added
- **Convention years (`convention_years`).** One row per year, `active` or
  `closed`; a filtered unique index allows only one active year. 2026 is
  seeded as active. `lib/conventionYear.js` reads the active year (cached per
  environment for five minutes, falling back to the calendar year) and
  replaces the hard-coded year in routes, the alert scheduler and the
  Decently export.
- **"Has the next convention year begun?" prompt.** From September 1 of the
  active year, ADMIN and ASSISTANT_ADMIN get a modal with a calendar to pick
  the next year's dates, plus three options: bring Locations & Tasks forward
  (with sub-locations and capacity alert rules), bring the session and shift
  structure forward, and reset sign attachments to planned. **Not yet**
  hides it for the session. Starting the year runs in one transaction
  (`startConventionYear`): it saves every volunteer's status for the old year,
  marks everyone inactive, closes the old year, and creates a convention day
  for each picked date with no program times. Each new date is matched to
  the old day the same number of days before the last convention day, so
  setup days line up with setup days. Shifts keep their SMS codes and alert
  schedules move by the same number of days. Inactive lots stay inactive.
- **Stale-year banner.** From September 1, other signed-in users (except
  COUNTER accounts) see a banner saying the site may not be on the current
  year yet and to contact an admin. Neither the prompt nor the banner shows
  on the demo site.
- **Past-year view.** Opening a page with `?year=` for a closed year shows a
  banner with a link back to the active year, and the page is read-only:
  `public/js/pastYearLock.js` blocks form posts and `fetch` writes in the
  browser, and `middleware/closedYearGuard.js` returns 403 for writes to
  records that belong to a closed year (73 routes, including Lessons
  Learned).
- **Per-volunteer year history (`volunteer_year_status`).** Filled in when a
  year closes: whether the volunteer was active, their latest recruitment
  reply, Decently export and import times, and whether they were marked not
  approved for parking.
- **Recruitment campaigns.** A **Recruitment campaign** checkbox in Campaign
  Center and in the Invitation Tracker's Edit campaign modal
  (`invitation_batches.is_recruitment`). Yes and Maybe replies to a
  recruitment campaign put the volunteer on that year's Decently export.
- **"Not approved for parking."** A per-year mark in Volunteer Account
  Oversight for someone Decently approves who doesn't meet parking's
  standard. It keeps them inactive for the year whatever later imports or
  replies say, so they no longer flip between approved and removed.
  Reactivating them asks for confirmation and clears the mark.
- **People who join through Decently.** Accounts created from a Decently
  import's unmatched rows are marked imported and active straight away.
- **Per-year SharePoint folder.** `GRAPH_FOLDER_PATH` may contain `{year}`,
  which becomes the active convention year (default:
  `{year} Convention Parking/Documents for Distribution`). Schedules, sign
  maps, Lessons Learned and the Maps sync all use it.
- **`node scripts/seedDemo.js --plan`** prints the order the seed would clear
  the demo tables in, without deleting anything.

### Changed
- **Decently export rule.** Every volunteer goes through Decently again each
  year. A completed volunteer not yet exported this year is included when
  their latest reply to a recruitment campaign this year is Yes or Maybe, or
  when they have no reply and joined this year (walk-up registration or
  entered by oversight). A No, or "not approved for parking", excludes them.
  The 8 CSV columns are unchanged.
- **Decently import.**
  - Maybes are held: marked approved but left inactive until they reply Yes,
    so they stay off scheduling lists.
  - Volunteers marked not approved for parking stay inactive.
  - Volunteers missing from the file (dropped by Decently) lose their
    approval as well as their active status, so a later Yes can't
    reactivate them.
  - The result reports how many were held.
- **A Yes to a current-year recruitment campaign** activates a volunteer who
  is already Decently-approved and inactive.
- **Timelines Copy Day works across years.** Locations are matched by type and
  name in the target year; keyman flags are kept; SMS codes carry over only
  when copying into a different year.
- **Convention days may have no program times**
  (`program_start` / `program_end` are nullable) until they are set in
  Timelines.
- **Maps sync** skips, without clearing the current maps, when the year's
  folder doesn't exist yet or is empty (`listOneDriveFolder` throws
  `FOLDER_NOT_FOUND` on a missing folder).
- **The alert scheduler** reads the active year on every tick instead of
  once at startup.
- **Demo roster is fictional.** `seedDemo.js` now holds made-up names and
  shifted birth dates for all 70 demo volunteers (it previously held real
  names), seeds the demo for the current year with its dates moved to the
  same weekdays, and marks the demo campaign as recruitment.
- **Guided tours** updated for the above: Campaign Center, Invitation Tracker,
  Decently Export, Decently Import, Volunteers, Timelines and Locations.

### Fixed
- **Invitation Tracker Save button stayed on "Saving…"** after a successful
  campaign edit.
- **Editing a campaign wiped its response options.** `updateInvitationBatch`
  now keeps the stored response config and recruitment flag when the edit
  doesn't send them.
- **`seedDemo.js` failed on a foreign key** (`FK_demo_sps_publish`). The clear
  order is now built from the schema's foreign keys (`planClearOrder`),
  including dependent tables the script doesn't seed, and the script stops
  before deleting anything if its list names a table that doesn't exist.
- **`seedDemo.js` used table and column names broken by an earlier rename**
  (`oversight structure`, `oversightstructure_level`).

### Removed
- `lib/constraintInterpreter.js` (unused since 2.85.0).
- `scripts/anonymizeSeed.js` — no longer needed now that the seed data is
  fictional, and it no longer matched the seed file's quote style.

### Migrations
Run in this order (each targets `dbo` and `demo`):
- `convention_years.sql` — `convention_years`, `volunteer_year_status`,
  nullable `convention_days.program_start` / `program_end`, seeds 2026 as
  active.
- `add_recruitment_flag.sql` — `invitation_batches.is_recruitment`,
  `volunteer_in.registration_completed_at`.
- `add_parking_disapproval.sql` — `volunteer_in.disapproved_year`,
  `disapproved_by`, `disapproved_at`;
  `volunteer_year_status.was_disapproved`.

### Notes
In App Service settings, either remove `GRAPH_FOLDER_PATH` or set it to a
pattern that contains `{year}`.

## [2.86.10] — 2026-11-06

Custom meta descriptions for the five public pages. No schema, route or
dependency changes.

### Changed
- **Home, login, create-profile, privacy and terms now have their own meta
  description** instead of the site-wide default added in 2.86.7. Each view
  passes its text to `partials/metaDescription` through `bt()`, so the
  production site keeps its wording and the demo site gets neutral wording
  with no faith-specific references. Every description is under 155
  characters so search results do not cut it off.

## [2.86.9] — 2026-11-06

Removes a layout read from mobile page load. No schema, route or dependency
changes.

### Fixed
- **`mobileDropdownSafety.js` no longer forces a layout while the page loads.**
  It read `window.innerWidth` the moment it ran, which Lighthouse reported as a
  41 ms forced reflow on `/my-account` (mobile). The width check now happens
  when a dropdown opens or a select takes focus. This also fixes a side
  effect: a phone first loaded in landscape (wider than 768 px) never got the
  listeners, even after rotating to portrait.

## [2.86.8] — 2026-11-06

Faster first paint on pages with a guided tour. No schema, route or dependency
changes.

### Changed
- **The tour stylesheets load when the page's tour code starts, not from every
  page's `<head>`.** `shepherd.css` came from the jsDelivr CDN and, with
  `tours.css`, blocked first paint on 35 pages; the Lighthouse run of
  2026-11-06 put the CDN file alone at about 0.8 s of the tracker's mobile
  load. `tourBase.js` now adds both files itself (every tour module imports
  it), and the first-visit prompt waits for them so it never shows unstyled.
  The two `<link>` tags were removed from the 35 views.

## [2.86.7] — 2026-11-06

SEO fix: every page now has a meta description. One new partial; no schema,
route or dependency changes.

### Added
- **`views/partials/metaDescription.ejs`.** Prints `<meta name="description">`
  for a page head. It uses a site-wide default built from the brand names (so
  the demo site gets its own wording); a page can supply its own text by
  passing `metaDescription` to `res.render` or to the include.

### Fixed
- **Lighthouse "Document does not have a meta description" on every page.** It
  was the only failing SEO audit (score 90). All 67 page views now include
  the partial right after their viewport meta tag.

## [2.86.6] — 2026-11-03

Invitation Tracker speed-up, plus a fix for its revoke, reinstate and edit
buttons, which were calling a route that no longer exists. One new file
(`lib/trackerPayload.js`); no schema or dependency changes.

### Added
- **`lib/trackerPayload.js`.** `buildTrackerRows` reduces the tracker query's
  rows to the fields the page uses (the token, response config and message
  subject are no longer sent to the browser) and formats the dates once, in the
  server's time zone as before. `jsonForScript` serialises JSON so it can sit
  safely in a `<script>` block.
- "Show 100 more" and "Show all N" buttons under the Invitation Tracker table.

### Changed
- **The Invitation Tracker renders its rows in the browser, 100 at a time.**
  The server used to print every invitation as a table row (about 19 elements
  each): 5.25 MB of HTML, 23,000 elements and 119 KB gzipped, with about 190 ms
  of the server's render time spent formatting dates. The rows now travel as a
  JSON block (`#it-rows-data`) and `invitationTracker.js` renders the first 100
  matching ones. Filters, the search box, the stat cards and the Remind count
  run on that data instead of on the DOM, so they still cover every matching
  invitation, not only the rows on screen. On a synthetic 1,233-invitation page
  with the CPU slowed 4× the server render went from 185 ms to 8 ms, the page
  from 166 KB to 37 KB gzipped and from 25,900 to 2,300 elements, mobile-lab
  first paint from 2.8 s to 1.3 s, and clicking Reset from 2.4 s to 0.23 s.
- Blank placeholder rows (`.it-skeleton-row`) hold the table's height until the
  real rows arrive, so the footer does not jump.
- The script runs as soon as it is reached instead of on `DOMContentLoaded`,
  which also waits for the tour module and its CDN import.
- Reinstating an invitation now shows its real state (Yes, No, Pending...), as
  after a reload; it used to show "Pending" until the page was refreshed.
- The Revoke and Reinstate buttons carry the volunteer's name in their
  `aria-label` ("Revoke invitation for Smith, Ann").

### Fixed
- **Revoke, Reinstate and Edit Campaign did nothing on the Invitation
  Tracker.** `invitationTracker.js` still posted to
  `/oversight/tools/messaging/...`, which the 2.12.0 rename to
  `/oversight/tools/campaigns/...` removed, so each click ended in a 404 and a
  "failed" alert.
- **The Edit Campaign button could never appear.** The view gave it the id
  `itEditcampaignbtn`; the script and the tour look for `itEditCampaignBtn`. The
  tour now offers its "Edit campaign" step only while the button is visible.
- **Campaign data in the Invitation Tracker page could end its own script
  block.** `it-batches-data` was written with a plain `JSON.stringify`, so a
  campaign message containing `</script>` closed the block early. `<`, `>` and
  `&` are now escaped, for this block and the new row data.
- **Wide tables scrolled sideways inside their cards.** The shared
  `.admin-console-card` is capped at 850px, which left the Invitation Tracker
  table (826px), the Crew Assignments table (865px) and the Permissions table
  (1281px) wider than their scroll wrappers. Each page now raises the cap for
  its own card (`it-card-wide` 1200px, `crew-card-wide` 1000px,
  `perm-card-wide` 1320px). Permissions still scrolls below about 1385px
  viewports, with its permission column pinned.
- **Phones could drag the whole page sideways on the Invitation Tracker,
  Locations & Tasks and Event Types.** The visually-hidden "Actions" column
  label is absolutely positioned; its nearest positioned ancestor was the card,
  outside the scroll wrapper, so the wrapper could not clip it and the page grew
  to the table's width (826, 577 and 443px). `.table-responsive` is now
  `position: relative`.
- **A 4px sideways wobble on phones** on a dozen pages (Roles, Send Reset,
  Attendance, Decently, My Account, Signs...). Below 577px the `.container`
  padding is 0.5rem, but a `.row` directly inside it kept Bootstrap's 0.75rem
  negative margins and poked 4px past the viewport. Those rows now use a 1rem
  gutter.
- **The Invitation Tracker tour never offered its "Remind" step and showed
  "Campaign filter" twice.** The Remind link had no `id` (`itRemindBtn`) for
  the tour to attach to, and the tour listed the campaign-filter step twice
  with the same id; it is now one step, after the summary stats. The table
  step no longer says the rows are "not paginated".

## [2.86.5] — 2026-11-03

Performance and layout-stability pass from the production Lighthouse run of
2026-11-03: compression, self-hosted fonts, and CSS/EJS changes that stop pages
jumping as their data loads. One new dependency (`compression`, so run
`npm ci`); no schema, route or behaviour changes.

### Added
- **Response compression.** `compression` middleware in `index.js` (new
  dependency `compression ^1.8.2`). Text responses are gzip- or
  brotli-compressed; streamed PDFs and images are skipped by the default
  filter. Checked on production: `styles.css` 54,088 → 11,721 bytes and the
  Invitation Tracker page 5,250 KB → 119 KB.
- **Self-hosted fonts.** Archivo and Georama (Fontsource 5.3.0 variable fonts,
  weights 100–900, latin and latin-ext, normal and italic, with their SIL OFL
  licences) are served from `public/fonts/`, with the `@font-face` rules in
  `public/styles/fonts.css`. The 57 views that loaded Google Fonts now preload
  the two main files and link `fonts.css`. `/fonts` is served with a one-year
  `immutable` cache, so rename a file if it is ever replaced. The Content
  Security Policy is unchanged because Google Maps still needs the Google font
  hosts.
- **`tools/lighthouse/cls-probe.mjs`.** Loads pages in a signed-in Chrome and
  reports every layout shift: the element that moved, where it moved from and
  to, and the requests or font loads that finished just before. Raw data goes
  to `tools/lighthouse/reports/cls-<timestamp>/` (git-ignored).
- **`page-fill` body class** (`styles.css`). Keeps `<main>` about one window
  tall, so the footer starts below the fold on pages that fill in their data
  after first paint. Used on Contacts, Notes Report, Shift Alerts, Capacity
  Alerts, System Variables, Oversight Structure, Schedule Rules, the Master
  Conflict Grid and Reports.

### Fixed
- **Layout shift (CLS) on pages that load their data after first paint.**
  Desktop scores from the probe, before → after: Notes Report 0.82 → 0.002,
  Contacts 0.76 → 0.000, Shift Alerts 0.50 → 0.001, Capacity Alerts
  0.35 → 0.034, Master Conflict Grid 0.34 → 0.001, Home 0.28 → 0.076,
  Oversight Structure 0.26 → 0.001, System Variables 0.22 → 0.001, Schedule
  Rules 0.17 → 0.005. On mobile emulation the worst page is the Conflict Grid
  at 0.036. Besides `page-fill`:
  - Home shows a hidden placeholder shaped like the weather widget instead of
    a spinner, so the dashboard no longer drops about 30 px when the forecast
    arrives.
  - Space is reserved for the Capacity Alerts rules table (28rem) and
    kill-switch status line, the System Variables classifications list (21rem)
    and the Schedule Rules list (21rem). The reserved heights are estimates
    for the current data; tune them if the lists are usually much shorter.
  - The Master Conflict Grid's container is full width from the start instead
    of shrinking to its legend and then widening when the grid loads.
  - The Reports page showed a steady desktop shift of 0.114 (the footer
    moving when the web fonts arrived) and now uses `page-fill`.
  - Home can still jump about 31 px (up to 0.076) when the web fonts arrive
    after first paint; it stays under the 0.1 threshold, so it is left as is.
- **Capacity Alerts kill-switch status text** was `text-danger` on the
  pale-red panel, below 4.5:1; it is now `text-danger-emphasis`.

### Changed
- **Brand colour tokens.** 18 hard-coded colours in `blackoutTimeline.css`
  (13), `index.css` (2), `reportsCharts.css` (1) and `styles.css` (2) now use
  `var(--Primary)`, `var(--Secondary)` or `var(--Accent)`.
- **Active link styling.** The global `.nav-link.active` colour rule is scoped
  to `.site-navbar` (nav links and dropdown items) with a separate
  `.nav-tabs .nav-link.active` rule for page tabs, and the
  `.nav-pills .nav-link.active { color: #fff !important }` workaround is gone.
- **Duplicate Font Awesome stylesheet.** The extra `fontawesome.min.css` link
  was removed from 66 views; `all.css` already provides the icons.

## [2.86.4] — 2026-11-03

Third accessibility pass, from the 2.86.3 signed-in Lighthouse (desktop) run.
Markup, CSS and a few script template strings only; no schema, route or
behaviour changes. A re-audit of the 18 affected pages scores 100 on
Accessibility on all of them; the one remaining finding is the Google Maps
marker labels on `/signs/map`, which come from Google's own markup.

### Fixed
- **Form controls without accessible names.** `aria-label` or `for` added to:
  the volunteer picker (Edit Volunteer), the day pickers (My Schedule, Volunteer
  Schedule, Schedule Report), the campaign Response type and Link to event
  selects, the campaign volunteer list (`role="listbox"`), the per-volunteer
  role selects (Roles, 107 on the live data), the volunteer select on each
  Oversight Structure row, the permission toggles (Permission Matrix, 207), and
  the First Name, Last Name, Suffix, Email and Phone fields on My Account.
- **Icon-only buttons without names.** Campaign template edit and delete
  (server-rendered and JS-rendered), Locations edit, Convention Day edit and
  Event Type edit now say what they act on, for example "Edit Thursday".
- **Empty table header cells.** The blank last `<th>` over each action column
  now contains visually hidden "Actions" text (Roles, Locations, Event Types,
  both System Variables tables, Invitation Tracker). The action cells had no
  header, which `td-has-header` reports.
- **Missing `<main>` landmark** on My Schedule, Volunteer Schedule and Schedule
  Report. `<main>` is the existing `.vs-container` / `.report-container`
  element rather than a new wrapper, so the print stylesheets
  (`body > *:not(.vs-container)`) keep working.
- **Heading order.** Create Profile cards, Convention Day cards (Timelines) and
  the Signs Map sidebar sections no longer skip from `h1` to `h3`/`h6`. The
  tags changed; sizes are unchanged (`.account-card h2` in
  `createProfileLaunch.css`, the existing `h6` class on the day cards, and the
  explicit `font-size` on `.signs-sidebar-section-title`).
- **Lessons Learned status pills** had `role="tablist"` with no `role="tab"`
  children. The list now has a plain label, and the selected pill is marked
  with `aria-current` (set in markup and updated in `lessonsLearned.js`).

### Changed
- **Notes Report cards** (`role="button"`) no longer carry an `aria-label` such
  as "View note for Jane Doe". It did not contain the card's visible text,
  which `label-content-name-mismatch` flags; the accessible name now comes from
  the card's own text. Screen readers lose the "View note for" prefix.

## [2.86.3] — 2026-11-03

Console errors and blocked handlers found by the signed-in Lighthouse audits.
Mostly JavaScript and template fixes; one new database table (migrations below).

### Added
- **`capacity_alert_settings` table**
  (`scripts/migrations/add_capacity_alert_settings.dbo.sql` and `.demo.sql`).
  The kill-switch code in `lib/dbSync.js` (v2.81.0) read this single-row table,
  but no migration existed, so on databases without it the Capacity Alerts page
  failed to load the switch and the alert evaluator skipped every alert.
  Seeded with the kill switch ON; turn it off from the Capacity Alerts page
  when alerts should start.

### Fixed
- **Inline event handlers blocked by the Content Security Policy** replaced
  with listeners in the page scripts: "Edit this volunteer" in the
  duplicate-volunteer popup (Create Volunteer), the lessons-learned year
  picker, and the "Manage" link on the Master Conflict Grid's rules bar.
- **Capacity Alerts page.** The CSRF token was printed by an inline script the
  policy blocked, so saves from the page would have been rejected; it now
  comes from a `csrf-token` meta tag. The stylesheet link pointed at
  `/css/capacityAlerts.css` (404); it is now `/styles/capacityAlerts.css`.
- **Invitation Tracker.** `updateAddVolunteersLink()` and
  `updateRemindButton()` used `familyRootVal`, which only exists inside
  `applyFilters()`, throwing a `ReferenceError` on load. The Remind button and
  Add volunteers link now update with the selected campaign.
- **Privacy and Terms** loaded `cookieConsent.js` twice (once in the shared
  footer); the duplicate include is removed.

## [2.86.2] — 2026-11-03

Second accessibility pass, from signed-in Lighthouse audits of 44 pages (desktop
and mobile). Markup and CSS only, plus a developer audit tool; no schema,
route or behaviour changes.

### Added
- **`tools/lighthouse/`** — a standalone Lighthouse runner with its own
  `package.json`, lockfile and `.gitignore`. It opens a clean Chrome profile,
  waits for you to sign in, reads `/sitemap` and audits every page it lists,
  writing per-page JSON plus `summary.md` / `summary.json` to a git-ignored
  `reports/` folder. Options: `--form-factor desktop|mobile|both`, `--only`,
  `--urls`, `--base`. If Chrome cannot reach the server (for example while
  nodemon restarts it), the page is retried once after waiting up to 60 s.
- `--bs-code-color: #b02a6b` in the `styles.css` `:root` (5.8:1 on light
  surfaces; Bootstrap's default pink is 4.2:1).

### Changed
- **Accordion translucency moved off text.** `.accordion-item` carries the
  80% background (`color-mix`) and `.accordion-body` is transparent; neither
  sets `opacity`. This completes the change described under 2.86.1, which had
  not actually been applied. The My Account summary card's accordion keeps its
  solid `--Background`.
- Master Conflict Grid "Run Analysis" button uses `--Secondary` and darkens to
  `--Primary` on hover instead of fading. It had measured 3.6:1 because its
  accordion item rendered at 80% opacity.
- Scheduler Report "KA" role badge text is black on cyan (1.95:1 → 10.7:1).
- `nodemon.json` ignores `tools/*`, so audit reports no longer restart the dev
  server; `.dockerignore` excludes `tools/` from the image.

### Fixed
- Dashboard day-navigation arrows had no accessible name; they now carry
  `aria-label`s ("Previous day" / "Next day").
- The five Scheduler sidebar filters (rank, department, usage, gender, sort)
  had no labels.
- Logged-out home page: the three feature-card titles jumped from `h2` to
  `h4`; they are now `h3.h4`, with the same appearance.
- Inline `<code>` text on Magic Links failed contrast (4.2:1).

## [2.86.1] — 2026-10-30

Accessibility pass from a Lighthouse audit plus a 38-page signed-in contrast
survey. CSS and markup only, apart from one chart colour string; no schema,
route or behaviour changes.

### Added
- **Shared contrast tokens** in the `styles.css` `:root`: `--ui-muted` /
  `--ui-muted-rgb` (`#565e64`), `--ui-link` / `--ui-link-hover`
  (`#0a58ca` / `#084298`) and `--scrim-navy`. Bootstrap's `--bs-link-color*`
  variables now follow `--ui-link`.
- **`.page-header-glass`** — one shared panel (white at 85%, the same glass
  as the cards) for page titles and section headings that sit directly on the
  background photo. Applied to Maps, Schedules, Notes Report, Reports, Master
  Conflict Grid, Schedule Analysis Rules, System Variables and both Lessons
  Learned pages, plus the section headings on Maps and Schedules.
- Styles for `.nr-badge--sms` (navy pill) and `.nr-badge--sms-category`
  (gray tint) in `notesReport.css`.

### Changed
- **Translucency moved off text.** `.form-entry` no longer sets
  `opacity: 0.75`; the card and its header carry the 85% white background
  instead. Accordion items and bodies, and the scheduler's "Columns:" label,
  likewise stop fading their text.
- **Bootstrap stock colours used as text on light or glass surfaces** are
  darkened to a shade of the same hue: `.text-secondary` and
  `.btn-outline-secondary` use `--ui-muted`; `.btn-outline-primary` uses
  `--ui-link`; `.btn-outline-danger` is `#b02a37`; `.btn-outline-warning` is
  `#664d03`; links inside `.form-entry` use `--ui-link`.
- Home hero: the "Get started" hint and the sign-in line sit in one navy scrim
  pill (`.hero-cta-note`, one wrapper div in `index.ejs`) with white text.
- Cookie banner: "Essential Only" button text is `#084298`; on phones the
  text block no longer uses its `flex-basis` as a height.
- Operations menu sub-labels (`.ot-nav-group-label`) raised to 80% alpha.
- Master Conflict Grid: day 1–3 header colours darkened (`#4470a9`,
  `#49805a`, `#936e2e`) and the SC/PC cell and legend swatch set to
  `#cc3c4b`; white text is now at least 4.6:1 on all of them.
- Dashboard weather lows use `--Primary`; Schedules and Maps tile dates and
  sizes and the Enhanced account badge use `--ui-muted`.
- Scheduler D/P crew badge uses black text on orange, as the MS badge does.
- "Coming soon" tiles on the Operations hub keep full-strength text and dim
  only the icon, with a dashed border.
- Footer "Report a Bug" link `opacity` 0.6 → 0.85.
- Guided tours: the cancel × is white and the Back button uses `#ced4da` on
  the navy footer.
- Dashboard oversight charts: default text colour `#6b7280` → `#374151`.

### Fixed
- **Notes Report SMS and AI-category badges were invisible.** The classes had
  no styles, so Bootstrap's white badge text rendered on a transparent
  background.
- Pill tabs (e.g. the active *Proposed* tab on Lessons Learned) showed navy
  text on bright blue because the navbar's `.nav-link.active` rule reached
  them; `.nav-pills .nav-link.active` now sets white text.
- Page titles, subtitles and section headings rendering near-black directly on
  the blue background photo (see `.page-header-glass` above).

## [2.86.0] — 2026-10-13

### Added
- **Per-environment branding layer (`lib/branding.js`).** The demo site
  (`demo.albanyjwparking.org`) now presents as a neutral product —
  *Volunteer Parking Coordinator* serving the *Albany Summer Convention* —
  while production wording is unchanged. Two mechanisms:
  - Named values (`siteName`, `conventionName`, `conventionShortName`,
    `conventionLabel`, `teamSignature`, `aiOrgDescription`, `venueExample`,
    `showFaithDisclaimer`, `demoNotice`) for strings used everywhere.
  - `brand.text()` / `bt()` — templates and JS keep production wording
    verbatim and wrap it; on the demo a single term table (`DEMO_TERMS`)
    rewrites faith-specific terms, longest phrase first, whole words only.
    `bt(text, demoOverride)` supplies an exact demo string where term
    rewriting doesn't fit (e.g. the *Congregation* privilege group →
    *Leadership*).
  - `getBrand()` reads the same `AsyncLocalStorage` demo flag as
    `lib/sql.js`, so lib and route code need no `req`.
    `middleware/demoContext.js` exposes `res.locals.brand` and
    `res.locals.bt` to every view; client JS gets `brand.client` via the new
    `views/partials/brandData.ejs` data island and `public/js/brand.js`.
- **Demo Maps sample tiles** (`src/config/demoMaps.js`). On the demo the Maps
  page shows descriptive sample cards ("Sample — available in the live
  system") instead of linking to synced files.
- **Live demo PDFs.** `GET /schedule/demo-pdf/:dayId` (demo only) renders a
  schedule PDF on request from demo data; on the demo,
  `GET /lessons-learned/pdf/:year` renders the report live instead of reading
  the blob.
- **`scripts/migrations/demo_neutral_branding_demo.sql`** — demo-only, data-only
  migration that audits every demo text column for faith-specific wording and
  rewrites a fixed phrase list. Dry run by default (`@apply = 0`). No `dbo`
  counterpart by design.

### Changed
- **Demo wording across the app:** header brand and all page `<title>`s, home
  banners, registration (*Spiritual Info* → *Volunteer Qualifications*,
  *Congregation* → *Home Team*, privilege labels → Bronze/Silver/Gold
  Certified, Assistant Lead, Team Lead, Advanced Training), My Account,
  Volunteer Account Oversight, Create Volunteer, Reports charts and
  missing-field badges, Send Links, Site Map descriptions, guided tours,
  privacy and terms pages, SMS/email copy, and the three AI system prompts.
- The footer, privacy and terms JW.org disclaimer renders on production only;
  the demo shows *"Demo environment — all names and data are fictional."*
- `scripts/seedDemo.js` / `scripts/anonymizeSeed.js` seed neutral names
  ("Millhaven Community Center", "2026 Albany Summer Convention Parking").
- `dev:full` no longer forces `--shell=bash` (broke on Windows) and runs the
  existing `dev` / `dev:sms` scripts so `set-local-env.js` loads.

### Fixed
- **Demo could send real SMS.** `sendAlertSms()` (shift-alert *Send now*,
  rendezvous updates) had no demo guard; it now mirrors `lib/messaging.js`
  and suppresses sends in demo context.
- **Demo publishes could overwrite production files.** Sign-map
  (`Sign_Placement_Map.pdf`) and Lessons Learned (fixed per-year blob path)
  publishes target names shared with production; schedule publish and the
  Maps sync also wrote to shared SharePoint / Blob Storage. All four are now
  simulated on the demo, and the demo never streams files from shared blob
  storage (`/maps/file/*`, `/schedule/pdf/*` return 404).
- **Demo PDFs rendered production data.** Puppeteer loads `/internal/pdf/*`
  over loopback, which never matched the demo hostname. Generators now append
  `?demo=1` during demo requests; `demoContextMiddleware` honours it only for
  `/internal/pdf/*` from a loopback socket.
- `lessonsLearnedResources.ejs` `<title>` rendered a literal `\u2014`.

## [2.85.0] — 2026-07-31

### Removed
- **AI interpretation of overseer free text in the scheduling constraint panel.**
  The panel's *Interpret Constraint* box let an overseer type a plain-English
  constraint and spend a GPT-4o call converting it into a day and time range.
  It never earned its keep: an overseer who can describe a constraint already
  knows the day and time, and could enter it directly in the blackout modal in
  fewer clicks. Two structural problems made it worse — the box was only
  reachable when an *unrelated* suggestion already existed (the context-menu
  item is gated on `pendingConstraints > 0`), and interpreting appended a
  **second** suggestion rather than resolving the one on screen, leaving the
  original still pending. AI interpretation remains where it has real value:
  intake-note analysis and inbound-SMS analysis, which parse unstructured text
  nobody has read yet.
  - Deleted `lib/constraintInterpreter.js` (`interpretConstraint`,
    `buildDayContext`) — `constraintRoutes.js` was its only consumer.
  - Removed `POST /api/constraints/:volunteerId/interpret` and
    `POST /api/constraints/:volunteerId/suggestions`.
  - Removed `_buildInterpretForm`, `_onInterpret`, and
    `_buildInterpretPreviewHtml` from `public/js/schedulerConstraintPanel.js`.
  - The panel is now review-and-apply only: review, edit day/time inline if
    unresolved, then Apply or dismiss.

### Unchanged (deliberately)
- `createAiBlackoutSuggestion()` stays in `lib/dbSync.js` — the note and SMS
  producers still call it. `source_type = 'overseer'` becomes an unused enum
  value; no migration and no data cleanup required.
- The `pendingConstraints > 0` gate on the scheduler context-menu item is now
  *correct* rather than a bug. A review-only panel should open only when there
  is something to review.

## [2.84.0] — 2026-07-31

### Added
- **Bulk publish for Lessons Learned.** The *Accepted* tab now shows a
  checkbox on each card plus a select-all bar. `POST /api/lessons-learned/
  publish-selected` promotes every selected lesson in one `OPENJSON`-driven
  `UPDATE` and regenerates the consolidated PDF **once** for the whole batch.
  Previously the only route from approved to published was the per-lesson
  publish modal, which fired a full Puppeteer render per lesson — publishing
  ten lessons meant ten complete rebuilds of the same report.
- **Delete a lesson at any stage** (OVERSEER+), behind a confirmation modal.
  `DELETE /api/lessons-learned/:id` deletes photo blobs *before* the row,
  because `FK_llp_lesson` cascades the `lessons_learned_photos` rows away and
  those rows hold the only record of the blob names — deleting in the other
  order orphans the files in the `lessons-learned` container permanently.
  Deleting a published lesson regenerates the year's PDF so the distributed
  report matches the database.
- **Un-publish and un-accept.** `POST /api/lessons-learned/:id/unpublish`
  returns a published lesson to *approved* and regenerates the report;
  `POST /api/lessons-learned/:id/unapprove` returns an accepted lesson to
  *submitted*. New `revertLessonStatus()` in `lib/dbSync.js` clears the audit
  stamps for every stage at or above the target, so a reverted lesson can no
  longer claim a publication it doesn't hold. The original approver is
  preserved when reverting only the publication.
- **Audience flags — Internal / Committee.** New `is_internal` and
  `is_committee` BIT columns on `lessons_learned` (both schemas), toggled from
  checkboxes in the expanded card detail (OVERSEER+) and surfaced as badges in
  the card summary. A lesson may be either or both, never neither — enforced
  by `CK_ll_audience` rather than by application code alone. Existing rows
  default to internal. Migration: `scripts/migrations/lessons-learned-audience.sql`.
- **Audience filter** (All / Internal / Committee) in the Lessons Learned
  toolbar. Inclusive rather than exclusive: a lesson flagged both appears
  under either filter. Applied only to the browser-facing list route — the
  Puppeteer render source and the batch-publish precondition check
  deliberately ignore it so report contents are never inherited from view state.

### Fixed
- **Published report PDF returned 404 behind Azure App Service.** The proxy
  route was `GET /lessons-learned/pdf/:blobName`, and blob names contain
  slashes (`reports/lessons-learned/lessons-learned-<year>.pdf`). Links
  percent-encoded them, but the App Service front end normalizes `%2F` into a
  literal separator before Express matches, so the single-segment param never
  matched and the request fell through to the default 404 handler — confirmed
  by an unauthenticated request returning 404 instead of the 401 `requireAuth`
  would have produced. Re-keyed to `GET /lessons-learned/pdf/:year`, resolving
  the blob name server-side. Also stops callers naming arbitrary blobs in the
  `published-files` container.
- **`batchPublish` sent a double-encoded request body.** `apiFetch()` already
  runs `JSON.stringify` on `opts.body`, and the caller passed an
  already-stringified object, so `req.body` arrived as a string and
  `Number(req.body.year)` evaluated to `NaN`. The route's
  `new Date().getFullYear()` fallback masked it — Re-generate silently rebuilt
  the current year regardless of which year was selected.

## [2.83.1] — 2026-07-05

### Fixed
- **Maps sync 500 error on `/api/maps/sync` and Sync Now.**
  `deleteMapFilesNotInSourceIds()` in `lib/dbSync.js` used a SQL Server
  table-valued parameter (`sql.Table`), which requires a `CREATE TYPE ...
  AS TABLE` declared on the server first — never added to the migration.
  Any sync that found at least one file would throw. Rewrote it to pass
  the ID list as JSON and unpack it with `OPENJSON` instead, which needs
  no server-side type.
- **Republishing a Sign Map created a new file instead of replacing the
  old one.** `lib/publishSignMap.js` built a date-stamped filename
  (`Sign_Placement_Map_<date>.pdf`), so publishing on a different day
  uploaded to a new SharePoint path with a new item ID, leaving prior
  days' PDFs behind in the `Sign Maps` folder instead of being replaced
  — and, since the new Maps sync mirrors that folder, they'd start
  piling up on the Maps page too. Now always publishes as a fixed
  `Sign_Placement_Map.pdf`, so every republish overwrites the same
  SharePoint item (same Graph item ID) and correctly replaces the
  previous file everywhere it's mirrored.

### Changed
- **Sync Now button style** on the Maps page changed from outline to
  solid (`btn-primary`).

## [2.83.0] — 2026-07-05

### Changed
- **Maps resources page now serves files from Blob Storage instead of
  live SharePoint links.** New `map_files` table (both `dbo`/`demo`)
  tracks a synced copy of each file in the SharePoint "Maps" folder.
  `lib/mapsSync.js` diffs the SharePoint listing against `map_files` by
  `source_item_id` + `lastModifiedDateTime`, downloads new/changed files
  via a new `downloadOneDriveFileContent()` in `graphClient.js`, and
  uploads them to the new `maps-files` blob container (`uploadMapFile()`,
  `streamMapFileToResponse()`, `deleteMapFileBlob()` in `blobStorage.js`).
  Files removed from SharePoint are removed from Blob + `map_files` too.
  `routes/mapsRoutes.js` now reads from `map_files` instead of calling
  Graph live, and serves files through `/maps/file/:blobName` (gated by
  `viewMaps`, same as the page itself) instead of linking to SharePoint.
  The sync runs automatically every 30 minutes
  (`startMapsSyncInterval()`, wired up in `index.js`) and can also be
  triggered on demand via a "Sync Now" button on the Maps page, visible
  to `accessAdminConsole` users, which POSTs to the new
  `/api/maps/sync` route.
- **Lessons Learned resources page no longer links to SharePoint.**
  Removed the "Open in SharePoint" button from
  `views/lessonsLearnedResources.ejs` — the adjacent "Download PDF"
  button was already blob-backed, making the SharePoint link redundant.

### Fixed
- **Shift alert scheduler shutdown handle was never actually captured.**
  `index.js` declared `let alertScheduler = null;` at module scope for
  graceful-shutdown use, but the startup block re-declared it with
  `const alertScheduler = startAlertScheduler(...)`, shadowing the outer
  variable. `SIGINT`/`SIGTERM` handlers checking `if (alertScheduler)`
  always saw `null` and never called `.stop()`. Now assigns to the
  existing outer variable instead of re-declaring it.

## [2.82.0] — 2026-07-05

### Added
- **Scheduler column layout now persists server-side.** New
  `scheduler_column_prefs` JSON column on `volunteer_in`, with
  `getSchedulerColumnPrefs()` / `updateSchedulerColumnPrefs()` in
  `dbSync.js` and `GET`/`PUT /api/scheduler/column-prefs` routes.
  The department column order and hide/show state from the "Columns:"
  toggle pills in the day banner — previously reset every time a day
  was picked — now survive across day changes, sessions, and machines,
  since they're tied to the volunteer's account.
- **Scheduler auto-opens to today's convention day.** On page load,
  `scheduler.js` checks the embedded convention-days data for a day
  matching today's date and auto-selects it in the day picker, exactly
  as if it had been picked manually. Only runs once on initial load —
  manually switching days mid-visit is never overridden.

### Changed
- **Report and Publish no longer require a day to be selected in the
  scheduler.** Both previously lived inside the per-day banner, which
  only exists once a day is picked and its grid loads — hiding them
  unnecessarily, since neither is actually tied to whatever day happens
  to be loaded (Report has its own day-picker; Publish lists every
  convention day in its own modal). Moved both into the persistent
  sidebar header. `GET /oversight/tools/scheduler/report` now defaults
  to today's convention day (or the first schedulable day) when no
  `dayId` is given, instead of redirecting away.

## [2.81.2] — 2026-07-05

### Fixed
- **Scheduler check-in badges not displaying and crew attendance report
  totals not populating.** `getAttendanceReportForDay()` computed
  `invited_count`/`no_show_count` off `dbo.invitations` alone, so a
  volunteer holding a Scheduler `shift_slot_assignments` slot without a
  formal invitation was invisible to the report. Rewrote the query to
  join against a combined "expected" set (Scheduler slot assignments
  UNIONed with non-revoked invitations), mirroring the same pattern
  already used in `getShiftAttendanceData()`.
- **AJAX/API calls on session or CSRF expiry silently failed with no
  visible error.** The global error handler always rendered an HTML
  page on CSRF/500 errors, which client-side `res.json().catch(() => ({}))`
  calls swallow with no feedback to the user. Added `_wantsJsonError()`
  to `index.js` to detect AJAX/API requests and return a proper JSON
  error response instead.
- Added `sessionKeepAlive.js` to `attendanceCheckin.ejs` and
  `scheduler.ejs` so sessions don't expire mid-shift during live events.

## [2.81.1] — 2026-07-03

### Fixed
- **Capacity alert kill switch and bulk enable/disable returned "missing
  required field."** `PUT /api/capacity-alerts/:id` (existing rule-edit
  route) was registered before the new `PUT /api/capacity-alerts/bulk-active`
  and `PUT /api/capacity-alerts/kill-switch` routes. Express matches
  routes in registration order, and `:id` is a bare string param that
  matched the literal paths "bulk-active" and "kill-switch" first
  (`Number("bulk-active")` is `NaN`, tripping the rule-edit route's own
  required-field check). Reordered so the more specific literal routes
  are registered before the `:id` routes.

## [2.81.0] — 2026-07-03

### Added
- **Capacity alert kill switch.** A single global flag
  (`capacity_alert_settings`, one row) that pauses every capacity alert
  immediately across all locations, regardless of individual rules'
  active/is_armed state. Checked first in `evaluateCapacityAlerts()` and
  fails CLOSED on read error — silence is the safe default. Surfaced as
  a red panel at the top of the Capacity Alerts page with a confirmation
  prompt on either toggle direction and a status line showing who paused
  it and when.
- **Bulk enable/disable for capacity alert rules.** Checkbox column plus
  a header select-all on the rules table; checking any rows reveals an
  Enable Selected / Disable Selected toolbar. New
  `PUT /api/capacity-alerts/bulk-active` route and
  `bulkSetCapacityAlertRulesActive()`.
- **Capacity alert resend cooldown.** `disarmCapacityAlertRule()` now
  also enforces a 5-minute minimum interval between sends
  (`CAPACITY_ALERT_COOLDOWN_MINUTES`, tracked via a new `last_sent_at`
  column), atomically in the same conditional `UPDATE` that claims the
  rule. This is deliberately redundant with `is_armed` — a second,
  independent line of defense after a 2026-07-03 incident where
  `is_armed` alone let a rule re-fire continuously for ~2.5 hours.

### Fixed
- **Shift alert schedule fired 3 days early, suppressing its real run.**
  Schedule 8 ("Today's Shifts", `same_day`) fired once under a since-corrected
  `fire_date`, logging ~250 volunteer+shift pairs as "sent." When its
  `fire_date` was corrected to the intended day, the dedup guard in
  `getShiftsForAlertBurst()` still saw those pairs as already handled and
  skipped nearly all of them, so the real same-day run only reached 4
  stragglers. `updateAlertSchedule()` now clears the schedule's
  `shift_alert_log` automatically whenever `fire_date` changes, so a
  correction actually takes effect.

## [2.80.2] — 2026-07-03

### Fixed
- **Capacity alerts fired repeatedly on the same threshold crossing.**
  `evaluateCapacityAlerts()` disarmed a rule only *after* its SMS send
  loop finished, so an overlapping heartbeat (e.g. Twilio latency pushing
  a send past the 60-second heartbeat interval) could read `is_armed`
  as still true and fire a duplicate blast. `disarmCapacityAlertRule()`
  is now an atomic conditional `UPDATE ... WHERE is_armed = 1` that
  reports whether it won the race; the rule is claimed *before* any SMS
  is sent, so only one concurrent evaluation can ever fire it.
- **Manual parking-count entry could silently double the running total.**
  Both the bottom "Manual Count Submission" panel and the quarter-hour
  alarm modal treat their input as a DELTA to fold into the running
  total, but a counter re-entering the currently-displayed total (rather
  than a real increment) would double it. Both paths now warn with the
  resulting total spelled out before submitting a suspiciously large
  delta (`isSuspiciousManualDelta()`, ≥ 50% of the current total), and
  both manual-entry `<input>` fields now set `autocomplete="off"`.
- **Garage capacity chart tooltip showed cumulative stack values as if
  they were each entrance's own count.** `countReport.js` builds
  stacked-area chart data as manually-accumulated cumulative values so
  the fills nest correctly, but the tooltip printed that cumulative
  value directly under each entrance's label — e.g. a sub-location deep
  in the stack could show 1,000+ even though its actual count was in the
  dozens. The tooltip now subtracts the previous sub-location's
  cumulative value at the same point to show each entrance's true
  individual count; the `Total` line is unaffected since it was already
  correct.
- **Data repair:** several `parking_counts` rows at OGS Parking Garage
  (Hamilton St) and MVP Garage (Market St) inflated by the manual-entry
  doubling bug above were corrected for 2026-07-03 via a one-off
  session-aware repair script (see `scripts/` history for this date).

## [2.80.1] — 2026-07-02

### Fixed
- **Check-In Tool showed no volunteers for Scheduler-assigned shifts.**
  `getShiftAttendanceData()` sourced its "who's expected" list entirely
  from `dbo.invitations` — the campaign/RSVP-invite table. But the
  Scheduler (drag-and-drop assignment, "Apply to Other Shifts," etc.)
  writes directly to `shift_slot_assignments` and never touches
  `invitations`, so any shift populated purely through the Scheduler had
  zero rows to show. Rewrote the query to source the expected-volunteer
  list from `shift_slot_assignments`/`schedule_assignments` (matching the
  pattern `getPublishNotificationData()` already uses), unioned with
  `invitations` so campaign-invited volunteers still show up too. RSVP
  response/channel now attach via a LEFT JOIN annotation rather than
  gating inclusion. `getAttendanceDayData()` (the no-shifts-defined path)
  was left as-is — there's no Scheduler-equivalent data source for a day
  with no shift structure to fix it *to*.

## [2.80.0] — 2026-07-02

### Added
- **Magic-link login for shared accounts.** New passwordless login path
  for shared operational accounts (e.g. COUNTER stations) via a printed
  QR code. `dbo.magic_login_tokens` (+ `demo` mirror) stores only a
  SHA-256 hash of each token, never the raw value. `GET /login/magic/:token`
  establishes a session identically to password login — both now flow
  through a shared `_establishSession()` helper in `accountRoutes.js` so
  the two paths can't drift apart. `scripts/generateMagicLink.js` generates
  a token, persists its hash, and writes a scannable QR PNG. Tokens never
  expire until manually revoked. New Oversight Tools "Magic Links" page
  (`/oversight/tools/magic-links`, ADMIN-gated) lists all tokens across all
  volunteers with one-click revoke.

### Fixed
- **Magic-link error responses could 500.** The new `GET /login/magic/:token`
  route called `req.csrfToken()` in its error-render branches without
  `csrfProtection` in its middleware chain, which would throw on any
  invalid/revoked/expired token instead of showing the intended error page.
  Fixed before first production deploy.

## [2.79.0] — 2026-07-02

### Added
- **Contact Directory report.** New `/oversight/tools/contacts` page listing
  name, email, and phone for every volunteer with a completed registration.
  Sortable columns, live search, and an optional Print button gated on the
  `printUserData` permission (OVERSEER+). Gated on the `viewVolunteerInfo`
  permission (KEYMAN+), reusing `getVolunteersForMessaging()` for data.
  Added a card to the Volunteer Management section of Operations, and
  extended that section's visibility gate so KEYMAN can now see it.

### Changed
- **Rendezvous points — KEYMAN can now create, not just edit.**
  `POST /api/rendezvous` previously required `manageShifts` (OVERSEER+);
  it now requires `editRendezvous` (KEYMAN+), matching every other
  rendezvous route.

### Fixed
- **Parking Counter — manual submission button off-screen on mobile.**
  `<input type="number">` in the Manual Count Submission accordion was
  reserving hidden width for its spinner controls on some mobile browsers,
  pushing the Submit button past the edge of the viewport. Removed the
  spinner via `appearance: textfield`, and added a `flex-wrap` fallback so
  the row degrades gracefully instead of overflowing.
- **Upgrade Account link permanently unreachable.** In `header.ejs`,
  `showUpgrade` (`navState.canUpgrade`, i.e. `!isLoggedIn`) gated a link
  nested inside the logged-in-only My Account dropdown — a condition that
  could never be true where it was placed, so the link never rendered for
  anyone. Moved it to the logged-out nav block next to Login / Create
  Profile, where `/upgrade`'s self-service (no-auth) lookup flow actually
  applies.

## [2.78.0] — 2026-07-01

### Added
- **Guided tours — near-universal coverage.** Added first-visit Shepherd.js
  tours to 19 pages that previously had none: Shift Alerts, Capacity Alerts,
  Master Conflict Grid, Rendezvous Points, Volunteer Schedule (shared by
  `/my-schedule` and `/oversight/tools/volunteer-schedule`), Schedule
  Analysis Rules, Notes Report, Lessons Learned, System Variables,
  Permission Matrix, Oversight Structure, Send Reset Link, Create Volunteer,
  Maps, Schedules, My Account, Parking Counter, Export to Decently, and
  Import from Decently. Registered each with a `tourId` in `sitemap.json`.
  - Multi-tab pages (Shift Alerts, Notes Report) use a new `activateTab()`
    helper so a tour step can switch tabs and wait for `shown.bs.tab` before
    attaching, regardless of which tab was active when the tour started.
  - Parking Counter's tour is state-aware — detects whether the setup panel
    or the active counting panel is showing and builds a short, deliberately
    brief path for each, respecting the page's phone-first, high-focus
    field-use context rather than a long walkthrough.
  - Continue Registration intentionally excluded — it's a pre-login page
    with no header/nav include, so `#tourTriggerBtn` never exists there.
  - Discovered along the way and fixed as part of this rollout: the sign
    tours (`signsBuilderTour.js`, `signsListTour.js`, `signsMapTour.js`)
    already existed on disk but were undocumented in `README.md`.
- **Rendezvous "Apply to Other Shifts."** Copies an existing rendezvous
  point's description, address, floor, and GPS coordinates to other
  schedule assignments at the same location, across any shift type or day.
  Photos are intentionally never copied — clearing a photo deletes the
  underlying blob, so sharing a blob reference across records would risk
  breaking other rendezvous points' photos.
  - New `getAssignmentsAtLocationForYear()` in `dbSync.js`.
  - New `GET /api/rendezvous/:id/apply-candidates` (lists other assignments
    at the location, flagging ones that already have their own rendezvous
    point) and `POST /api/rendezvous/:id/apply-to` (applies the copy,
    creating a new record or updating an existing one per target; existing
    photos on a target are left untouched). Gated at `manageShifts`
    (OVERSEER+).
  - New picker UI in the shared `rendezvous.js` panel, so the feature is
    available from all three surfaces that use it: the Rendezvous landing
    page, the Scheduler context menu, and Timelines.
- **Rendezvous Points card in Oversight Tools.** The Scheduling section of
  the Oversight Tools hub had no card linking to `/oversight/tools/rendezvous`
  — the page was only reachable via Site Map or a direct URL. Added a card
  gated on the same `editRendezvous` permission the page itself requires.
- **Scheduler Report registered in `sitemap.json`.** The page
  (`/oversight/tools/scheduler/report`) was fully built and functional but
  absent from Site Map entirely.

### Fixed
- **`getRegisteredVolunteers()` silently excluded some completed
  volunteers from the Send Reset Link page.** The query required both
  `registration_status = 'completed'` AND `accountType = 'registered'`, but
  those two fields don't always move together — `assignDeskRole()` (and
  potentially other completion paths) updates `registration_status` without
  touching `accountType`. A volunteer promoted that way became invisible on
  Send Reset Link entirely: not in the Draft tab (status is no longer
  `'draft'`) and not in Registered (accountType isn't `'registered'`) —
  exactly the volunteers most likely to need a password link, since they
  never set one themselves. Removed the `accountType` filter (and a
  redundant dead `registration_status <> 'archived'` clause) so the query
  matches its own documented intent: every completed volunteer with contact
  info on file.
- **Rendezvous points could show "this shift is well underway" for shifts
  still in the future.** `rendezvousLanding.js` checked
  `rv.start_time instanceof Date || typeof rv.start_time === "object"` to
  decide how to parse the shift start time, but after the JSON round-trip
  from the API, `start_time` always arrives as a string — the check could
  never actually pass. It fell through to a naive `.slice(0, 5)` on an
  epoch-anchored ISO string like `"1970-01-01T07:00:00.000Z"`, producing
  garbage (`"1970-"`) instead of a time. That fed into `_timeGuard()` in
  `rendezvous.js` as `NaN`, and `NaN` fails every numeric comparison in that
  function's if/else chain — so it silently fell through to the final
  `return`, which was the most restrictive state (`lock`), rather than a
  safe default. Fixed the parsing to key off `.includes("T")` (matching the
  pattern already used in `shiftAlerts.js`'s `fmtShiftTime()`), and added an
  explicit `Number.isNaN(mins)` check in `_timeGuard()` that fails open
  (`"free"`) instead of defaulting to `"lock"`, so a similar data-shape
  surprise in the future can't silently block editing again.
- **Rendezvous popup could be pushed off-screen with the title
  unreachable.** `_positionEl()`'s bottom-overflow correction flipped the
  panel's `top` to `y - height` with no floor, so on a click near the top of
  a tall panel the header could end up above the viewport entirely. Clamped
  to `Math.max(8, y - height)`.
- **Rendezvous popup had no internal scroll.** `.rv-panel` was
  `position: fixed` with no `max-height`, so once "Apply to Other Shifts"
  made the panel taller, content could extend past the bottom of the screen
  with no way to reach it — the panel didn't scroll internally, and being
  fixed-position, the page scrolling past it didn't help either. Added
  `max-height: calc(100vh - 32px)` with the header fixed and `.rv-panel-body`
  as the scrollable region (`overflow-y: auto`), plus
  `overscroll-behavior: contain` so scrolling inside the panel doesn't chain
  into the page behind it.
- **Rendezvous Points page card was capped at a fixed 500px width.** A
  shared global rule (`.entry-card, .card.shadow-lg { max-width: 500px; }`)
  intended for narrow single-column auth/entry forms was colliding with
  this page purely because its card used the same `card shadow-lg` class
  combination, leaving it pinned to the left edge of its (correctly
  centered) column with ~540px of empty space to the right. Added a
  page-specific `rv-page-card` class with a scoped override, without
  touching the shared rule other pages rely on.
- **Schedule Analysis accordion shell regression on the Master Conflict
  Grid.** `conflictGrid.ejs` had regressed to a bare
  `<div id="svPanelMount">`, missing the surrounding Bootstrap accordion
  (`#svAccordion`, `#svRunBtn`, `#svAccordionMeta`, `#svAccordionBody`) that
  `scheduleViolationsPanel.js` was already written against. Its own header
  comment even says the accordion shell lives in `conflictGrid.ejs`. With
  the shell missing, there was no visible "Run Analysis" trigger and the
  header meta line (run date, violation counts) could never render, though
  the code degraded gracefully (`?.` guards) rather than throwing. Restored
  the accordion markup.
- **`sitemap.json` `tourId` values didn't match their tour files'
  `registerTour()` keys.** Nine entries used kebab-case
  (`signs-list`, `signs-builder`, `signs-map`, `oversight-tools`,
  `campaign-center`, `invitation-tracker`, `crew-matrix`,
  `attendance-checkin`, `attendance-report`) while the actual
  `registerTour()` calls in code use camelCase. Harmless today since nothing
  currently reads `sitemap.json`'s `tourId` field at runtime, but would
  silently fail to match if that field is ever wired into a UI. Aligned all
  nine to the code's naming.
- **`attendanceReportTour.js` never registered its first-visit prompt.**
  `initAttendanceReportTour()` built the tour and wired the manual trigger
  button, but never called `registerTour()` — the prompt could never fire
  for new visitors, only the manual "Take a tour" click worked.
- **`volunteersTour.js` threw a `ReferenceError` on every page load.**
  `registerTour("volunteers", buildVolunteersTour)` referenced a function
  that was never defined in the file (only `buildFullTour()` and
  `buildSelectorTour()` existed), throwing immediately and killing the
  first-visit prompt for that page (manual click still worked since the
  listener was bound before the throw). Fixed by wrapping the existing
  view-detection logic into a proper `buildFn`.
- **My Account page had no header or navigation at all.** Unlike every
  other authenticated personal page (My Schedule, Volunteer Schedule),
  `myAccount.ejs` never included `partials/header.ejs` — despite being a
  normal logged-in page (`data-authed="true"`) reached via the header's "My
  Account" dropdown link. Once there, a volunteer had no way to navigate
  elsewhere except the page's own "Return Home" button or the browser back
  button. Added the missing include.
- **Timelines rendezvous pin badge ignored actual state.** The map-pin icon
  on assignment badges was hardcoded `text-primary` (blue) regardless of
  whether a rendezvous point was actually set for that assignment — there
  was no client-side check at all. Added `preloadRendezvousForDay()` /
  `getCachedRendezvous()` calls (already exported from `rendezvous.js` but
  unused here) to determine real state on load and after
  create/update/delete, with a new `.rv-pin-icon` / `.rv-pin-icon--set` CSS
  pair (gray when unset, blue when set — kept distinct from the landing
  page's green/gray dot convention).

## [2.77.0] — 2026-07-01

### Added
- **Capacity Alerts.** Dynamic, admin-defined SMS thresholds tied to
  parking count locations. New `capacity_alert_rules` table supports
  both `percent`-of-capacity and raw `count` thresholds, `above`/`below`
  direction, and a per-rule minimum recipient role tier
  (`OVERSEER` / `ASSISTANT_ADMIN` / `ADMIN`).
  - **Edge-triggered evaluation** (`lib/capacityAlerter.js`) — each rule
    carries an `is_armed` flag. A rule fires once when the count crosses
    its threshold, then disarms until the count returns to the safe side,
    preventing repeat-heartbeat spam without a timer.
  - Hooked into all three count-insert paths in `countsRoutes.js`
    (heartbeat, submit, manual-submit) as fire-and-forget calls so a
    Twilio hiccup never delays the count response.
  - SMS delivery reuses the existing Twilio path (`sendAlertSms` from
    `alertScheduler.js`); every send attempt is logged to the new
    `capacity_alert_log` table (sent/failed, recipient count, error).
  - New admin CRUD UI at `/oversight/tools/capacity-alerts`
    (`accessAdminConsole`) — create, edit, and delete rules; view recent
    send history. Linked from the Operations hub (Scheduling section),
    the header's Operations dropdown, and the sitemap.
- **Configurable quarter-hour alarm on the Parking Counter.** The
  :00/:15/:30/:45 alarm interval is fixed, but the notification style
  is now a per-session setting: On (sound) / Vibration only / Vibration
  and sound / Off.
  - **Silent auto-dismiss on recent activity** — if a tap, decrement, or
    manual entry happened within the previous two heartbeats, the alarm
    skips entirely (no sound, no vibration, no modal), since that's
    already evidence the volunteer is present.
  - **Volume check gate** — selecting a sound-emitting mode plays the
    alarm tone and requires explicit confirmation before counting
    starts, since browsers give no way to read or set device volume.
  - **Alarm modal** with two dismiss paths: a low-emphasis "No Activity"
    button, and a prominent "Enter Manual Count" flow (number entry →
    confirmation step, with an extra warning if the entered value is 0)
    that reuses the same manual-submit path as the existing bottom
    Manual Count Submission panel.
  - Vibration uses the Vibration API where supported (not available on
    iOS Safari).

### Changed
- **Heartbeat interval reduced from 60s to 15s** on the Parking Counter,
  for finer-grained live data between explicit submits.
- **Operations dropdown accordions now default to collapsed.** All
  `otNav*` sections in `header.ejs` (Docs, Communications, Volunteer
  Management, Convention, Reports, Signs, Scheduling, Attendance,
  Counts, Decently Sync, Administration) start collapsed instead of
  expanded, keeping the dropdown short on first open. "All Tools" stays
  a plain top-level link, unaffected.

### Fixed
- `docs/OVERSIGHT_GUIDE.md`'s Parking Counter section described stale
  behavior (60s heartbeat, Submit resetting the tally to zero,
  `localStorage` persistence) that predated this release — corrected to
  match the actual monotonic-tally / `sessionStorage` implementation.

## [2.76.0] — 2026-07-01

### Added
- **`COUNTER` role.** A narrow shared-account role for volunteers whose
  only responsibility is running the parking counter at a garage entrance.
  Inserted into `ROLE_HIERARCHY` at index 1 (between `NON_REGISTERED` and
  `REGISTERED`) so every `isAtLeast('REGISTERED')` nav gate — Resources
  dropdown, `/my-schedule`, `/schedules`, `/maps`, `/signs` — evaluates
  false automatically. Permission matrix grants only `logParkingCount`;
  every other permission — including `submitInfo`, `editSelf`,
  `viewSchedules`, and `viewMaps` — is `false`. Intended use: a single
  account provisioned directly in SQL and shared by whichever volunteers
  are running counts that convention day. `GET /` short-circuits to
  `/counts` for `COUNTER` sessions so the Home nav link and post-login
  redirect both land on the tally tool.
- **Parking Counter link in the Resources dropdown.** Shown for any session
  with `canLogParkingCount` (role default on OVERSEER+ or `extra_parking_count`
  delegation), giving oversight users a shortcut without opening the
  Operations dropdown. Not visible to `COUNTER` itself (which doesn't pass
  the outer Resources gate); `COUNTER` reaches the tool via the `/` redirect.

### Changed
- **My Account dropdown suppressed for `COUNTER`.** `showMyAccount` in
  `header.ejs` now checks `navState.userRole !== 'COUNTER'` so the shared
  account has no path to profile edits. Logout stays visible.
- **Fresh browsing session forces the counter setup panel.** Two-part
  guard against a shared-account user posting counts to a prior user's
  garage:
    - **New tab / browser session:** `counts.js` now persists tally
      state to `sessionStorage` instead of `localStorage`. F5, same-tab
      navigation, and Wake-Lock background time still restore the
      session; closing the tab or browser wipes it, so the next
      launch starts at the setup panel.
    - **Same-tab re-login:** POST /login sets a one-shot
      `req.session.forceCountsSelection` flag; GET /counts consumes it
      and passes `data-force-selection="true"` to `#countsRoot`.
      `counts.js` calls `clearSavedState()` on init when the flag is
      present, so even a tab that was already open at the login moment
      lands on the setup panel.
  Applies to any role with `logParkingCount`, not just `COUNTER`.
  Within-session navigation still resumes normally.
- **Counter uses a monotonic running total.** The tap counter no
  longer resets on Submit; `state.count` accumulates for the entire
  (garage, sub-location) session until the user clicks Change. Fixes
  a latent under-count bug where the report's MAX-per-15min-bucket
  aggregation dropped every submit after the first within a bucket
  (typical impact: any counter who checkpoint-submitted mid-quarter).
  Manual entries now fold into the running total — the value entered
  is added to `state.count` and the resulting running total is POSTed
  (`is_manual = 1` still preserves audit trail). The bottom bar shifts
  from "Session total" (redundant with the big display) to "Last
  confirmed" — the value of `state.count` at the moment of the most
  recent successful submit, so users can see progress since their
  last checkpoint. Report changes: none — MAX-per-bucket already does
  the right thing for a monotonic series.
- **Role badge palette in `/oversight/roles`.** Added `bg-dark text-light`
  for the new `COUNTER` badge.
- **Role Management tour.** Updated the role-order prose in
  `rolesTour.js` to include `COUNTER` at the low end and fix the
  pre-existing `DESK`/`KEYMAN` ordering (the array orders `DESK` before
  `KEYMAN`; the tour text had them reversed).

## [2.75.1] — 2026-06-30

### Fixed
- **Shift alert preview card showing "Invalid Date EDT".** The schedule
  preview endpoint built its `fireAt` ISO string by concatenating
  `schedule.fire_time_utc` directly into the response — but the mssql TIME
  column round-trips through JSON as either a clean `"HH:MM:SS"` or an
  epoch-anchored ISO datetime (`"1970-01-01T23:30:00.000Z"`), and the latter
  produced malformed strings like `"2026-06-30T1970-01-01T23:30:00.000ZZ"`
  that `new Date()` couldn't parse. The endpoint now normalises the value
  via the same HH:MM:SS extraction the alertScheduler tick uses, so the
  preview card displays the correct fire time regardless of how mssql
  serialised the column. Display-only fix — actual scheduler firings were
  always correct.

## [2.75.0] — 2026-06-30

### Changed
- **Aggregated `all_upcoming` shift alerts.** The `all_upcoming` alert category
  now sends ONE SMS per volunteer summarising every upcoming shift, instead of
  fanning out one SMS per shift. Previously a volunteer with 10 upcoming shifts
  received 10 separate messages from a single burst; they now receive one
  bullet-list message. The new `{shifts}` placeholder (rendered server-side
  via `formatShiftLine` + `groupRowsByVolunteer` in `lib/alertScheduler.js`)
  expands to an ASCII-only bullet list — `- Fri Aug 7, 7:00 AM - Ingress` —
  chosen specifically to keep messages in GSM-7 encoding so a 3-shift alert
  fits in 2 SMS segments instead of 5 UCS-2 segments. `next_day`, `same_day`,
  and `t15min` categories are unchanged and still send per-shift.
- **Default `next_day` / `same_day` template wording.** The default
  `DEFAULT_ADVANCE_TEMPLATE` no longer asks volunteers to reply with their
  shift code to confirm. The webhook only registers attendance when a reply
  follows a T-15 alert (`hasT15AlertBeenSent` check in `smsWebhookRoute.js`);
  replies after `next_day` or `same_day` alerts have always silently fallen
  through to the freeform pipeline. The new wording is honest about that
  contract: *"We'll text you 15 minutes before it starts."* The `{code}`
  placeholder remains available in custom overrides for admins who want it.
- **Send Now uses shared send pipeline.** The `POST /oversight/tools/shift-alerts/schedules/:id/send`
  route handler previously had its own inline per-row send loop, so it
  bypassed any future changes to `sendRows` in `lib/alertScheduler.js`.
  `sendRows` is now `export`ed and the route delegates to it, ensuring the
  manual trigger and the scheduled tick stay behaviourally identical.

### Added
- **Template validation in the Shift Alerts editor.** When editing a custom
  override on the shift alerts page, a non-blocking yellow warning now
  appears under the textarea if critical placeholders are missing for the
  selected category: `{shifts}` for `all_upcoming`, or at least one of
  `{shiftType}` / `{shiftLabel}` / `{time}` / `{date}` for `next_day` /
  `same_day` / `t15min`. Save is not blocked — a deliberately terse override
  remains valid; the warning is advisory.
- **`{shifts}` template placeholder** for use in `all_upcoming` overrides.
  Expanded to a newline-joined list of shift bullets when rendered.
- **Send Now toast** now distinguishes message count from shift count for
  aggregate sends — e.g. *"Sent: 1 messages (19 shifts)"* — so the result
  reflects what actually went out vs. what was logged.

### Fixed
- **Reactivating a schedule no longer fails with "Invalid fire time format".**
  The active toggle on the schedule card previously sent the schedule object
  back to the PUT route as-is, with `fire_time_utc` in the ISO-string shape
  the GET returns (e.g. `"1970-01-01T23:30:00.000Z"`). The server's
  `parseTimeString` validator only accepts `HH:MM[:SS]` or `H:MM AM/PM`, so
  the PUT 400'd. `toggleSchedule` in `public/js/shiftAlerts.js` now
  round-trips the value through `utcToEdtDisplay → localToUtc` before
  sending — the same pipeline the form-save path has always used.

## [2.74.2] — 2026-06-30

### Fixed
- **Shift alert scheduler — concurrency guard.** `tick()` is now wrapped in a
  process-level mutex (`tickInProgress`) so a slow Twilio batch can no longer
  overlap with the next 60-second interval call. Without the guard, ticks
  could stack inside the 5-minute burst window — each one querying
  `getShiftsForAlertBurst` before the previous tick's `shift_alert_log`
  INSERT had landed, producing duplicate sends. Added a second layer via a
  module-level `burstFired` Set keyed by `${scheduleId}|${fireDateStr}` so a
  successfully-dispatched burst cannot re-fire within the same Node process,
  even if the log INSERT is delayed. Empty-rows path also marks the burst as
  fired to skip the DB roundtrip on subsequent ticks within the window.
- **Publish schedule — Puppeteer timeouts on heavy days.** PDF generation
  was failing on data-heavy days with "Navigation timeout of 30000 ms
  exceeded" while lighter days succeeded. Switched `page.goto` from
  `waitUntil: 'networkidle0'` (zero network connections for 500ms — too
  strict; any font fetch or analytics ping prevents settling) to
  `waitUntil: 'load'`, and raised the navigation timeout from 30s to 90s.
- **timeUtils — mssql TIME column support.** `fmtTimeInput`, `utcToEdtCard`,
  and `utcToEdtDisplay` were splitting on `:` and failing for the
  epoch-anchored ISO datetime strings mssql returns for TIME columns (e.g.
  `1970-01-01T19:30:00.000Z`). Added a shared `_extractUtcHM(val)` helper
  that handles plain `HH:MM[:SS]` strings, Date objects, and ISO strings via
  `getUTCHours()` / `getUTCMinutes()`. All three formatters now route
  through it.
- **My Account — Finalize Changes button never enabled.** `allLocked()` in
  `myAccount.js` and `allSectionsNotEditing()` in `formSummary.js` were
  counting *every* `.accordion-body` as a section needing to be locked.
  Read-only sections (Availability/Blackouts, Convention Invitations) have
  no `.summary-edit-btn` and so never get `data-editing="false"` — they kept
  the Finalize button disabled forever. Both functions now filter to
  containers that have an edit button before checking state.
- **Scheduler tick NaN guard.** Burst window check now uses
  `Number.isFinite(msAgo)` before the `< 0 / > windowMs` comparison so a
  malformed `fire_time_utc` can't yield NaN comparisons that silently
  evaluate false on every branch.

### Added
- **SMS shift-alert opt-in checkbox** in the My Account contact section. The
  field already existed on `volunteer_in.sms_shift_alerts_opt_in` and was
  set system-wide for the convention; volunteers can now toggle their own
  preference. `cacheContact()` reads it as an explicit boolean so the
  finalize POST distinguishes "user opted out" from "field absent".
  `updateUserContact` SQL uses `COALESCE(@smsShiftAlertsOptIn, ...)` so a
  missing field leaves the column untouched.

### Notes
- A volunteer-grouping refactor for the `next_day`, `same_day`, and
  `all_upcoming` alert categories is planned for 2.75.0. Currently those
  categories fan out one SMS per shift rather than one batched SMS per
  volunteer with all shifts listed. The runaway-send symptom this caused on
  2026-06-30 was a template + fan-out interaction, not a concurrency bug;
  the concurrency guards above are a separate, real fix.

## [2.74.1] — 2026-06-29

### Fixed
- **Scheduler:** Pre-selected pool filters no longer prevent saved assignments
  from appearing in the grid when a day is loaded. `_clonePillForDz` now clears
  `style.display` on the clone so DZ pills never inherit a filter-applied
  `display: none` from the pool pill. Additionally, `_applyVolunteerFilters()`
  is no longer called on every silent placement during load — it now runs once
  after `_loadDayAssignments` completes, ensuring the pool reflects the active
  filter correctly without interfering with grid population.

## [2.74.0] — 2026-06-29

### Added
- **Scheduler publish modal** — a unified two-step publish flow shared by the
  scheduler page and the per-day report page (ASSISTANT_ADMIN+ only).
  - **Day selection.** All schedulable convention days appear as checkboxes;
    the currently-loaded day is pre-checked. Last-published timestamps populate
    inline from `GET /api/scheduler/publish-history`.
  - **Notification mode.** *Alert All* (every scheduled volunteer + OVERSEER+)
    or *Differential* (OVERSEER+, all keymen/asst keymen, and only volunteers
    whose crew, shift time, or presence changed since the last publish;
    removed volunteers also receive a "no longer scheduled" notice).
  - **Dry run option** — generates and uploads the PDF but skips all
    notifications. Useful for testing layout or pre-loading the SharePoint link.
  - **Admin only option** — PDF generation and upload proceed normally, but
    notifications go to ADMIN/ASSISTANT_ADMIN users only, not scheduled
    volunteers. Mutually exclusive with Dry run.
  - **Recipient preview confirmation.** Clicking Publish first calls
    `GET /api/scheduler/publish-recipients` to fetch the deduplicated recipient
    list (name + email/SMS icons) without generating any PDFs. The modal
    switches to a scrollable preview with **Back** and **Confirm & Send (N)**
    buttons — nothing is sent until explicit confirmation.
  - **Batched notifications.** Across multiple selected days, each volunteer
    receives exactly one email and one SMS covering all their days (rather than
    one per day).
  - Publish button gated to ASSISTANT_ADMIN+ via `accessAdminConsole` permission;
    derived from `req.session.permissions[req.session.userRole]`.

### Changed
- `publishSchedule.publishDays()` accepts new `adminOnly` and `recipientsOnly`
  options. When `recipientsOnly` is true, all uploads and notifications are
  skipped and the function returns a `preview` array of `{ name, role, hasEmail,
  hasPhone, days }` for confirmation UI.
- `/schedules` volunteer-facing page now reads from the `schedule_publishes`
  DB table (auth-free blob URLs) instead of listing the OneDrive folder.
- `savePublishSnapshot()` rewritten to use a single batched `INSERT ... VALUES`
  statement (chunked at 400 rows to stay under SQL Server's 2100-parameter
  limit). Previously inserted one row per round-trip; the post-publish DB tail
  is now effectively instant on full-day snapshots.

### Fixed
- `GET /api/scheduler/publish-history` was registered after the `/:dayId`
  wildcard, causing Express to match `dayId = "publish-history"`. Moved above
  the wildcard so the modal's last-published timestamps load correctly.
- Scheduler page passed `userPermissions` via a `res.locals` path that was
  never populated; `canPublish` was always `false`. Now reads directly from
  `req.session.permissions[req.session.userRole].accessAdminConsole`.
- Removed a duplicate `POST /oversight/tools/scheduler/publish` route that
  shadowed the active one (and was missing the `/Schedules` subfolder append).
- Internal Puppeteer report route now passes `canPublish: false` so PDF
  rendering doesn't throw on the new template variable.

## [2.73.0] — 2026-06-29

### Added
- **Lessons Learned** (`/oversight/tools/lessons-learned`, KEYMAN+) — structured
  space for volunteers to record what worked, what didn't, and what should change
  for next year. Three-state workflow: submitted → approved → published.
  - KEYMAN+ can submit lessons tied to a convention year and department. Department
    list sourced from `system_variable_lists` (`lesson-department` category, seeded
    in migration SQL). "Other" free-text option available.
  - OVERSEER+ can approve, publish, and archive lessons; add overseer comments;
    edit any submission.
  - Optional photo attachments (JPEG/PNG) per lesson stored in Azure Blob Storage
    (`lessons-learned` container).
  - On publish, Puppeteer renders all published lessons for the year to PDF and
    uploads in parallel to Azure Blob Storage (`published-files` container, fixed
    year-keyed path `reports/lessons-learned/lessons-learned-{year}.pdf`) and
    SharePoint via Microsoft Graph. Report metadata upserted into
    `lessons_learned_reports`.
  - Each published lesson card shows a **Report PDF** button linking directly to
    the consolidated year PDF (populated from cached `currentReport` — no extra
    API call per card).
- **Lessons Learned: Re-generate button** — on the Published tab, OVERSEER+ see a
  **Re-generate** (or **Generate Report** when none exists) toolbar button. Triggers
  `POST /api/lessons-learned/batch-publish`, regenerating the PDF for the year
  without changing any lesson's status. Button spins during generation; report link
  and all cards refresh immediately on completion.
- **Lessons Learned: Resources page** (`/lessons-learned`, OVERSEER+) — read-only
  page showing the consolidated published PDF for a given convention year: download
  button, SharePoint link, last-generated timestamp, publisher name, and lesson
  count. Year picker for multi-year support. ASSISTANT_ADMIN+ see a **Generate /
  Re-generate Report** button that spins during generation and reloads on success.
- **`POST /api/lessons-learned/batch-publish`** — explicit PDF regeneration for a
  year without publishing any individual lesson. Validates that published lessons
  exist first; returns `{ lessonCount }` on success.
- **`GET /lessons-learned/pdf/:blobName`** — authenticated Blob Storage proxy
  (OVERSEER+). Replaces the previously broken `/schedule/pdf/:blobName` reference
  in `updateReportLink`.
- **Nav: Lessons Learned** — added to the **Resources** top-nav dropdown (below a
  divider after Schedules, gated `editVolunteerInfo`) and to the **Docs** sidebar
  section (same gate). Sidebar `if` condition extended to include `editVolunteerInfo`
  so the Docs section shows for OVERSEER+ who lack `viewMaps`/`viewSchedules`.
- **Oversight Tools: Lessons Learned section** — dedicated section on the Operations
  Hub (after Attendance, before Decently Sync). Submit & Review card (KEYMAN+) links
  to the management page; Published Report card (OVERSEER+) links to the resources
  page. Old card removed from Volunteer Management.
- **DB tables** (`lessons-learned.sql`): `lessons_learned` (year, department, lesson
  text, status, submitter, overseer comments), `lessons_learned_photos` (per-lesson
  photo attachments), `lessons_learned_reports` (one row per convention year tracking
  consolidated PDF metadata). `lesson-department` vocabulary entries seeded into
  `system_variable_lists` for both `dbo` and `demo` schemas.

### Fixed
- **Sign map PDF: missing traffic arrows** — the internal Puppeteer render route
  (`/internal/pdf/signs-map`) was not fetching traffic arrows. Added
  `getTrafficArrows()` to the `Promise.all` fetch and `arrows` to the `res.render()`
  call, matching the standard `/signs/map/print` route.
- **Sign map PDF: zoom calibration** — published PDF now matches the interactive
  print view. `signsMapPrint.js` calls `mapRef.fitBounds(bounds)` with no padding,
  then applies a `+0.75` fractional zoom nudge on the first `idle` event.
  `window.signsMapReady` is set only after a second `idle` event confirms tiles have
  fully settled. `publishSignMap.js` waits for `window.signsMapReady === true` before
  the paint delay and PDF capture.
- `getLessonsLearnedReport` now returns `lesson_count` (subquery on `lessons_learned`
  where `status = 'published'` for the same convention year).
- `updateReportLink` previously used `/schedule/pdf/:blobName` which was never wired
  up; now correctly uses `/lessons-learned/pdf/` and caches the result as
  `currentReport` for card builder use.
- `streamPublishedFileToResponse` was missing from the `lessonsLearnedRoutes.js`
  import; added from `blobStorage.js` (required by the PDF proxy route).

### Files added (11)
- `lib/publishLessonsLearned.js` — Puppeteer-based Lessons Learned PDF generation + parallel Blob/SharePoint upload
- `routes/lessonsLearnedRoutes.js` — all Lessons Learned routes (CRUD, photo upload/proxy, PDF proxy, batch-publish)
- `views/lessonsLearned.ejs` — Lessons Learned management page (KEYMAN+ submit; OVERSEER+ approve/publish)
- `views/lessonsLearnedPdf.ejs` — Puppeteer PDF render target (secret-auth)
- `views/lessonsLearnedResources.ejs` — Lessons Learned resources/download page (OVERSEER+)
- `public/js/lessonsLearned.js` — Lessons Learned management page module
- `public/js/lessonsLearnedResources.js` — Lessons Learned resources page module
- `public/styles/lessonsLearned.css` — Lessons Learned management page styles
- `public/styles/lessonsLearnedPrint.css` — Lessons Learned PDF render target styles
- `scripts/migrations/lessons-learned.sql` — creates `lessons_learned`, `lessons_learned_photos`, `lessons_learned_reports`; seeds `lesson-department` entries (both schemas)
- `scripts/migrations/lessons-learned-archive.sql` — archive schema for removed lessons

### Files modified (9)
- `lib/dbSync.js` — 12 new Lessons Learned functions; `getLessonsLearnedReport` `lesson_count` subquery fix
- `lib/blobStorage.js` — lesson photo upload/delete helpers; consolidated PDF upload; `streamPublishedFileToResponse`; `import crypto`
- `lib/publishSignMap.js` — `page.waitForFunction(signsMapReady)` before PDF capture; coordinates with two-idle zoom signal
- `routes/signsRoutes.js` — `getTrafficArrows()` added to internal PDF render route `Promise.all` + render object
- `public/js/signsMapPrint.js` — `fitBounds` + `+0.75` fractional zoom nudge; `signsMapReady` set on second idle event
- `index.js` — import and registration of `lessonsLearnedRoutes`
- `views/partials/header.ejs` — Lessons Learned in Resources dropdown + Docs sidebar
- `views/authentication_and_accounts/oversightTools.ejs` — Lessons Learned section with Submit & Review + Published Report cards; mobile nav + desktop sidebar links
- `src/config/sitemap.json` — Lessons Learned pages added

---

## [2.72.0] — 2026-06-28

### Added
- **Count Report: overview bar chart** — top-of-panel bar chart showing each
  garage's current count vs. capacity. Bars are colour-coded green / amber / red
  by utilisation (< 70% / 70–90% / ≥ 90%). Tooltip shows utilisation %.
- **Count Report: per-garage stacked area charts** — one time-series chart per
  location. When a location has sub-locations (entrances), each entrance becomes
  a coloured fill band with manually-accumulated cumulative y-values so fills
  nest correctly via Chart.js `fill: '-1'`. A bold dark total line sits on top
  of all fills. When there is only one series, renders a simple shaded area.
  Capacity shown as a dashed red reference line.
- **Count Report: auto-refresh** — 60-second `setInterval` starts after the
  first successful data load. Uses a silent refresh path that keeps existing
  charts visible (no loading spinner) and just spins the refresh button icon.
  Interval pauses on `visibilitychange` to `hidden` and resumes with an
  immediate catch-up fetch on restore.
- **Count Report: manual refresh button** — rotate icon button next to the day
  picker; disabled until a day is selected, spins during load.
- **Parking Counter: sendBeacon on page hide** — `visibilitychange` to `hidden`
  fires a `navigator.sendBeacon` to `/api/counts/heartbeat` so the current
  count is recorded even if the volunteer navigates away mid-minute.
- **Manual count affects session total** — a successful manual-submit now
  increments `state.sessionTotal` and updates the display. Banner shows
  the running total. `subLocationId` included in the manual-submit body.

### Fixed
- **Count Report tab init** — `shown.bs.tab` fires on the tab *button*, not the
  pane. Init code now attaches the listener to the controlling button via
  `querySelector('[data-bs-target]')`. Also handles the case where the tab is
  already active on page load (e.g. via `?tab=garage-capacity` URL param) by
  calling `loadDays()` immediately.
- **Garage Capacity nav link** — removed the “Soon” badge and `aria-disabled`;
  now links directly to `/oversight/tools/reports?tab=garage-capacity`.

### Changed
- `countReport.js` fully rewritten: `renderChart` now delegates to
  `buildLocationGroups`, `renderOverviewChart`, `renderGarageCharts`, and
  `renderGarageChart`. Multiple Chart.js instances tracked in
  `garageChartInstances` Map and destroyed before re-render.
- `countReport.css`: removed `.cr-chart-wrap`; added `.cr-overview-wrap`,
  `.cr-overview-chart-wrap`, `.cr-garages-wrap`, `.cr-garage-block`,
  `.cr-garage-heading`, `.cr-garage-chart-wrap`.
- `reports.ejs`: replaced single `#crChartWrap` canvas with `#crOverviewWrap`
  (overview bar chart) and `#crGaragesWrap` (JS-injected per-garage blocks).
  Day picker wrapped in flex row with the new refresh button.
- Summary table now shows Latest and Peak as separate columns.

### Files modified
- `public/js/countReport.js`
- `public/styles/countReport.css`
- `views/authentication_and_accounts/reports.ejs`
- `public/js/counts.js`
- `views/partials/header.ejs`

---

## [2.71.0] — 2026-06-27

### Added
- **Sub-locations & System Variables** — full architecture for named positions
  within parking locations (e.g. North Entrance, Floor 2, Column C).
  - `system_variable_lists` table: central vocabulary store with self-referential
    `parent_id` so sub-type labels can be scoped to a specific location
    classification (Floor/Column apply only to Parking Garages; Desk to Kingdom
    Halls; Entrance/Exit/Aisle apply to all). Migration includes seeds for both
    `dbo` and `demo` schemas.
  - `location_sub_locations` table: named rows per location with `sub_type_id`,
    `display_order`, and `active` flag. FK cascades on location delete; counts
    that referenced a deleted sub-location have `sub_location_id` set to NULL
    via `ON DELETE SET NULL` (data is preserved).
  - `locations_tasks.classification_id` FK — categorises locations as Parking
    Garage, Parking Area, Kingdom Hall, or Desk / Station.
  - `parking_counts.sub_location_id` FK — records which entrance/section a count
    was logged against.
- **System Variables page** (`/oversight/tools/system-variables`,
  `accessAdminConsole`): inline-editable tables for Location Classifications and
  Sub-location Types. Add/edit/toggle-active/delete with reference-blocking 409
  on delete. Inline new-type creation surfaced on the Locations page avoids
  leaving mid-task to manage types. Added to Administration nav and sitemap.
- **Locations page expansion** — each location row now has a chevron expand
  button that reveals an inline panel with:
  - Classification dropdown (auto-saves on change, updates the badge in the row).
  - Entrances & Sections list: active/inactive toggle and delete per sub-location.
  - Add form with type picker filtered by the location's classification.
  - Inline "+ Add new type" flow: creates a `location_sub_type` entry without
    leaving the page, then auto-selects it in the type dropdown.
  - Classification column added to the table header and each row.
- **Sub-location picker in Parking Counter** — when a location has active
  sub-locations the picker appears between Location and Start Counting and is
  required before counting can begin. Hides automatically if the location has
  none. `subLocationId` included in heartbeat, submit, and manual-submit
  payloads; stored in `parking_counts.sub_location_id`.
- **Count Report sub-location series** — `getParkingCountReportData` now groups
  by `(location_task_id, sub_location_id)`. Each unique pair becomes its own
  Chart.js line (e.g. "Garage A — North Entrance"). Counts with no sub-location
  on a location that has others are labelled "(unassigned)". Capacity reference
  line rendered once per parent location rather than once per series. Reset
  button correctly keys on the parent `locationId` (not the series string key).

### Changed
- `getLocationsTasks` now LEFT JOINs `system_variable_lists` to return
  `classification_id` and `classification_name` for the Locations table.
- `insertParkingCount` now accepts and stores `subLocationId`.
- `getParkingCountReportData` groups at sub-location granularity and returns
  `sub_location_id`, `sub_location_name`, and `sub_type_name`.

### Routes added
- `GET  /oversight/tools/system-variables` — System Variables page
- `GET  /api/system-variables` — all rows (accessAdminConsole)
- `GET  /api/system-variables/:category` — rows by category (manageShifts)
- `POST /api/system-variables` — create entry (accessAdminConsole)
- `PUT  /api/system-variables/:id` — update entry (accessAdminConsole)
- `DELETE /api/system-variables/:id` — delete entry, 409 if referenced
- `GET  /api/locations/:locationTaskId/sub-locations` — all sub-locs (manageShifts)
- `POST /api/locations/:locationTaskId/sub-locations` — create sub-loc
- `PUT  /api/locations/sub-locations/:id` — update sub-loc
- `DELETE /api/locations/sub-locations/:id` — delete sub-loc
- `PUT  /api/locations/:locationTaskId/sub-locations/reorder` — bulk reorder
- `PUT  /api/locations/:locationTaskId/classification` — set classification
- `GET  /api/counts/sub-locations?locationTaskId=X` — active sub-locs for tally

### Files added
- `scripts/migrations/system_variable_lists.sql`
- `routes/systemVariablesRoutes.js`
- `views/authentication_and_accounts/systemVariables.ejs`
- `public/js/systemVariables.js`
- `public/styles/systemVariables.css`
- `public/styles/locationsAndTasks.css`

### Files modified
- `lib/dbSync.js` — 3 updated functions + 11 new functions
- `index.js` — import + mount systemVariablesRouter
- `routes/countsRoutes.js` — subLocationId in POST bodies + new sub-locs GET
- `views/authentication_and_accounts/counts.ejs` — sub-location picker row
- `views/authentication_and_accounts/locationsAndTasks.ejs` — classification
  column, data attributes, chevron button, expandable panel rows
- `public/js/counts.js` — state fields, DOM refs, loadSubLocations, POST bodies
- `public/js/locationsAndTasks.js` — full sub-location/classification expansion
- `public/js/countReport.js` — sub-location series grouping, reset button fix
- `views/partials/header.ejs` — System Variables under Administration
- `src/config/sitemap.json` — System Variables page entry

---

## [2.70.0] — 2026-06-27

### Added
- **Parking Counter** — mobile-first tally tool for volunteers counting cars.
  - Phone-optimised single-page tally UI (`/counts`) with large tap target,
    −1 decrement bar, 880 Hz audio feedback, 60-second heartbeat, quarter-hour
    alarm (880+1100 Hz), session total, Wake Lock, Page Visibility catch-up,
    and localStorage persistence across refreshes.
  - Day auto-detect via `/api/counts/today` (noon UTC trick for reliable date
    matching). Manual day selection fallback if no convention day is active.
  - Location picker filtered to locations with a configured capacity.
  - Submit resets the local count to 0 and increments the session total.
  - Manual count accordion for external tallies (negative values allowed;
    does not affect tap-counter session total).
  - **Count Report** (`GET /api/counts/report-data`) — time-series Chart.js
    chart bucketed to 15-minute intervals. Peak count per volunteer per bucket
    summed across volunteers per location. Eastern Time axis labels.
    Capacity reference line per location (dashed). Per-location summary table
    with peak, capacity, and utilisation %. Reset button (ASSISTANT_ADMIN+)
    hard-deletes a location's counts for the selected day.
  - Count Report embedded as a **Garage Capacity** tab in the existing Reports
    page (`/oversight/tools/reports?tab=garage-capacity`). Lazy-initialised on
    first tab activation. `/counts/report` 301-redirects to the tab.
  - `parking_counts` table: `volunteer_id`, `location_task_id`,
    `convention_day_id`, `count`, `is_final`, `is_manual`, `recorded_at`.
  - `extra_parking_count BIT` on `volunteer_in` for delegated access.
  - `logParkingCount` permission in all seven role blocks; OVERSEER+ true by
    default; delegates granted via Assignment & Role accordion.
  - `canLogParkingCount` on `res.locals.nav`; Counts nav section shown only
    for eligible users. Garage Capacity link in Reports nav.

### Files added
- `scripts/migrations/parking_counts.sql`
- `scripts/migrations/parking_counts_is_manual.sql`
- `routes/countsRoutes.js`
- `views/authentication_and_accounts/counts.ejs`
- `public/js/counts.js`
- `public/styles/counts.css`
- `public/styles/countReport.css`

### Files modified
- `lib/dbSync.js` — getActiveLocationsForYear, getTodayConventionDay,
  insertParkingCount, getParkingCountReportData, deleteLocationCounts
- `src/config/roles.js` — logParkingCount in all role blocks
- `src/config/sitemap.json` — Parking Counter + Garage Capacity entries
- `routes/accountRoutes.js` — extra_parking_count → session.extraPermissions
- `index.js` — canLogParkingCount on res.locals.nav + countsRouter mount
- `views/partials/header.ejs` — Counts section + Garage Capacity link
- `views/authentication_and_accounts/reports.ejs` — Garage Capacity tab panel
- `public/js/countReport.js` — tab lazy-init, summary/reset logic

---

## [2.69.0] — 2026-06-26

### Added
- **Overseer Dashboard Widgets** — three frosted-glass glimpse cards on the
  home dashboard, visible to OVERSEER, ASSISTANT_ADMIN, and ADMIN only.
  All cards load asynchronously; spinners shown during fetch. No new SQL
  queries or API endpoints — each card derives its data from existing endpoints.
  - **Notes Report card** — parallel-fetches `/api/notes-report/volunteers`,
    `/api/notes-report/actions`, and `/api/notes-report/sms-messages` and
    computes client-side: total active intake notes, notes unread by the
    logged-in user (cross-referenced against `volunteer_note_reads`),
    incomplete action items, and unresolved inbound SMS count (shown only
    when non-zero). Links to `/oversight/tools/notes-report`.
  - **Conflict Analysis card** — fetches `/api/schedule/violations` and shows
    the unacknowledged count with warning/danger coloring. Severity pills
    (Critical · High · Medium · Low · Info) have an **All / Unacked** toggle:
    All shows counts across the full run; Unacked filters to unacknowledged
    violations only. The stored `run.violation_count` total removed from the
    stat block — it diverges from the pill counts after acknowledgements,
    causing apparent mismatches. Links to `/oversight/tools/scheduler`.
  - **Reports carousel card** — three Chart.js slides (Slot Fill Rate · Crew
    Attendance · Staff Usage) navigated via `←/→` arrows in the card header.
    Each slide fetches lazily on first view and caches the response; subsequent
    navigation is instant. Chart.js imported from the same CDN ESM URL as
    `reportsCharts.js` (`cdn.jsdelivr.net/npm/chart.js@4.4.4/+esm`). Links to
    `/oversight/tools/reports`.
  - `canViewOversightWidgets` computed from session permissions at render time
    in `index.js` (uses the existing `can` + `PERMISSIONS` helpers from
    `src/config/roles.js`); both the card HTML and the script tag are gated
    behind it.
  - Current user's volunteer ID embedded as `#db-oversight-meta` JSON script
    block in `index.ejs` for the client-side "unread by me" comparison.
  - `public/js/dashboardOversight.js` — new ES module.
  - CSS additions to `public/styles/index.css`: `.db-insight-*`, `.db-stat-*`,
    `.db-sev-*`, `.db-sev-mode-*`, `.db-sev-section`, `.db-carousel-*`,
    `.db-reports-chart-wrap`.

### Fixed
- **Slot Fill Rate chart double-counting** — `getSchedulingCoverageSummary`
  in `lib/dbSync.js` was joining `schedule_assignments` and
  `shift_slot_assignments` in the same query, causing `SUM(sa.volunteer_need)`
  to multiply each slot's need count by the number of already-assigned
  volunteers (fan-out). Rewrote as two independent derived-table subqueries
  that aggregate `total_needed` and `total_assigned` without cross-
  contamination. Fixes both the new dashboard carousel and the full Reports
  page Target Levels chart.

## [2.68.0] — 2026-06-26

### Added
- **Schedule Violation Analysis** — two-layer detection pipeline combining a
  deterministic rule engine with Azure OpenAI (GPT-4o) enhancement. The rule
  engine runs first and produces violations with confidence = null (facts);
  the AI layer adds severity, confidence (0.0–1.0), suggestions, and
  clarifying questions, and may append `ai_observation` violations that the
  rules missed.
  - Rule types: `time_overlap`, `blackout_violation`, `pre_session_overload`,
    `post_session_overload`, `understaffed`. Pre/post detection uses shift
    midpoint vs. session boundaries derived from `getConventionDaysWithSessions`
    (not `program_start`/`program_end` columns, which are unreliable). Security
    department excluded from pre/post counts.
  - Schedule hash (SHA-256 of all assignments + blackouts) compared against the
    latest run — re-analysis is skipped when nothing has changed unless
    `force: true` is passed.
  - AI Q&A loop: `ai_question` field on violations prompts overseer input;
    `POST /api/schedule/violations/:id/reanalyze` runs a focused single-item
    re-analysis incorporating the response.
  - New DB tables `schedule_violation_runs` and `schedule_violations` (both
    schemas). Seven new `dbSync.js` functions.
  - `lib/scheduleAnalyzer.js` — rule engine, AI call, hash, merge logic.
  - `routes/scheduleAnalysisRoutes.js` — analyze, violations CRUD, reanalyze,
    reanalyze-by-question.
- **Schedule Analysis Rules** — admin-managed standing policy rules injected
  as a mandatory top-level section of the AI system prompt on every analysis
  run. Rules are stored in `schedule_analysis_rules` (both schemas) with
  `sort_order` and `active` flag.
  - `/oversight/tools/schedule-rules` (ADMIN only) — CRUD page with inline
    edit, active toggle, and up/down reorder. Linked from the oversight tools
    grid, header dropdown (Scheduling section), and sitemap.
  - `public/js/scheduleRules.js` (module), `public/styles/scheduleRules.css`,
    `views/authentication_and_accounts/scheduleRules.ejs`.
  - `GET /api/schedule/rules`, `POST`, `PATCH /:id`, `PATCH /:id/toggle`,
    `DELETE /:id` endpoints in `scheduleAnalysisRoutes.js`.
- **Conflict Grid violations accordion** — Bootstrap accordion above the grid
  table housing the Schedule Analysis panel. Violations grouped by severity
  (critical → high → medium → low → info); critical and high auto-expand.
  Each group is independently collapsible.
  - Active rules listed in a collapsible "Active Rules (N)" section with a
    "Manage" link to the rules admin page.
  - Per-violation action buttons: `time_overlap` → Remove from Shift A / B;
    `blackout_violation`, `pre/post_session_overload` → Remove from Shift;
    all volunteer violations → View Blackouts.
  - "Add as Rule" from any AI question/response pair: opens inline edit form,
    saves new rule, then bulk-reanalyzes all violations in the run with the
    same `ai_question` string.
  - Violation count badge in accordion header updates on every render.
  - `public/js/scheduleViolationsPanel.js` (IIFE, consistent with
    `conflictGrid.js`).
  - `public/styles/scheduleViolations.css`.
- **Conflict Grid context menu** (right-click) on actionable cells:
  - `SC`: Remove from this shift / Remove from each conflicting shift.
  - `X/PC`: Remove from Shift + View Volunteer Blackouts.
  - `SC/PC`: all of the above.
  - Confirm dialog includes day label (`Friday — "Ingress"`).
  - Cell data attributes: `data-cg-state`, `data-vol-id`, `data-vol-name`,
    `data-shift-id`, `data-shift-label`, `data-day-id`, `data-day-label`,
    `data-start-mins`, `data-end-mins`, `data-sc-shifts` (JSON array of
    conflicting shifts for SC cells).
  - `DELETE /api/conflict-grid/assignment` — removes volunteer from all slot
    assignments on a shift. `createAssignments` permission gated.
  - New `removeVolunteerFromShift(volunteerId, shiftId)` in `dbSync.js`.
  - After any action: conflict grid auto-refreshes via `window.cgRefresh()`.
- **Volunteer Blackout viewer modal** — "View Volunteer Blackouts" in both the
  context menu and violations panel opens a `modal-lg` Bootstrap modal
  (`cg-blackout-dialog`, 1340px) mounting the existing `BlackoutTimeline`
  component in `readOnly: true` mode. No duplicate rendering code.
  - `public/js/conflictGridBlackoutModal.js` (module) imports `BlackoutTimeline`
    and exposes `window.showBlackoutModal(volId, volName)` for use by the
    non-module grid script and violations panel IIFE.
  - `routes/blackoutRoutes.js` `requireBlackoutAccess` now also permits
    `createAssignments` so scheduler and conflict grid users can read blackouts.
  - `public/styles/blackoutTimeline.css` linked in `conflictGrid.ejs`.
  - `GET /editVolunteer/:id` route added to `oversightRoutes.js` — direct
    deep-link to a volunteer's edit page without a POST form. Used as a
    fallback navigation target.
- **Cross-page navigation links** — quick-access buttons linking related pages:
  - Conflict Grid title bar → Scheduler.
  - Crew Assignments bottom nav → Scheduler.
  - Role Management bottom nav → Scheduler.
  - Scheduler sidebar header → Conflict Grid, Crew Assignments, Role
    Management (icon-only buttons with Bootstrap tooltips).
  - `scheduler-quick-link` CSS class in `scheduler.css`.
- **Time input standardization** — eight `<input type="text">` fields in
  `timelines.ejs` changed to `<input type="time">` (dayStart, dayEnd,
  copyDayStart, copyDayEnd, sessionStart, sessionEnd, shiftStart, shiftEnd).
  Browser's native AM/PM picker prevents `04:30`/`16:30` ambiguity. Server-side
  `parseTimeString()` and client-side `validateTimeInput()` / `bindTimeInput()`
  were already written for `type="time"`; no JS changes needed.

### Changed
- `getConflictGridData` — shift SC detection now collects full conflicting
  shift objects (`scShifts[]`) instead of just a count, enabling the context
  menu to offer targeted "Remove from X" options per conflicting shift.
- `conflictGrid.js` fetch refactored into `fetchAndRender(silent?)` function;
  `window.cgRefresh` and `window.cgData` exposed for cross-script coordination.
- Schedule analysis `POST /api/schedule/analyze` response now includes `rules`
  (active rules array) so the violations panel rules section persists after
  a forced re-run.
- Pre/post session detection uses session min/max minutes from
  `getConventionDaysWithSessions()` rather than `program_start`/`program_end`
  DB columns, which are display-only and prone to data-entry errors.
- AI system prompt for schedule analysis: custom rules moved to the TOP of the
  prompt as "MANDATORY SCHEDULING RULES" framed as authoritative policy. Rules
  are stripped from the user-content JSON (no duplication). Each rule is
  referenced as `Rule N:` so AI-generated suggestions can cite which rule
  applied.
- `scheduleViolationsPanel.js` — severity count in the accordion header now
  uses `v.severity || "info"` fallback, matching the row pill logic, so
  null-severity violations are counted correctly.
- `scheduleViolations.css` — `.sv-rules-section`, `.sv-sev-group`,
  `.sv-sev-group-hdr`, `.sv-sev-group-body`, `.sv-ack-toggle` now carry
  explicit `background: var(--bs-body-bg)` so rows are visible against
  non-white page backgrounds.
- `blackoutRoutes.js` `requireBlackoutAccess` — allows `createAssignments`
  in addition to `editVolunteerInfo` and self-access.
- Sitemap: `schedule-rules` entry added (ADMIN, `deleteVolunteer` permission).
- Oversight Tools page: Schedule Analysis Rules card added (ADMIN only).
- Header dropdown: Schedule Analysis Rules link in Scheduling section (ADMIN).

---

## [2.67.0] — 2026-06-26

### Added
- **AI Scheduling Constraints pipeline** — AI-suggested scheduling blackouts
  from volunteer note analysis and inbound SMS are persisted as trackable,
  actionable records rather than transient JSON.
  - `ai_blackout_suggestions` table (both schemas): source tracing
    (`intake_note` | `inbound_sms` | `overseer`), resolved
    `convention_day_id` + `start_mins`/`end_mins`, and `applied` flag.
  - `lib/constraintInterpreter.js` — focused Azure OpenAI call for
    overseer free-text interpretation. Returns one structured suggestion;
    does not persist — overseer confirms before saving.
  - `routes/constraintRoutes.js` — GET pending, POST interpret, POST save,
    POST apply, DELETE (dismiss unapplied suggestion).
  - `public/js/schedulerConstraintPanel.js` — floating scheduler panel
    mirroring `schedulerNotePanel.js`. Shows pending constraint cards with
    resolved or editable time fields and Apply button that creates the
    blackout and decrements the pill badge live.
  - `resolveBlackoutHints()` — maps AI day/time hints to `convention_day_id`
    + `startMins`/`endMins` using session data.
  - `clearUnappliedIntakeNoteSuggestions(volunteerId)` — volunteer-scoped
    clear run before every re-analysis so suggestions never stack.
  - Auto-resolve: when all `ai_blackout_suggestions` for an inbound SMS are
    applied, `inbound_sms_messages.resolved = 1` is set automatically and the
    linked `volunteer_action` is completed.

### Changed
- `noteAnalysisRoutes.js` — both single and batch analyze routes clear
  unapplied intake note suggestions by volunteer (not source_id) then
  persist `suggestedBlackouts` as `ai_blackout_suggestions` rows.
- `smsWebhookRoute.js` — freeform SMS pipeline persists `suggestedBlackouts`
  after creating the volunteer action.
- `getSchedulerVolunteers()` — adds `pending_constraints` correlated subquery;
  mapper exposes `pending_constraints: number`.
- `schedulerDomActions.js` — name pills render `pill-constraint-badge` when
  `pending_constraints > 0`.
- `schedulerContextMenu.js` — context menu shows "Scheduling Constraints (N)"
  item when `pending_constraints > 0`; opens `schedulerConstraintPanel`. Escape
  handler includes `closeConstraintPanel()`.
- `applyBlackoutSuggestion()` in `dbSync.js` — after marking a suggestion
  applied, checks whether all suggestions for the source SMS are now applied
  and auto-resolves if so.

---

## [2.66.0] — 2026-06-26

### Added
- **Inbound SMS routing** — freeform volunteer replies are routed through an
  AI analysis pipeline rather than silently dropped.
  - Decision tree: unknown callers receive a name-request reply + overseer
    alert; check-in codes (≤8 chars) flow through existing logic with a
    length guard preventing TDS NVarChar overflow; freeform text triggers the
    async AI pipeline post-TwiML response.
  - `lib/smsInboundAnalyzer.js` — Azure OpenAI (GPT-4o) prompt returning
    category, summary, action items, and `suggestedBlackouts` array.
  - `inbound_sms_messages` table (both schemas): raw body, AI analysis
    fields, `resolved BIT`.
  - `getOverseerContacts()`, `getSystemActorId()`, `logInboundSmsMessage()`,
    `appendVolunteerNote()`, `getUnresolvedInboundSms()`,
    `getResolvedInboundSms()`, `resolveInboundSmsMessage()` added to
    `dbSync.js`.
  - Freeform pipeline: analyze → log to `inbound_sms_messages` → create
    `volunteer_action (source_type='inbound_sms')` → notify overseers via
    SMS + email.
- **Notes Report redesign** — intake notes and inbound SMS treated uniformly.
  - Actionable tab shows both `intake_note` and `inbound_sms` actions
    (`includeAllSources: true`).
  - Archived tab (formerly Dismissed) shows dismissed intake notes + resolved
    SMS messages in two labeled sections.
  - SMS detail modal: From, Received, Message body, AI analysis, Mark
    Resolved button.
  - `GET /api/notes-report/sms-messages` — unresolved inbound SMS.
  - `GET /api/notes-report/sms-messages/resolved` — resolved SMS for archive.
  - `POST /api/notes-report/sms-messages/:id/resolve`.
  - `getVolunteerActions()` accepts `includeAllSources` flag; when true,
    includes `inbound_sms` source actions and LEFT JOINs
    `inbound_sms_messages` for the notes context column.

---

## [2.65.0] — 2026-06-25

### Added
- **BlackoutTimeline component:** Replaces the old blackout day-picker/add-form
  across all three entry points — scheduler context menu, My Account accordion, and
  Volunteer Account Oversight accordion — with a unified SVG-based interactive
  timeline (`public/js/blackoutTimeline.js`, `public/styles/blackoutTimeline.css`).
  - Three stacked tracks (one per convention day) always visible simultaneously;
    clicking a track or day chip switches the shared session bar to that day's
    session layout.
  - Drag handles snap to session boundaries (active day), 5-minute grid, and
    timeline endpoints. Handle style: narrow vertical bar, taller than the track.
  - Cursor overlay during drag: dashed line to ruler, glowing ruler graduation, time
    tooltip. When dragging to a session boundary the line extends both directions and
    the boundary in the session bar glows.
  - Add-lock: a new unsaved range must be saved (or removed) before another can be
    added, enforced via `_pendingRangeId` and `bt-chip-add-locked` visual state.
  - Session labels clipped to their segment so overlapping sessions (Pre-Session /
    Morning A overlap) don't bleed.
  - **Scheduler:** centered full-width overlay (`bt-sched-overlay`) with inverted
    light theme scoped to `.bt-sched-overlay-panel`; ESC and backdrop-click to
    dismiss. Conflict tracking (`trackAssign` / `untrackBlackout`) synced after
    save via `onSave` callback; `scheduler:blackoutChanged` dispatched.
  - **myAccount / VOA:** timeline mounts lazily into the accordion body on first
    expand. Light theme scoped to `.accordion-body .bt-container`. At xxl (≥1400px)
    the card expands to 1320px via `.bt-card-wide` and `bt-container` side padding
    drops to zero so the 1228px SVG fits without horizontal scroll.
  - New API: `GET /api/blackouts/:volunteerId` returns days + sessions + blackouts
    payload; `POST /api/blackouts/:volunteerId` is a replace-all write with CSRF
    protection. Both endpoints permit OVERSEER+ or self-access. Route file:
    `routes/blackoutRoutes.js`.
  - Three new `dbSync.js` functions: `getConventionDaysWithSessions` (schedulable
    days + sessions, times as integer minutes), `getVolunteerBlackouts` (all rows
    for a volunteer), `saveVolunteerBlackouts` (delete + batch insert).
  - Old scheduler blackout floating panel CSS (`.sched-blackout-*`, ~250 lines)
    removed from `scheduler.css`.

## [2.64.0] — 2026-06-25

### Added
- **AI Note Analysis:** Azure OpenAI (GPT-4o) pipeline that analyzes volunteer
  intake notes and returns a structured result — plain-English summary, category
  classification (`scheduling_constraint`, `preference`, `personal_info`,
  `data_correction`, `other`), suggested action items with priority, and suggested
  scheduling blackout cards with type/day/time hints.
  - New DB table `volunteer_note_analyses` (both schemas) stores snapshots, token
    usage, raw responses, and structured JSON output per analysis run. SHA-256
    `note_hash` enables server-side staleness detection when a note changes after
    analysis.
  - Five new `dbSync.js` functions: `getVolunteerNoteAnalysis`,
    `getAllNoteAnalyses`, `insertNoteAnalysis`, `insertAiActionItem`,
    `getVolunteersWithUnanalyzedNotes`.
  - `lib/noteAnalyzer.js` — lazy-initialized `AzureOpenAI` client, SHA-256 hash
    utility, structured JSON prompt, response normalization and error capture.
    Azure credentials (`AzureOpenAIEndpoint`, `AzureOpenAIKey`,
    `AzureOpenAIDeployment`) resolved via Key Vault with `.env` fallback.
  - `routes/noteAnalysisRoutes.js` — four JSON API endpoints:
    `GET /api/notes/analysis/:volunteerId` (latest result + staleness flag),
    `POST /api/notes/analyze/:volunteerId` (on-demand, 24 h cache),
    `POST /api/notes/analyze/batch` (ASSISTANT_ADMIN+, all unanalyzed/stale),
    `POST /api/notes/analysis/:analysisId/accept-action` (saves AI suggestion to
    `volunteer_actions`).
  - **Notes Report UI:** "Analyze" button per note in the detail modal renders
    summary, category badge, flag chips, suggested action items (each with "Add
    Action"), and suggested blackout cards. "Analyze All" batch button in the All
    Notes toolbar (ASSISTANT_ADMIN+ only). 24 h client-side cache; stale badge
    when note changes post-analysis.
  - **Scheduler note panel:** compact read-only "AI Summary" section inserted
    between "Read by" and "Action Items" in `schedulerNotePanel.js` — summary
    text, flag chips, and stale warning. Loaded asynchronously; panel renders
    normally if no analysis exists.
  - Human confirmation required for all actionable suggestions — nothing is
    applied automatically.


## [2.63.2] — 2026-06-25


### Fixed
- **Schedule publish — SharePoint auth bypass:** Volunteers receiving schedule
  notifications were prompted to sign in to a Microsoft account before the PDF
  would open. Two-part fix: (1) `graphClient.js` now calls `createLink` with
  `type:'view', scope:'anonymous'` after upload to generate a public sharing
  link; (2) the PDF is also uploaded to Azure Blob Storage and notifications
  link to a new public app route (`GET /schedule/pdf/:blobName`) that streams
  the file directly — bypassing SharePoint's auth intercept entirely for users
  with Microsoft accounts active in their browser. SharePoint upload is
  retained for the audit record and Maps resource page.


## [2.63.1] — 2026-06-24

### Fixed
- **Scheduler — Signs conflict guard:** Signs department drops were hard-blocked by
  `canDrop` whenever the volunteer had a concurrent shift assignment, the same way
  all non-Security departments are blocked. Signs volunteers routinely work overlapping
  windows (e.g., Egress + afternoon Signs placement), so Signs is now exempt from the
  hard block alongside Security. A conflict modal ("Place Anyway / Return to Pool")
  appears instead, and the ⚠ badge is applied on confirmation. Updated in
  `schedulerDraggable.js` (`canDrop`) and `schedulerDomActions.js`
  (`isConflictPermitted` variable replacing bare `isSecurity` checks in
  `needsModal`, `conflictsForModal`, and the slip-through bug guard).
- **Scheduler — horizontal scroll jank:** the scroll listener on `.scheduler-main`
  was calling `getBoundingClientRect()` on every header element on every scroll tick
  after mutating `gridTemplateColumns`, causing forced synchronous layout reflows at
  full event fire rate. Fixed by: (1) adding a `requestAnimationFrame` throttle gate
  so layout work runs at most once per paint frame; (2) reordering so all DOM reads
  (`getBoundingClientRect` via `_updateScrollPeeks`) happen before any writes; (3)
  caching `.scheduler-calendar-outer` rather than re-querying each tick.
  `overscroll-behavior-x: contain` added to `.scheduler-main` to prevent elastic
  bounce at the horizontal scroll edges.



## [2.63.0] — 2026-06-24

### Added
- **Blackout panel — Session / Shift / Pre-session / Full Day modes** — the Manage
  Blackouts add form now offers four modes via radio pill switcher. Session and
  Shift modes dynamically populate selects from convention day timelines data
  (`getBlackoutPickerData`, `GET /api/scheduler/blackout-picker`). Pre-session
  calculates the window from first-shift start to session program start. Full Day
  creates a midnight-to-midnight block covering every shift. All non-Custom modes
  support multi-day creation via a Days row of toggle pills (All + one per
  convention day); only the current day's blackout is tracked live in the conflict
  detector — other days are stored and active when those days are loaded.
- **Schedule report — Support department filter chip** — the Publish / Print view
  now includes Support as a toggleable chip alongside L&G, Signs, Security, D/P,
  MS, and Desk. Orange (`#fd7e14`) accent color applied in both
  `schedulerReport.css` and `scheduler.css`.
- **Scheduler name pool — gender tints** — pool pills carry a subtle blue (male)
  or pink (female) background tint via `color-mix()` so the hue adapts in dark
  mode. Applied via `.name-pill--male` / `.name-pill--female` modifier classes
  stamped at render time; the green `.assigned` indicator retains priority via
  higher CSS specificity. Tint carries through to DZ clone pills via
  `cloneNode(true)`.
- **`getBlackoutPickerData(year)`** — new `dbSync.js` function returning the full
  day → session → shift tree with all times pre-converted to minutes-from-midnight
  server-side. Only non-meeting shifts with an assigned scheduler category are
  included. `firstShiftStartMins` per session drives Pre-session mode.
- **`GET /api/scheduler/blackout-picker`** — new route serving the picker payload;
  requires `createAssignments` permission.

### Fixed
- **Scheduler — orphaned slot assignments on volunteer delete / deactivate:**
  `softDeleteVolunteer` now purges all `shift_slot_assignments` for the volunteer.
  `setVolunteerActive` and `applyDecentlyImport` do the same when setting
  `active_current_year = 0`, preventing a reactivated volunteer from silently
  re-occupying slots filled during their inactive period.
- **Scheduler — orphaned slot assignments on shift edit:** `updateShift` now prunes
  `shift_slot_assignments` rows that become invalid after the update — volunteer
  slots whose index meets or exceeds the new `volunteer_need`, and keyman /
  keyman_asst slots when the respective flag is turned off.
- **Schedule report — deleted volunteers on print:** `getSchedulerReportData` LEFT
  JOIN on `volunteer_in` now carries `AND v.registration_status <> 'deleted'` on
  the JOIN condition, so soft-deleted volunteers cannot appear on a published or
  printed schedule even if orphaned `shift_slot_assignments` rows survive.
- **Scheduler name pool — inactive volunteers excluded:** `getSchedulerVolunteers`
  restores the `active_current_year = 1` filter alongside
  `registration_status <> 'deleted'`, ensuring the pool contains only currently
  active volunteers.
- **Blackout panel — bottom clipping:** `_positionEl` upgraded from single to
  double `requestAnimationFrame` so the viewport clamp fires after the browser
  has completed layout with fully rendered content. `Math.max(8, …)` prevents the
  panel overshooting the top edge when flipped upward. `.sched-assign-panel` gains
  `max-height: calc(100dvh - 24px)` + `overflow-y: auto` as a hard safety net.
- **Blackout panel — silent no-op without day:** the Manage Blackouts context menu
  item is now disabled (greyed, tooltip) when no convention day is selected.
- **Schedule report — dry-run Close button:** after a dry run completes, Cancel
  relabels to Close; resets when the modal is next opened.


## [2.62.0] — 2026-06-22

### Added
- **Notes Report** (`/oversight/tools/notes-report`, OVERSEER+) — new volunteer
  management tool for reviewing free-text intake notes from registration.
  Four tabs: All Notes (click-to-read tracking per overseer via
  `volunteer_note_reads`), Actionable (action items with solution/completion
  lifecycle, auto-drops completed items), Solutions Summary, Dismissed bin
  (team-level dismiss/restore with active-action guard).
- **Scheduler — NOTE badge** on volunteer pool pills when the volunteer has an
  active non-dismissed intake note. Computed server-side via `has_note` field
  added to `getSchedulerVolunteers()`.
- **Scheduler — View Note** context menu item on pills with `data-has-note="1"`.
  Opens `schedulerNotePanel.js` — a floating panel showing note text, reads,
  action statuses, Create Action button, and a link to the full Notes Report.
- **New DB tables:** `volunteer_note_reads`, `volunteer_actions`.
- **New `volunteer_in` columns:** `note_dismissed BIT`, `note_dismissed_at
  DATETIME`, `note_dismissed_by INT FK`.
- **New `dbSync.js` functions:** `getNotesReportVolunteers`,
  `getVolunteerNoteById`, `recordNoteRead`, `createVolunteerAction`,
  `getVolunteerActions`, `updateActionSolution`, `completeAction`,
  `deleteVolunteerAction`, `dismissNote`, `restoreNote`.
- **New files:** `views/notesReport.ejs`, `public/js/notesReport.js`,
  `public/styles/notesReport.css`, `public/js/schedulerNotePanel.js`.

## [2.61.0] — 2026-06-21

### Added
- **Schedules resources page** (`/schedules`) — lists published convention day schedule PDFs sourced from OneDrive (`Documents for Distribution/Schedules/`). Tile layout mirrors the Maps page. Available to REGISTERED+ via the existing `viewSchedules` permission. New files: `routes/schedulesRoutes.js`, `views/schedules.ejs`, `public/js/schedules.js`, `public/styles/schedules.css`. Sitemap entry added to the Resources group.
- **Docs section** — Operations nav dropdown, Operations Hub card grid, and Operations Hub page sidebar now include a **Docs** subsection linking to Maps and Schedules, gated per-link by `viewMaps` and `viewSchedules` permissions respectively.
- **Scheduler pill name dataset** — pool pills now carry `data-sort-order` (integer index precomputed at pool-load time by last-name-then-first-name sort), `data-first-name`, and `data-last-name`. All three propagate automatically to DZ clones via `cloneNode(true)`.

### Fixed
- **Scheduler — sticky day banner** — the day banner (day label, Undo/Redo, Report, Check-ins, Columns toggles) now lives in a `.scheduler-banner-slot` div above `.scheduler-main` and no longer scrolls with the grid on either axis. New `.scheduler-content-area` flex column wraps the banner slot and the scrollable main area.
- **Scheduler — right-side time column clipping** — the sticky right-side time mirror column was in a `0px` grid column, causing it to overlay the rightmost shift block at maximum horizontal scroll. Column widened to `60px` (matching the left time column); `display: none` replaced with `visibility: hidden` so the column always reserves layout space without showing phantom content.
- **Scheduler — dropzone pill sort** — volunteer slots within a shift dropzone area now auto-sort alphabetically (last name → first name) after every interactive drop, DZ-to-DZ move, return to pool, and on full day load. Sort is an integer comparison on `data-sort-order` — no runtime `localeCompare` needed. KM and KA slots are excluded and stay pinned. Implemented as `_sortDzAreaByName()` in `schedulerDraggable.js`; exported as `sortDzAreaByName` for the post-load pass in `schedulerDomActions.js`.
- **Schedule report — blank first page on print/publish** — `break-inside: avoid` at the `.report-dept` level caused browsers and Puppeteer to push an entire large first department to page 2, leaving page 1 with only the title header. Fixed by moving `break-inside: avoid` to `.report-shift` and adding `break-after: avoid` to `.report-page-header`.
- **Schedule report — sort order** — departments now appear alphabetically by name (`sc.name` instead of `sc.sort_order`); regular volunteers within each location now sort by last name then first name (`v.lastName, v.firstName`) instead of slot drop order.
- **Schedule report — JS sort bug** — shifts and locations in the compiled report structure were being silently re-sorted by numeric database ID after the SQL `ORDER BY`, because plain objects with integer-like keys return values in ascending numeric order via `Object.values()`. Both levels now use `Map` to preserve SQL insertion order throughout `getSchedulerReportData()`.

## [2.60.0] — 2026-06-21

### Added
- **Per-shift Keyman / Keyman Assistant slot control** — two new toggles in the Timelines shift form: **Keyman** and **KM Asst**. When enabled, KM and KA drop zones are prepended to the shift block in the Scheduler. Both toggles are hidden for meeting shifts. KA requires KM — disabling Keyman automatically disables and unchecks KM Asst.
- `has_keyman` and `has_keyman_asst` `BIT` columns added to `dbo.shifts` (migration F; `DEFAULT 1` preserves all existing live slot assignments). Both columns flow through `getShifts`, `createShift`, `updateShift`, `getSchedulerData`, and `getSchedulerReportData` in `dbSync.js`, and through the POST and PUT shift handlers in `oversightRoutes.js`.
- **Leadership slots count toward shift total** — KM and KA slots reduce the volunteer slot budget so Min / Target / Max always reflect total headcount including leadership. Example: min=4, target=6, max=8 with both slots enabled → 1 KM + 1 KA + 2 required + 2 ideal + 2 extra volunteer slots.
- Schedule report suppresses KM and KA rows when the respective shift flag is off, even if a legacy DB assignment exists for that slot.

## [2.59.0] — 2026-06-19

### Added
- **Gender filter (All / Male / Female)** on seven pages: Crew Matrix, Scheduler volunteer pool, Volunteer Account Oversight, Attendance Report, Invitation Tracker, Campaign Center, and Volunteer Application Status. Control style matches each page's existing pattern — btn-group where other filters are btn-groups, select dropdown where they are selects.
- **Campaign Center — Role filter** — select (All / Registered / Desk / Keyman / Overseer+) in the volunteer aside to narrow by role before selecting recipients.
- **Campaign Center — Crew filter** — select (All / Lots & Garages / Signs / Security / Dropoff / Mobile Support / Desk) to target a specific department.
- `gender` column added to six `dbSync.js` query functions: `getActiveVolunteers`, `getCrewMatrix`, `getSchedulerVolunteers`, `getShiftAttendanceData`, `getInvitationsForTracker`. `getVolunteersForMessaging` additionally gains `role` and all six crew assignment columns for Campaign Center filtering.

## [2.58.0] — 2026-06-18

### Added
- **Scheduler Categories** — new `dbo.scheduler_categories` table replaces
  `dbo.event_types`. Each category has a stable `dept_key` machine key
  (never changes), an editable display `name`, a `color`, `is_sensitive`
  flag, `active` flag, and `sort_order`. Eight categories seeded:
  Lots & Garages, Signs, Security, Drop-off/Pickup, Mobile Support
  (sensitivity off by default); Information Desk, Count, Support
  (sensitivity on by default).
- **Schedule sensitivity system** — OVERSEER+ can mark any scheduler
  category as "Restricted" via a lock toggle on the Scheduler Categories
  page. Restricted schedules are hidden from volunteers below OVERSEER
  unless explicitly granted access per category. Access grants are managed
  per category via the Users (👥) button that appears when a category is
  sensitive. Grants stored in `dbo.scheduler_category_access`; loaded into
  `req.session.sensitiveCategories` at login (null = OVERSEER+, array of
  permitted category IDs otherwise).
- **`manageScheduleSensitivity` permission** — new permission in `roles.js`,
  true for OVERSEER and above. Gates the sensitivity toggle and access
  management API routes.
- **`public/styles/scheduler-categories.css`** — styles for the Scheduler
  Categories management page volunteer search dropdown and grantee list.
- **New dbSync.js functions:** `getSchedulerCategories`,
  `createSchedulerCategory`, `updateSchedulerCategory`,
  `toggleSchedulerCategorySensitivity`,
  `getSchedulerCategoryAccessForVolunteer`,
  `getVolunteersForSchedulerCategory`, `grantSchedulerCategoryAccess`,
  `revokeSchedulerCategoryAccess`.
- **4 sensitivity API routes** — `PATCH/GET/POST/DELETE
  /api/scheduler-categories/:id/sensitivity` — all `manageScheduleSensitivity`-gated.

### Changed
- **`dbo.shifts`** — `department` (NVARCHAR) and `event_type_id` (INT FK)
  columns dropped; replaced by `category_id INT FK → dbo.scheduler_categories`.
  All existing shift data backfilled from `department` string via `dept_key`
  match before column drop. Zero unmatched rows.
- **`dbo.event_types`** table dropped entirely. All queries updated to
  `LEFT JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id`.
  `event_type_name` / `event_type_color` kept as output aliases in invitation,
  RSVP, and attendance queries for backward compatibility.
- **All hardcoded department maps removed from `dbSync.js`** — `DEPT_NAMES`,
  `DEPT_ORDER`, `SCHEDULER_DEPT_LABEL` objects deleted; ordering now comes
  from `sc.sort_order`, display names from `sc.name`.
- **`generateShiftCode`** — parameter renamed `department` → `deptKey`. The
  suggest-code route now accepts `category_id` (integer) and derives `dept_key`
  from the DB via `MAX(sc.dept_key)` in the count query.
- **Shift create/update routes** — `event_type_id` + `department` body fields
  replaced by `category_id`. Validation: crew shifts require `category_id`;
  meeting shifts (`is_meeting = true`) pass `null`.
- **Scheduler Categories management page** (formerly "Event Types") at
  `/oversight/tools/timelines/event-types` — updated header, table columns
  (Color, Name + dept_key, Order, Status, Visibility), and edit modal
  (removed Description, added Sort Order and Machine Key for new categories
  only). Sensitivity lock toggle (OVERSEER+) and access management modal
  added inline per category row.
- **Timelines shift form** — `<select id="shiftDepartment">` now populated
  dynamically from `schedulerCategories` (value = `sc.id`, category_id
  integer). Shift save sends `category_id` instead of `department`.
- **Shift cards in Timelines** — badge color and label now come from the
  joined category (`shift.category_color`, `shift.category_name`) rather than
  hardcoded EJS maps.
- **`accountRoutes.js` login** — sets `req.session.sensitiveCategories` from
  `getSchedulerCategoryAccessForVolunteer()`; null for OVERSEER+.

### Removed
- `public/js/departments.js` — dead code, never imported anywhere.
- `getEventTypes`, `createEventType`, `updateEventType` from `dbSync.js`.
- `shifts.department`, `shifts.event_type_id` columns from `dbo.shifts`.
- `dbo.event_types` table.

## [2.57.0] — 2026-06-18

### Added
- **Parking Meeting shift type** — new `is_meeting BIT NOT NULL DEFAULT 0` column on
  `dbo.shifts`. Meeting shifts are crew-agnostic: no department, no schedule assignments,
  no scheduler column. The shift creation form now has a **Parking Meeting** toggle in
  place of the Event Type dropdown. Toggling it on hides the department selector and
  routes the SMS code suggestion to the `MT` prefix path (`FRMT1`, `SAMT2`, etc.).
- **Scheduler meeting column** — when a convention day has meeting shifts, a dedicated
  narrow "Meetings" column appears to the left of the crew columns. Meeting shift blocks
  are positioned on the time axis, show the shift name, time range, and SMS code, and
  carry no dropzones (informational only).
- **Meeting T-15 alerts** — meeting shifts now participate in the T-15 rolling alert.
  Recipients are all volunteers with any crew assignment on the day, **minus** those
  whose crew shift window overlaps the meeting window (they are "scheduled elsewhere"
  and receive their normal crew alert). Implemented via `getMeetingT15Candidates(year,
  today)` in `dbSync.js`; `alertScheduler` runs crew and meeting queries in parallel
  and merges before the time-window filter.
- **`dbo.campaign_meetings` table** — standalone meeting events not tied to a Timelines
  session (e.g. pre-event all-hands). Fields: `year`, `label`, `meeting_date`,
  `start_time`, `end_time`, `description`. Foundation for the planned landing-page
  calendar (unioning convention days + standalone meetings + future event types).
- **Campaign meeting CRUD** — four new `dbSync.js` functions
  (`getCampaignMeetings`, `createCampaignMeeting`, `updateCampaignMeeting`,
  `deleteCampaignMeeting`) and four API routes (`GET/POST/PUT/DELETE
  /api/campaign-meetings`), all `manageShifts`-gated.
- **`generateShiftCode` `isMeeting` param** — passing `true` forces the `MT` dept
  code regardless of department value. The `/api/shifts/suggest-code` endpoint
  accepts `is_meeting=true` and counts existing meeting shifts for the day to
  derive the correct sequence number.

### Changed
- **`event_type_id` made nullable** on `dbo.shifts` — preparatory step toward full
  removal. The column and FK to `dbo.event_types` remain; all JOIN paths in
  `getShifts`, `getShiftsForAlertBurst`, and `getT15CandidateShifts` changed from
  INNER to LEFT JOIN. Meeting shifts (`is_meeting = 1`) carry `event_type_id = NULL`.
- **Shift card badges in Timelines** derive color and label from `department` instead
  of `event_type_color`/`event_type_name`. Department color map added to the EJS
  template; meeting shifts show a teal "Meeting" badge.
- **`getSchedulerData`** returns a `meetings: []` array alongside the `department`
  map; the no-data guard now passes for days with only meeting shifts.
- **`getShiftsForAlertBurst`** and **`getT15CandidateShifts`** explicitly filter
  `sh.is_meeting = 0` so meeting shifts are handled exclusively by the meeting alert path.

### Fixed
- **`generateShiftCode` not imported** in `oversightRoutes.js` — every call to
  `GET /api/shifts/suggest-code` threw `ReferenceError: generateShiftCode is not
  defined`, returned a 500, and was silently swallowed by the client `catch {}` block.
  Shift codes never auto-populated in the add-shift form.
- **`dayCode` removed by bad find/replace** during `generateShiftCode` refactor —
  restored the `const dayCode = DAY[d.getUTCDay()] ?? 'XX'` declaration.

## [2.56.3] — 2026-06-17

### Fixed
- **T-15 alert does not re-fire after shift time edit** — the rolling T-15 dupe
  guard in `getT15CandidateShifts` excludes any volunteer+shift pair already in
  `shift_alert_log`, keyed on `shift_id` with no reference to `start_time`. Editing
  a shift's start time left the old log row in place, permanently blocking the alert.
  The shift `PUT` route now calls `clearT15AlertsForShift` after a successful update,
  resetting the dupe guard so the alert can fire at the new time. Burst alert history
  (`schedule_id NOT NULL`) is unaffected.

## [2.56.2] — 2026-06-17
### Fixed
- **`api/shifts/suggest-code` ReferenceError in prod** — `oversightRoutes.js` was missing
  `import sql from "mssql"`. Every other route in the file delegates DB parameter binding
  to functions in `dbSync.js` (where `sql` is imported), but the SMS code suggestion route
  has an inline `exec()` that references `sql.Date` and `sql.NVarChar(50)` directly.
  Added the missing import.

## [2.56.1] — 2026-06-17

### Fixed
- **Shift alert preview time display** — `fmtShiftTime` in `shiftAlerts.js` was splitting
  the ISO epoch-anchored string returned by mssql for SQL `TIME` columns (e.g.
  `"1970-01-01T12:43:00.000Z"`) by `":"`, producing `Number("1970-01-01T12") = NaN`.
  `NaN >= 12` evaluates to `false`, so every shift showed `12:XX AM` regardless of the
  actual hour. The fix detects the `"T"` sentinel and routes through `new Date().getUTCHours()`
  / `getUTCMinutes()` for ISO strings, keeping the plain `HH:MM:SS` path for NVarChar values.

## [2.56.0] — 2026-06-17

### Added
- **Graphical Reports dashboard** — `public/js/reportsCharts.js` (Chart.js 4 ESM) adds five
  chart-driven tabs to the Oversight Reports page, all lazy-loaded on first activation:
  - **Demographics** (Volunteers) — KPI cards + registration-status donut (from embedded
    volunteer data); age-distribution horizontal bar + spiritual-privilege bar (API).
  - **Target Levels** (Volunteers) — grouped bar of slots needed vs assigned per convention
    day; totals row with overall fill rate.
  - **Staff Usage** (Crews) — horizontal grouped bar comparing roster count vs volunteers
    who appeared in a shift, per department.
  - **Crew Attendance** (Event Day) — stacked bar of attended / no-show per convention day.
  - **Day Staffing** (Event Day) — day picker auto-selects today; crew status cards
    (color-coded short / warn / ok / over with large gap number); grouped bar chart with
    dynamically colored Present bars (teal = covered, amber = close, red = short).
- **Five new report API routes** (all `viewAttendance`-gated, OVERSEER+):
  - `GET /api/reports/scheduling-coverage?year=`
  - `GET /api/reports/attendance-overview?year=`
  - `GET /api/reports/demographics?year=`
  - `GET /api/reports/crew-staffing?year=`
  - `GET /api/reports/day-staffing?dayId=`
- **Three new DB functions** in `lib/dbSync.js`:
  - `getVolunteerDemographics(year)` — age, gender, spiritual privileges per active volunteer.
  - `getCrewStaffingSummary(year)` — roster count + scheduled count per department.
  - `getDayStaffingReport(dayId)` — need / scheduled / attended / gap per department for one day.
- **Reports navigation reorganization** — header dropdown and Oversight Tools page now group
  all reports into three named categories: Volunteers, Crews, Event Day; each entry deep-links
  via `?tab=<id>` query param read on load by `reports.js`.
- **Tab bar styling** — `#reportTabs` gets a dark-navy frosted-glass treatment
  (`rgba(10,35,65,0.88)`) to remain legible over the parking-lot photo background;
  active tab is white with primary-blue text; category labels (`report-tab-category`)
  appear as faint uppercase separators between tab groups.
- **Oversight Tools categorization** — Reports section split into Volunteers / Crews /
  Event Day sub-groups with `.tools-sub-heading` labels and individual cards per report.
- **Staffing card styles** in `reportsCharts.css` — `.staffing-card` with four status
  modifiers (`--ok`, `--over`, `--warn`, `--short`), 4px color-coded left border.
- **`.tools-sub-heading`** and **`.ot-nav-group-label`** utility classes in `styles.css`.
- `public/styles/reportsCharts.css` — chart panel layout, KPI cards, loading/error states,
  staffing cards, day picker.

## 2.55.1 — Bug Fixes

### Fixed
- **Shift delete cascade** — deleting a shift now fully removes all child rows in order: `shift_slot_assignments` → `shift_alert_log` → `attendance` → `invitations` → `schedule_assignments` (which cascades `shift_rendezvous_points`) → `shifts`. Previously only `schedule_assignments` was cleaned up first, causing FK constraint errors when a shift had alert log entries.
- **Session delete cascade** — `deleteSession` was previously a bare `DELETE FROM sessions` with no child cleanup, which would fail on any session containing shifts. It now performs the same full cascade through all child tables before removing the session row.
- **Convention day delete cascade** — `deleteConventionDay` now also deletes `invitations` linked to the day before removing shifts and sessions.
- **Timelines delete confirmation text** — all three delete dialogs (day, session, shift) now describe all the data that will be permanently removed.
- **Shift alert "Next Alert" time display** — the "Fires:" line in the preview panel was double-applying the EDT offset (manual subtraction + browser timezone via `toLocaleString` with no `timeZone`), causing the displayed time to be several hours off. Now uses `timeZone: "America/New_York"` directly in `toLocaleString` with no manual offset math.
- **Shift alert fire time AM/PM input** — `localToUtc` in `timeUtils.js` now handles 12-hour AM/PM format ("7:30 PM") in addition to 24-hour ("19:30"), matching the placeholder shown in the fire time input.

## 2.55.0 — Rendezvous Points

### Added
- **Shift rendezvous points** — one optional meeting point per shift + location (schedule assignment), with description, address, GPS coordinates, floor number, and photo.
- **Permission model** — new `editRendezvous` permission: KEYMAN+ can edit fields and upload photos; OVERSEER+ can create and delete records.
- **Rendezvous landing page** (`/oversight/tools/rendezvous`) — day accordion view with event type filter, sorted by convention day. Accessible to KEYMAN+.
- **Scheduler integration** — right-click any shift block header to view/edit/set the rendezvous point. RV data preloads on day change for instant access.
- **Timelines integration** — map-pin button on each assignment badge opens the RV editor panel.
- **T-15 alert integration** — rendezvous details (description, floor, address) are appended to T-15 shift alert SMS messages. A link to a photo detail page is included when a photo exists.
- **Time guard** — editing is warned within 15 minutes of shift start (triggers ad-hoc SMS to assigned volunteers) and locked after 15 minutes into the shift.
- **Public detail page** (`/rv/:id?t=<token>`) — HMAC-gated page showing rendezvous details and photo without login, linked from SMS alerts.
- **Photo storage** — reuses `sign-photos` Azure Blob container with `rv-` prefix. Processed through the same sharp pipeline (resize, JPEG recompress).
- New `shift_rendezvous_points` table with cascade delete from `schedule_assignments`.
- Sitemap entry for Rendezvous Points page.

### Changed
- `getT15CandidateShifts` now LEFT JOINs rendezvous and location data for SMS enrichment.
- Scheduler shift blocks now carry `data-assignment-id` for RV panel integration.
- Day picker options in the scheduler now include `data-date` for convention date access.

## 2.54.0

### Volunteer Schedule Report

- **My Schedule** (`/my-schedule`) — volunteer-facing page (REGISTERED+) shows
  the logged-in user's shift assignments across all convention days. Accessible
  from the My Account dropdown, Resources dropdown, My Account page link, and
  a "Full Schedule" button in the home page Your Shifts card header.
- **Volunteer Schedule** (`/oversight/tools/volunteer-schedule`) — oversight-facing
  page (OVERSEER+) with debounced name search typeahead. Look up any volunteer's
  full schedule. Card added to Oversight Tools page and Operations > Scheduling
  header dropdown.
- Both views share the same EJS template (`volunteerSchedule.ejs`) with a `mode`
  flag, client-side day and crew/department filters, print CSS with per-day page
  breaks, and a Send modal (SMS via Twilio or email via IONOS SMTP).
- New `getVolunteerScheduleReport(volunteerId, year)` in dbSync — two-query
  approach (assignments + KM/KA leaders), results grouped by day.
- API endpoints: `GET /api/volunteers/search?q=` (typeahead),
  `POST /api/volunteer-schedule/:id/send` (SMS/email).
- Sitemap entries for both pages.

### Desk Department

- **New `desk` crew/department** added across the full stack: DB column
  (`crew_desk BIT`), dbSync queries, scheduler, crew matrix, conflict grid,
  timelines, scheduler report, volunteer schedule report, and home page.
- Color: purple `#6610f2` (all CSS files updated with matching stripe, badge,
  toggle, swatch, and filter-button-active rules).
- Migration: `scripts/migrations/addCrewDesk.sql` + `_demo.sql`.

### Scheduler Layout Improvements

- **Minimum column width** (`--sched-col-min: 120px` CSS variable on
  `.scheduler-main`) — prevents location columns from compressing when many
  departments are visible. Grid scrolls horizontally when columns exceed viewport.
- **Frozen time column** — left time labels use `position: sticky; left: 0`
  so they stay visible during horizontal scroll.
- **Right time mirror** — a duplicate time column appears at the right edge
  when horizontal scrolling begins, toggled via scroll listener.
- **Department separation** — stronger 3px centered divider lines between
  department columns (pseudo-element, full-height from dept header through
  data rows), with subtle box-shadow.
- **Dept header color accents** — each department header gets a colored bottom
  border matching its crew color.
- **Fixed-width dropzones** — volunteer slots use `flex: 0 0 calc((100% - 4px) / 3)`
  so exactly 3 fit per row; names truncate with ellipsis.
- **Scroll peek indicators** — floating badges at viewport edges show the name
  of the next off-screen department with directional arrows.

### Files added
- `views/authentication_and_accounts/volunteerSchedule.ejs`
- `public/js/volunteerSchedule.js`
- `public/styles/volunteerSchedule.css`
- `scripts/migrations/addCrewDesk.sql`
- `scripts/migrations/addCrewDesk_demo.sql`

## 2.53.0

### Self-Service Blackout Management (My Account)

- **My Availability accordion** on the My Account page lets volunteers manage
  their own blackout windows — select a convention day, add start/end times
  with an optional reason, and delete entries. No oversight intervention needed.
- Three new API routes scoped to the logged-in volunteer's own data:
  `GET /api/my-account/blackouts`, `POST /api/my-account/blackouts`,
  `DELETE /api/my-account/blackouts/:id` (ownership-enforced).
- New `deleteBlackoutForVolunteer(id, volunteerId)` in dbSync enforces
  ownership via `WHERE id = @id AND volunteer_id = @volunteerId`.
- Accordion body tagged `data-section="blackouts"` to skip the formSummary
  lock loop — blackout CRUD is immediate, not part of the finalize flow.

### Master Conflict Grid (Oversight Report)

- **New report page** at `/oversight/tools/conflict-grid` — volunteers on the
  Y-axis, every shift across all convention days on the X-axis, with cell
  status codes: `X` (assigned), `PC` (personal conflict / blackout overlap),
  `X/PC` (assigned during blackout), `SC` (shift conflict), `SC/PC` (both).
- Shift headers color-coded by department (L&G blue, Signs green, Security red,
  D/P purple, Mobile Support amber) with automatic label disambiguation when
  the same shift name appears for multiple departments on the same day.
- Day columns grouped by convention day with three distinct header colors and
  pastel tints carried through the body cells. Day boundary dividers run the
  full grid height.
- Column hover highlight (translucent blue band), row hover highlight on name
  column, and a live name search input in the sticky corner cell.
- Toggle switches: "Show Personal Conflicts" ↔ "Shift Conflicts Only" and
  "Show All Volunteers" ↔ "Volunteers with Assignments Only" with dynamic
  labels reflecting the current state.
- Card added to Oversight Tools → Reports section (gated on `createAssignments`).
- New `getConflictGridData(year)` in dbSync runs four queries in a single
  `exec()` call: shifts with times as minutes-from-midnight, all active
  volunteers, distinct volunteer→shift assignments, and blackout ranges.

### Files added
- `public/js/myAccountBlackouts.js`
- `public/js/conflictGrid.js`
- `public/styles/conflictGrid.css`
- `views/authentication_and_accounts/conflictGrid.ejs`

## 2.52.0

### Tour System — Universal Button, First-Visit Prompts & DB Persistence

**Universal tour button**
- Moved the tour trigger button from 13 individual page templates into the shared navbar header (`header.ejs`). A single `<li>` with `id="tourTriggerItem"` starts hidden (`d-none`) and is auto-revealed by `tourBase.js` when any tour module loads on the page.
- Removed 14 per-page `#tourTriggerBtn` button instances across 13 EJS templates (timelines had two).
- Button styled for dark navbar: white border at 50% opacity, frosted hover state, high luminance contrast for accessibility.

**First-visit prompt system**
- New `registerTour(tourId, buildFn)` export in `tourBase.js`. Each tour module registers with a stable string key and a builder function.
- On page load, `tourBase.js` fetches the user's dismissal list from `GET /api/tours/status` (cached for the session). If the current page's tour has never been dismissed, a one-step Shepherd prompt highlights the Tour button with four options:
  - **Take the tour** — dismisses the prompt (persisted) and starts the walkthrough
  - **Maybe later** — closes the prompt without persisting (reappears next visit)
  - **Don't show again** — persists dismissal for this tour only
  - **Disable all prompts** — persists `_all` dismissal, suppressing prompts site-wide
- Prompt buttons rendered in a 2×2 CSS grid for clean layout.

**Database persistence**
- New `volunteer_tour_dismissals` table (paired `dbo` and `demo` migrations) with composite PK `(volunteer_id, tour_id)` and FK to `volunteer_in(id)` with `ON DELETE CASCADE`.
- `getTourDismissals(volunteerId)` — returns all dismissed tour IDs for a volunteer.
- `dismissTour(volunteerId, tourId)` — idempotent insert of a dismissal row.
- `GET /api/tours/status` — returns `{ dismissed: [...] }` for the logged-in user; empty array for guests.
- `POST /api/tours/dismiss` — accepts `{ tourId }` with input validation (string, max 50 chars).

**Sitemap integration**
- Added `tourId` field to 16 page entries in `sitemap.json`, linking each page to its tour key for future badge/status display on the sitemap page.

**Tour CSS for Signs pages**
- Added Shepherd CSS and `tours.css` links plus `<script type="module">` tour tags to `signsMap.ejs`, `signsList.ejs`, and `signsBuilder.ejs` (tour JS files to be created in a follow-up).

### Upcoming (queued, not yet applied)
- Updated tour content for schedulerTour, campaignTour, and invitationTrackerTour
- New tour files: signsMapTour.js, signsListTour.js, signsBuilderTour.js
- `registerTour()` calls in all 16 tour modules

## 2.51.0

### Scheduler — Shift Expand, Auto-Routing & Polish

**Shift expand-on-hover**
- Truncated shift blocks (content exceeds grid-row height) show a gradient fade indicator
- Hovering for 750 ms expands the block to reveal all dropzones, floating above adjacent shifts via z-index
- Viewport-aware direction: expands upward when the block is near the bottom of the screen
- Re-validates overflow at hover time — tall blocks with few volunteers never shrink

**Grid lower boundary**
- Calendar grid now extends 90 minutes past the last session end time, giving after-session shifts (egress, signs removal) room to display fully

**Auto-routing drag-and-drop**
- Pills dropped on an occupied slot automatically route to the first empty volunteer slot in the same shift
- Pills dropped on a KM/KA slot the volunteer's role can't fill also redirect to the next volunteer slot
- Shared `_resolveDropTarget()` helper keeps `canDrop` and `onDrop` in sync
- KM/KA slots still fill normally when the slot is empty and the volunteer qualifies

**Blackout badge fix**
- Deleting a blackout now immediately clears the conflict badge from assigned pills — stale `blackoutNote` data and fallback note re-application removed
- No longer requires a page refresh after blackout deletion

**UI polish**
- Crew badges (LGC, SGN, SEC, D/P, MS) use full-saturation colors with white text for better readability at small sizes
- Dropzone slot tiers (required, ideal, extra, KM, KA) use stronger mid-saturation colours for clearer visual differentiation
- Blackout panel: delete button now renders inline with the time range instead of stacking below it

## 2.50.1

### Bug Fix — Time Input Parsing

- **Server-side time normalisation:** added `parseTimeString()` helper in `oversightRoutes.js` that accepts common freeform formats (`7:30 AM`, `14:00`, `2:00 PM`, `08:00:00`) and normalises to `HH:MM` 24-hour
- **Timelines:** applied to all 7 day/session/shift POST and PUT handlers — freeform `type="text"` time values are now normalised before hitting SQL, preventing `Conversion failed when converting date and/or time from character string` errors
- **Shift Alerts:** applied to schedule POST and PUT handlers — validates `fire_time_utc` to prevent silent data corruption when `localToUtc()` receives AM/PM input (previously produced values like `"11:NaN"`)
- Invalid time formats now return a descriptive 400 response instead of a 500 SQL crash

## 2.50.0

### Print Map — Layer Toggles, Facing & Expand

**Layer toggle toolbar**
- Added five layer toggles to the print map toolbar: Arrows, Expand, Facing, Count, Placement ID
- Labels positioned before toggle switches (`form-check-reverse`) for clearer UX
- Each toggle independently controls its layer without affecting others or re-zooming the map

**Four-state placement markers**
- Non-facing compact (Expand OFF): disc with mount icon, count badge, and placement ID badge
- Non-facing expanded (Expand ON): full pill rows with category icons and arrow directions
- Facing collapsed (Facing ON, Expand OFF): radial chevron symbols showing sign bearing directions
- Facing expanded (Facing ON, Expand ON): radial sign pills positioned by bearing, replacing chevrons with actual sign category/direction pills
- Unlinked locations (no arrow links) show a minimal center disc in facing mode

**Traffic arrows on print map**
- Static SVG chevron markers rendered at each traffic arrow position
- `translateY(44px)` anchoring keeps arrow tips at geographic points across zoom levels
- Toggled independently via the Arrows layer switch

**Connector lines (both maps)**
- Polylines drawn from each traffic arrow to its linked sign locations (`#6f42c1`, 35% opacity)
- Print map: drawn once at init, toggled with the Arrows layer
- Main map: drawn at init, toggled with the Arrows layer, rebuilt on arrow link/unlink/drag/delete

**Badge interference fixes**
- Print map: count and placement ID badges auto-hidden when Expand is ON (toggles disabled)
- Main map: removed placement ID badge from `buildMarkerContent` (full/hover view) so it no longer overlaps expanded sign pills during hover; badge remains on compact markers

**Facing radius for print**
- Chevron pill radius reduced from 34px to 20px for tighter print layout
- Expanded radial pills use 30px radius to accommodate pill width

**Route data passed to print**
- `arrows` array now passed from the print route handler to the template and bootstrap JSON
- `attachmentLookup` and `getAttachmentBearingMap` enable facing and connector features

**Template filter fix (EJS)**
- Fixed broken `signs.forEach` loop in print toolbar that had stray legend HTML instead of `<option>` elements

## 2.49.0

### Signs Map — Hover, Layers & Placement IDs

**Hover collapse fix**
- Consolidated three divergent collapse bindings into a single `bindHoverCollapse` helper
- Added map-level `mousemove` safety net that catches stuck-expanded markers when `mouseleave` fails after content swaps
- Fixed re-hover regression where `mouseenter` cancel clobbered the expand timer

**Group-level hover (sign facing)**
- Each facing pill now expands to show only its own group's signs, not the full location
- Center disc hover still shows all signs
- Expanded overlay rows include a leading chevron rotated to the sign's facing bearing

**Facing layout fixes**
- Fixed marker anchor drift: neutralized inherited `translateY(-50%)` with `transform: none`; centering now uses `margin-bottom: -55px` only
- Fixed neighbor occlusion: facing wrapper is `pointer-events: none`; only pills, center disc, and overlay restore `pointer-events: auto`
- Pill radius reduced from 42px to 34px to keep pills inside the 110×110 border-box event-delivery zone
- Added `--facing-zoom-scale` CSS custom property driven by `zoom_changed`; pill offsets scale smoothly so they track a constant ground distance instead of drifting apart when zoomed out
- Removed duplicate `.signs-facing-center` CSS block

**Overlay label z-index**
- Overlay building labels dropped to `zIndex: -100000` so they render behind all sign and arrow markers

**Placement IDs**
- Added `placement_number` (dense rank by `location_id`) computed in the `getSignLocations` query — gapless, shifts on delete, no migration needed
- `P1`, `P2`, … badges on full, compact, and facing markers at 135° (SE) from center
- Sign count badge repositioned to 45° (NE) from center
- Both toggleable via new sidebar layer switches (Sign count, Placement ID)
- Facing mode auto-disables count/placement toggles since badges don't apply

**Misc**
- Added `insertPublishedFile` export to dbSync.js (matched to existing `published_files` table schema)

## 2.48.0 — Map Layer Toggles, Sidebar Restructure & Sign Facing Indicators

### Added
- **Layer toggle system.** New "Filters & Layers" section in the sidebar
  with toggle switches for Traffic Arrows and Sign Facing layers. Layers
  are independently togglable; arrow placement mode auto-enables the
  arrow layer if toggled off.
- **Sign facing indicators.** When the "Sign facing" layer is enabled,
  locations with arrow-linked signs display radial chevron pills showing
  which direction each group of signs faces. Bearing is derived from
  linked traffic arrows (arrow bearing − 180°). Nearby bearings (±15°)
  cluster into the same group. Visible at zoom ≥ 17 as compact directional
  pills; hovering expands to show category icons and directional arrows.
- **Legend overlay on map.** The legend moved from the sidebar to a
  slide-out panel on the left edge of the map canvas. A vertical grip
  tab toggles the panel open/closed.
- **`buildFacingHoverContent()`** — lightweight hover overlay builder
  showing category icons and directional arrows (no sign text) for
  facing-expanded markers.
- **`buildLocationContent()`** — unified dispatcher that selects the
  appropriate marker builder based on facing layer state and zoom level.
- **`facingDetailForZoom()`**, **`groupAttachmentsByFacing()`**,
  **`buildFacingGroup()`**, **`buildFacingCenter()`**,
  **`buildFacingSymbolContent()`** — radial layout system for sign
  facing indicators.
- **Cached bearing map** — reverse lookup from attachment ID to arrow
  bearings, invalidated on link add/remove for efficient facing layout
  rebuilds.

### Changed
- **Sidebar restructured.** Replaced the three-panel accordion (Filters /
  Layers / Legend) with flat titled sections: "Filters & Layers" combines
  status/template filters with layer toggles; "Add to Map" is a distinct
  titled section for location and arrow placement buttons.
- **Sidebar body padding** removed from the card body; each section
  manages its own padding via `.signs-sidebar-section`.
- **Location list** padding adjusted to match the new section-based layout.
- **Legend inline styles replaced** with CSS classes
  (`.signs-legend-arrow-icon`, `.signs-legend-mount-icon`).
- **Zoom-change handler** now tracks both `currentDetailLevel` and
  `currentFacingLevel`, triggering marker rebuilds when either threshold
  is crossed (17 for facing symbols, 19 for full detail).
- **Hover-expand system** extended to work on facing-symbol markers at
  all zoom levels (not just compact mode below zoom 19).

### Known Issues
- Facing hover overlay shows all signs for a location rather than only
  the signs linked to the hovered directional group — planned for 2.49.0.
- The 110×110 px facing layout hitbox can overlap nearby traffic arrow
  markers at close spacing — z-index refinement planned.

## 2.47.0 — Sign Map Publish to SharePoint + Blob Storage

### Added
- **Publish sign map as PDF.** OVERSEER+ users can click the "Publish"
  button on the print view toolbar to generate a PDF snapshot of the
  current sign map. The PDF is uploaded in parallel to both Azure Blob
  Storage (`published-files` container) and SharePoint / OneDrive
  (`Maps/Sign Maps` subfolder), then recorded in a new `published_files`
  database table. The SharePoint copy appears automatically on the Maps
  resource page for all volunteers.
- **Publish toast notification.** A green toast with "Published!" and a
  direct SharePoint link appears on success, replacing the previous
  multi-line alert dialog.
- **`published_files` table.** Generic audit table tracking published
  file type, filename, blob name, SharePoint URL, publisher, and
  timestamp. Supports future file types beyond sign maps.
- **`lib/publishSignMap.js`** — Puppeteer-based PDF generation +
  dual-destination upload orchestrator.
- **Blob Storage published-files container** — `uploadPublishedFile()`
  and `streamPublishedFileToResponse()` functions in `blobStorage.js`.
- **Map type query parameter** — the print view now accepts `?mapType=`
  to set Road or Hybrid on load (used by the Puppeteer internal render).
- **`window.signsMapReady` signal** — set by `signsMapPrint.js` after
  tiles load and markers are placed, consumed by Puppeteer's
  `waitForFunction()` to know when the page is ready for PDF capture.

### Changed
- **`signsRouter` factory** now accepts `serverPort` and `graphConfig`
  dependencies for the publish pipeline.
- **Puppeteer request interception** spoofs the `Referer` header on
  Google Maps API requests so the API key's HTTP referrer restrictions
  are satisfied when rendering from `127.0.0.1`.

## 2.46.0 — Print Mount Icons & Building Overlays

### Added
- **Print marker mount-type icons.** Each print marker now shows a small
  FontAwesome icon (cone, a-frame, existing-structure) below the pill grid,
  visually indicating the physical mounting method. A "Mount Types" section
  was added to the print legend alongside the existing Sign Types and Status
  sections.
- **Print marker anchor fix.** Print markers now use `transform: none`,
  letting AdvancedMarkerElement's native center-bottom anchor place the
  mount-type icon at the exact geographic point. Previous percentage- and
  pixel-based transforms caused vertical drift across zoom levels.
- **Building polygon overlays.** Three convention-area buildings (MVP Arena,
  MVP Parking, OGS East Garage) are highlighted with semi-transparent
  colored polygon outlines on both the interactive and print sign maps.
  Outlines are traced in Google My Maps, exported as KML, and parsed
  per-request from `src/config/buildings.kml`. Colors and IDs are mapped
  via `OVERLAY_STYLES` in `src/config/mapOverlays.js`.
- **Shared overlay renderer** (`public/js/signsMapOverlays.js`). Both
  `signsMap.js` and `signsMapPrint.js` call `window.signsMapOverlays.render()`
  after map initialisation. Labels use `collisionBehavior:
  OPTIONAL_AND_HIDES_LOWER_PRIORITY` to yield to sign markers when space
  is tight.

### Changed
- Print legend grid expanded from 3 to 4 columns to accommodate the new
  Mount Types section.
- `signsRoutes.js` now imports `getMapOverlays()` and passes the parsed
  overlay array in bootstrap JSON for both map routes.

### New Files
- `src/config/buildings.kml` — KML polygon data exported from Google My Maps.
- `src/config/mapOverlays.js` — KML parser with style lookup.
- `public/js/signsMapOverlays.js` — shared polygon + label renderer.

## 2.45.0 — Street View

### Added
- **Street View overlay** for sign locations and traffic arrows.
  - Single-click info sheet and right-click context menu both offer a "Street View" button on locations and arrows.
  - Locations: camera approaches from 20 m behind the sign using `front_bearing`; restores saved panorama state if previously saved.
  - Arrows: camera uses the arrow's own bearing for approach direction, targeting the linked location's coordinates (or the arrow's own if unlinked); restores saved arrow panorama state if available.
  - "Save as Photo" (locations only, canManage): captures a static image from Google Street View Static API and saves it as the location photo, persisting the camera state for future restoration.
  - "Save View" (arrows only, canManage): persists the panorama camera state (panoId, heading, pitch, fov) on the arrow without capturing a photo.
  - Escape key dismisses the overlay (checked before existing Escape cascade).
  - No-imagery detection with fallback link to Google Maps.
  - Full CSS for the overlay was already in place from pre-2.40 work; no style changes needed.
- **DB: `sv_pano_id`, `sv_heading`, `sv_pitch`, `sv_fov`** columns on both `sign_locations` and `sign_traffic_arrows`.
- **Route: `POST /signs/locations/:locationId/street-view-photo`** — server-side Google SV Static API fetch, blob upload, and DB persist.
- **Route: `PATCH /signs/arrows/:arrowId/street-view-state`** — persist arrow panorama camera state.
- **`setTrafficArrowSvState()`** in dbSync for arrow SV persistence.
- **`setSignLocationPhoto()`** now accepts optional `svState` parameter; `clearSignLocationPhoto()` clears SV columns.

### Migrations
- `sign_locations_sv_state.sql` / `sign_locations_sv_state_demo.sql`
- `sign_arrows_sv_state.sql` / `sign_arrows_sv_state_demo.sql`

## [2.44.0] - 2026-06-09

### Added
- **Sign categories.** New `sign_category` column on `signs` table with five
  values: `parking` (blue **P**, blue border), `accessible` (♿, white-on-blue
  inverted), `dropoff` (🧳 person-walking-luggage), `info` (ⓘ, white-on-black
  inverted), and `warning` (⚠, black-on-yellow inverted). Category icons
  appear on map markers, print markers, the sign library, and the builder
  preview. Category picker dropdown added to the Sign Builder form.
- **Sign types legend.** Both the interactive map sidebar legend and the print
  map legend now include a "Sign types" section showing colored icon pills
  for each category.
- **Arrow link highlight.** Hovering or selecting an arrow highlights only the
  specific linked signs at each location (per-attachment targeting via
  `data-attachment-id`). Non-linked signs at the same location are hidden
  during the highlight. Replaced the old whole-marker glow with individual
  sign card scale + cyan glow treatment.

### Changed
- **Status colors.** Planned → orange (`#e67700`), installed → vivid green
  (`#2b8a3e`), removed → solid red (`#dc3545`). Applied consistently across
  full-size markers, compact markers, legend dots, inline JS borders, and
  print legend dots.
- **Print markers.** Each attachment rendered as a compact icon + arrow pill
  in a 2-column grid (replacing the single top-sign abbreviation). Category
  colors applied per pill.
- **Print legend.** Removed abbreviation-based Sign Key section and Marker
  Colors section. Added static Sign Types section with colored pills.
  Location count retained.
- **Sign preview text.** Removed `max-width: 20ch` truncation on map markers
  so full sign names display.

### Removed
- **Marker color picker** from the location editor (swatches UI removed).
- **Marker colors legend** from both the interactive map sidebar and print
  map legends.
- **Sign ID numbers** from all template filter dropdowns (interactive map,
  print map, and add-sign dropdown in the location editor).

### Fixed
- **Arrow rotation after editor save.** `refreshArrowMarker` now re-calls
  `attachArrowShiftGate` on the new content element, restoring the rotation
  handle listener that was lost when `marker.content` was replaced.
- **`getSignById` SQL error.** Added missing `INNER JOIN dbo.signs s2` to
  the attachment sub-query (fixes `s2.sign_text could not be bound`).
- **`placement_count` alias.** Renamed the `attachment_count` SQL alias in
  `getSigns` to `placement_count` to match what `signsList.ejs` reads.
- **`createSign` / `updateSign` duplication.** Restored the `createSign`
  function with its INSERT statement after it was accidentally overwritten
  with a copy of `updateSign`.

## [2.43.0] - 2026-06-09

### Added
- **Sign Map: click interaction overhaul.** Single click on a location or
  arrow marker opens a read-only info sheet (slide-up panel); double-click
  opens the editor (OVERSEER+); right-click opens a context menu with Edit
  and Delete (OVERSEER+). Clicking empty map space deselects the active
  marker and dismisses all overlays. Sidebar list rows now open the info
  sheet instead of the editor. Escape key cascades: dismiss context menu →
  exit placement mode → deselect all.
- **Context menu.** Floating right-click menu on location and arrow markers
  with Edit and Delete actions (OVERSEER+). Positioned at cursor, dismissed
  on click-away, scroll, or Escape. Appended to `document.body` to avoid
  Google Maps' `all: revert` CSS reset.
- **Geofencing reinstated.** `signsGeofence.js` rewritten for the
  locations/attachments data model. `window.signsMapApi` re-exposed from
  `signsMap.js` with `getLocations`, `findLocation`, `deriveStatus`,
  `selectMarker`, `quickSetLocationStatus`, `canManage`, and `getMapRef`.
  Proximity distance displayed in feet. `quickSetLocationStatus` sets all
  attachments on a location to the chosen status in one tap. FAB placed in
  Google Maps control stack with inline styles. Auto-follow removed to
  prevent vector-tile style corruption on pan.
- **Arrow direction pulse.** Hovering any traffic arrow marker fires a
  repeating approach-light animation: five ghost arrows pulse tail-to-head
  in bright orange, ending with a glow on the real arrow. Repeats until the
  cursor leaves. Single-clicking an unlinked arrow also triggers the pulse.
  Linked arrows show the info sheet on click instead.
- **`selectMarker` `noPan` option.** Geofence proximity detection selects
  markers without panning, preventing vector-tile reloads that corrupt
  cloud-based map styling.

### Changed
- **Mount type icons** in map markers switched from hand-drawn SVGs to
  FontAwesome icons (`fa-signs-post`, `fa-triangle-exclamation`, `fa-tent`,
  `fa-building`), matching the sidebar legend.
- **Marker click handlers** switched from `marker.addListener("click")`
  (Maps API synthetic event) to `marker.element.addEventListener("click")`
  (native DOM on the persistent host element). Survives both post-drag
  click suppression and `marker.content` swaps on zoom transitions. A
  no-op `marker.addListener("click", () => {})` keeps markers clickable
  in the Maps API so clicks don't fall through to the map.

### Fixed
- **Proximity bar race condition.** `hideProximityBar` now uses a tracked
  `transitionend` handler that `showProximityBar` explicitly cancels,
  preventing a stale listener from re-adding `d-none` after a rapid
  hide → show sequence.
- **Duplicate geofence CSS.** Removed ~290 lines of duplicate FAB, blue dot,
  and proximity bar styles that were injected mid-rule during an earlier
  edit, breaking the `.signs-composer-status` rule.

## [2.42.0] - 2026-06-09

### Changed — Sign Map: arrow geometry, cursors, and interaction zones

- **Arrow tip pinning.** Arrow rotation moved from CSS `transform: rotate()`
  on the wrapper to SVG `<g transform="rotate(B, cx, cy)">` inside the
  viewBox. The wrapper stays a stable 40×64 / 20×20 layout box so the
  GMP-ADVANCED-MARKER element no longer dynamically resizes to the rotated
  bounding box — `translate(-50%, -100%)` percentages are now constant.
  `translateY(58px)` (full) / `translateY(16px)` (compact) bridges the tip
  to the bottom-center anchor. SVG `overflow: visible` prevents clipping
  when the rotated tail extends beyond the viewBox.
- **Interactive zones.** Arrow markers now use explicit hit zones instead of
  relying on the SVG shape. A `.signs-arrow-zones` container rotates with
  the arrow visual and holds two children: a 50px body zone at the arrow
  midpoint (move/hover target) and the 36px rotation handle at the tip.
  The SVG remains `pointer-events: none`. Zones survive all rotations
  with predictable hit areas.
- **Cursor system overhaul.** Custom `--cursor-rotate` CSS variable (SVG
  data URI with white outline for satellite-tile visibility). Cursor rules:
  normal = default; placement mode = crosshair (CSS class, not inline
  style); Shift+hover on location markers = move; Shift+hover on arrow
  body zone = move; Shift+hover on rotation handle = rotation cursor.
  Active rotation and active drag cursors forced on `body *` to override
  Google Maps' internal `.gm-style` cursor styles.
- **Arrow placement crosshair.** `enterArrowPlacingMode` now uses CSS
  class `.signs-map-placing-arrow` (matching the `.signs-map-placing`
  pattern) instead of `mapRef.getDiv().style.cursor`, fixing the cursor
  being overridden by Google Maps' internal `.gm-style` divs.
- **Rotation handle hover hint.** `.signs-map-shift-held .signs-arrow-handle:hover`
  shows a cyan border circle with a rotation icon background-image (SVG).
- **Drag guard overhaul.** Replaced `stopImmediatePropagation` shift-gate
  with dynamic `gmpDraggable` toggling via `updateDraggableState()`.
  All markers start `gmpDraggable: false`; toggled to `true` only when
  Shift is held and zoom ≥ `MIN_ZOOM_FOR_DRAG`. Called from keydown/keyup,
  `zoom_changed`, and `window blur`. `attachLocationShiftGate` is now a
  no-op; `attachArrowShiftGate` reduced to rotation-only interception.
- **Rotation zoom guard.** Arrow rotation now requires
  `canDragAtCurrentZoom()` — blocked at low zoom levels.
- **Click handler.** Markers use `marker.addListener("click")` (Maps API
  method) for reliable click tracking after drag operations.
- **`lastDragEndTime` on rotation end.** Suppresses accidental click
  immediately after completing a rotation.
- **Bearing input removed.** The heading number field is removed from the
  arrow editor — the rotation handle is the primary UX. `saveArrowEditor`
  reads `arrow.bearing` directly from in-memory state.
- **Initial detail level.** `addMarkerForLocation` and `addMarkerForArrow`
  now respect `currentDetailLevel` at creation, building compact content
  when the page loads below zoom 19 instead of always building full-detail.

### Fixed

- **Hover-expand collapse.** Compact location markers that expand on hover
  now collapse reliably when the mouse leaves. The `mouseleave` listener
  is bound to the persistent GMP host element (`gmp-advanced-marker`) via
  `content.parentElement`, not the swapped content element. A content swap
  under a stationary cursor suppresses `mouseenter` on the new element, so
  a `mouseleave` bound to it would never fire until re-entry. The host is
  never replaced, so its hover tracking is continuous. Dataset guard
  `hoverCollapseBound` prevents duplicate binding across expand/collapse
  cycles.

### Added

- **Per-sign highlight on arrow link hover.** Hovering a linked-sign row
  in the arrow editor or browsing the link picker highlights the specific
  sign card on the map with `signs-map-marker-sign-highlighted` (cyan
  border + glow). If the target sign is on a compact marker, it is
  temporarily expanded. Markers expanded for link highlighting are tracked
  separately (`linkExpandedMarkers` Set) and collapsed on clear. Map pans
  to the sign only if outside the current viewport.
- **Arrow hover → linked signs glow.** Hovering an arrow marker on the
  map highlights all associated sign cards via `highlightArrowLinks()`.
  Listeners attached to `marker.element` (persistent GMP host) so they
  survive content swaps.
- **Bootstrap dropdown link picker.** Replaced the native `<select>` in
  the arrow link form with a Bootstrap dropdown menu. Each item fires
  `mouseenter` → `highlightLinkedSign` for live feedback as you browse.
  Click to link, dropdown auto-closes. Items sorted by distance
  (closest first) and filtered to within 300 ft of the arrow. Distance
  badge shown on each item. Empty state messages distinguish "all linked"
  from "none within range." Location IDs removed from display.
- **`approxDistanceFt` utility.** Flat-earth approximation for short
  distances; used by the link picker to sort and filter candidates.
- **`data-attachment-id`** attribute added to sign cards in
  `buildMarkerContent` for per-sign DOM targeting.

## [2.41.0] - 2026-06-08

### Changed — Sign Map UX refinements
- **Arrow tip as reference point.** Traffic arrow markers now anchor at the
  arrow tip instead of the element center. Rotation pivots around the tip.
  Full arrows offset by `translateY(26px)`, compact arrows by `translateY(6px)`.
  CSS `transform-origin` set to `50% 9.375%` (full) and `50% 20%` (compact).
- **Mount-type icons on compact markers.** Zoomed-out disc markers now show
  an inline SVG icon for the mount type (cone, a-frame, existing-structure /
  telephone pole) instead of the first sign's abbreviation. A count badge
  appears for 1+ attachments. Locations with no mount type show a bullet
  fallback.
- **Mount-type label on full markers.** Zoomed-in sign stacks now display a
  small icon + text label (e.g. "Cone", "A-frame") below the sign stack.
- **Hover-to-expand compact markers.** At zoom < 19, hovering a compact disc
  temporarily expands it to the full sign stack after a 250 ms debounce.
  Collapse after mouse leave with a 150 ms grace period. Desktop only (no-op
  on coarse-pointer devices).
- **Click-after-drag suppression.** Marker clicks (location and arrow) are
  suppressed for 300 ms after a drag or map pan ends, preventing accidental
  editor opens on pointer release.

### Fixed
- **Shift-gate consolidation.** Replaced seven copy-pasted inline
  `pointerdown` shift-gate blocks with two centralised helpers:
  `attachLocationShiftGate(content)` and `attachArrowShiftGate(content, arrowId)`.
  Fixes sporadic shift-gate failures caused by content-swap paths that missed
  re-attaching the listener (hover expand/collapse, detail level change,
  `refreshMarker`).
- **Duplicate JSDoc blocks** cleaned up in `addMarkerForLocation`,
  `buildArrowMarkerContent`, `addMarkerForArrow`, and
  `buildCompactLocationContent`.

## [2.40.0] - 2026-06-05

### Changed — Sign Map overhaul (location-based architecture)
- **New data model.** Replaced the flat `sign_placements` table with three
  entities: `sign_locations` (physical mounting points), `sign_attachments`
  (signs mounted on a location with per-attachment status and stacking order),
  and `traffic_arrows` / `traffic_arrow_signs` (road-surface directional
  indicators linked to specific attachments — Phase 3 tables, created now).
  *SQL migration required: `scripts/migrations/sign_overhaul.sql` (dbo) and
  `sign_overhaul_demo.sql` (demo). Drops `sign_placements`; all existing
  placement data and photos are removed.*
- **Stacked sign markers.** Map markers now render as a vertical stack of
  sign-preview blocks, one per attachment sorted by `sort_order`. Empty
  locations show a dashed placeholder. Per-attachment status colors
  (border tint) are visible within the stack.
- **Location-based sidebar.** The sidebar list groups by location with
  nested sign rows showing sign name, arrow direction, and status badge.
  Mount type and location notes shown as a sub-line.
- **Offcanvas editor redesigned** for location + attachment management:
  location fields (coordinates, mount type, a-frame bearing, marker color,
  notes, photo) at the top, followed by a draggable attachment list with
  status cycling (click badge to cycle planned → installed → removed),
  remove buttons, and an inline "Add sign" form with template picker,
  arrow direction picker, and face selector (for a-frames).
- **Drag-to-reorder attachments** in the editor. Reorder persists via
  `PUT /signs/locations/:id/attachments/reorder` (single CASE UPDATE).
- **Hide overlays on drag.** Moving a location hides all context menus,
  info sheets, and tooltips so only the pin is visible during repositioning.
- **Print map updated** for the new data model. Markers show the top sign's
  abbreviation + arrow; legend maps abbreviations to full sign names.

### Added
- **Printable sign map (Phase 1).** New route `GET /signs/map/print` renders
  a WYSIWYG print-optimised view with a 7 in × 7 in square map on a
  letter-portrait page preview. Users pan/zoom to frame their view, then
  print — what they see is what they get. Toolbar with Road/Hybrid toggle,
  status + template filters, fit-to-markers button, and print button.
  Legend below the map with sign key, status dots, and color swatches.
  Print button added to the main sign map sidebar header.
  New files: `signsMapPrint.ejs`, `signsMapPrint.js`, `signsPrint.css`.
- `pole` added to valid mount types.
- New API routes: `POST/PUT/DELETE /signs/locations`, attachment CRUD under
  `/signs/locations/:id/attachments` and `/signs/attachments/:id`, reorder
  via `/signs/locations/:id/attachments/reorder`, location photos via
  `/signs/locations/:id/photo`.

### Removed
- `sign_placements` table and all placement-specific API routes.
- Geofence FAB, proximity bar, Street View overlay, and placement composer
  (temporarily removed — will return in later phases adapted to the new
  location-based model).

## [2.39.0] - 2026-06-04

### Added
- **Sign Map geofencing (Phase 4).** `manageSigns` users see a floating GPS
  button (bottom-right of the map) that toggles continuous location tracking.
  When active, a blue pulsing dot shows the user's live position and the map
  auto-follows. When the user comes within 75 m of a sign placement, a
  proximity bar slides up from the bottom of the screen showing the sign
  preview, live distance readout, a photo thumbnail (tap to expand), and
  one-tap Planned / Installed / Removed status buttons. Dismissing a
  placement suppresses it for the remainder of the tracking session.
  Auto-follow pauses for 5 s when the user manually pans or zooms.
  New file: `public/js/signsGeofence.js`.
- **`window.signsMapApi`** — `signsMap.js` now exposes a minimal API object
  (`getPlacements`, `findPlacement`, `selectMarker`, `quickSetStatus`,
  `canManage`, `getMapRef`) so companion modules can interact with the map
  without reaching into the IIFE's private scope.

### Fixed
- **Travel-handle rotation no longer opens the info sheet** — `lastDragEndAt`
  is now set on travel-handle `pointerup`, matching the existing position-drag
  guard so the synthetic click after pointer release is suppressed.

## [2.38.0] - 2026-06-03

### Added
- **Street View camera position persistence.** After a Street View snapshot
  is saved as a placement's photo, the panorama ID, heading, pitch, and FOV
  are stored in four new nullable columns on `sign_placements` (`sv_pano_id`,
  `sv_heading`, `sv_pitch`, `sv_fov`). The next time Street View is opened
  for that placement it restores the exact panorama and camera angle instead
  of recalculating the approach position from scratch. Falls back to the
  computed approach when no snapshot state has been saved.
  *SQL migration required: `ALTER TABLE dbo.sign_placements ADD sv_pano_id
  NVARCHAR(100) NULL, sv_heading DECIMAL(6,2) NULL, sv_pitch DECIMAL(6,2)
  NULL, sv_fov DECIMAL(6,2) NULL;`*
- **Operations hub accessible to `viewSigns` users.** `GET /oversight/tools`
  gate lowered from `editVolunteerInfo` → `viewSigns`, opening the hub to
  REGISTERED volunteers (and anyone with the delegated `manageSigns`
  permission). The Operations nav dropdown gate was widened to match.
- **Sign Map card** added to the Operations hub Signs section; **Sign Map
  link** added to the Operations nav dropdown.
- **`public/styles/volunteerAccountOversight.css`** — new stylesheet for the
  Edit Volunteer page. Accordion sections in edit mode (`data-editing="true"`)
  receive a blue left-accent shadow and a light background tint. Unchecked
  checkboxes gain a darker border so they are clearly visible against the
  background. Active text inputs and selects gain a primary-color border.
  Locked-mode form controls are slightly muted to reinforce read-only state.

### Changed
- **Oversight Tools renamed to Operations** across the hub page title, h1,
  and nav dropdown label.
- **Sitemap page title** now wrapped in a frosted-glass backdrop
  (`rgba(0,0,0,0.45)` with `backdrop-filter: blur`). Section heading text
  changed to white with a dark text-shadow so both read over the hero photo.

### Fixed
- **Canvas compositing aspect ratio.** `composerSave()` called
  `ctx.drawImage(bgImg, 0, 0, W, H)`, which ignores the CSS
  `object-fit: contain` on `.signs-composer-bg` and stretches the
  background to fill the full stage, displacing the sign overlay relative
  to the photo content. Fixed by computing the `object-fit: contain` render
  rectangle (`scale = min(stageW/nW, stageH/nH)`, centered), sizing the
  canvas to the image content area only, drawing the background without
  stretch, and subtracting the letterbox offset from the sign coordinates.
  The saved JPEG now matches the photo's native aspect ratio and the sign
  appears exactly where it was positioned on screen.

## [2.37.0] - 2026-06-03

### Added
- **Separate Take Photo / Upload buttons** in the placement editor.
  "Take Photo" uses `capture="environment"` to go straight to the
  device camera on mobile; "Upload" opens the gallery / file picker.
  Both inputs feed the same upload pipeline. The has-photo state now
  shows "Retake" (camera), "Replace" (gallery), and "Remove".
- **Save Street View as Photo.** A "Save as Photo" button in the
  Street View overlay header (visible to OVERSEER+ / delegated
  `manageSigns` users) captures the user's exact panorama position,
  heading, pitch, and FOV. The server fetches the corresponding image
  from the Google Street View Static API (`pano=` mode so the saved
  view matches exactly what the user sees, regardless of auto-
  calculated approach position) and uploads it to Azure Blob Storage
  via the same pipeline as regular photo uploads.
- **Existing photo as composer background.** The placement composer
  toolbar now shows an "Existing photo" button (when a photo exists)
  alongside Upload. Loads the placement's current
  photo as the background so the sign overlay can be positioned on
  a real field photo.
- **Photo credit line** beneath the "Photo of installed sign" header in
  the editor: "Photo taken by: First Last — dd/mm/yyyy". New DB columns
  `photo_taken_by` and `photo_taken_at` on `sign_placements`.
- **New route** `POST /signs/placements/:id/street-view-photo` —
  accepts `{ panoId, heading, pitch, fov }`, fetches 640×480 JPEG
  from the SV Static API, processes through sharp, and stores in blob.

### Changed
- **Composer toolbar** no longer offers Street View as a background
  source — redundant now that the main Street View overlay has "Save
  as Photo". Background options are now Upload and Existing photo.
- **Street View and Compose buttons** moved from the editor action bar
  to the photo section, beneath the upload/replace controls.

## [2.36.3] - 2026-06-03

### Fixed
- **Mobile: pressing a sign disabled the map and scrolled the page instead
  of panning.** Two independent layers were each claiming one-finger touch:
  - The map had no `gestureHandling` set, so Maps defaulted to `auto`, which
    resolves to `cooperative` on a scrollable page — one finger scrolls the
    document, two fingers pan the map. Set `gestureHandling: "greedy"` so a
    single-finger drag always pans the map.
  - Marker content carried `touch-action: manipulation`, which still lets the
    browser treat a single-finger drag as a page scroll and turns the
    follow-up `touchmove` events non-cancelable before Maps' pan handler can
    run. Changed to `touch-action: none` on `.signs-map-marker` and its
    descendants so the gesture stays cancelable and reaches Maps regardless of
    which part of the marker (full sign body or compact disc) is pressed.
  - Note: `greedy` also enables scroll-wheel zoom on desktop without holding
    Ctrl, which is expected for a dedicated full-page map tool.

## [2.36.2] - 2026-06-02

### Fixed
- **Shift-gate bypass at full zoom after successful drag/rotation.**
  At full detail level, the marker wrapper contains child elements
  (sign text, arrow, travel handle). The capture-phase `pointerdown`
  listener on the wrapper was returning early when the event target was
  the travel handle, allowing Maps to receive the event and start a
  marker drag without Shift. Fixed by removing the early-return for the
  handle — `stopImmediatePropagation` now fires for all non-Shift
  pointerdowns on any part of the marker, including the handle area.
  The handle's own Shift-gated listener still runs correctly when Shift
  is held. Also set `.signs-map-marker-sign { pointer-events: none }` so
  pointer events on the sign body route to the wrapper rather than the
  child element, closing a parallel bypass path at full zoom.

## [2.36.1] - 2026-06-02

### Changed
- **Shift-gate on marker drag and travel-handle rotation (desktop).**
  Marker position drags and travel-direction handle rotations now require
  Shift to be held at the start of the drag. A plain drag on a marker
  (without Shift) falls through to the normal Google Maps pan gesture
  instead of moving the sign. This prevents accidental sign displacement
  when a user is panning the map near a placed sign.
  - Holding Shift while hovering any marker shows a `grab` cursor as a
    visual affordance that Shift+drag is available.
  - Arrow-key nudging is unchanged — no Shift required for fine/coarse nudge.
  - Legend updated to show `Shift+drag marker` and `Shift+drag handle`.
  - Touch devices are unaffected (drag already disabled on touch).

## [2.36.0] - 2026-06-02

### Added — Sign Map Mobile UX Pass

#### Info sheet (bottom card — all devices)
- Tapping or clicking any sign marker or sidebar placement row now opens a
  **bottom info sheet** before the full editor, giving all users a quick-peek
  summary without immediately committing to an edit. The sheet shows the sign
  preview, status badge, mount type, location notes, coordinates, and a photo
  thumbnail (tap to open lightbox). Action buttons provide the full feature set:
  - OVERSEER+: **Edit placement** (primary, blue), quick **status buttons**
    (Planned / Installed / Removed in a 3-column grid), Street View, Get
    directions, Copy coordinates, Delete.
  - View-only (REGISTERED / KEYMAN): Street View, Get directions, Copy
    coordinates, View photo (when a photo exists).
- The sheet slides up from the bottom of the viewport with a spring-eased
  CSS transition. On ≥768px screens it is constrained to a 480px centred card.
- **Swipe-to-dismiss** — drag the pill handle or the header area downward ≥80px
  to close. Short drags snap back. Tapping the backdrop also dismisses.
- **Escape key** cascades in order: Street View → info sheet → deselect marker.
- The sheet is accessible to all roles on all devices.

#### Touch device protection
- **Drag-to-reposition is disabled on touch devices.** `gmpDraggable` is set
  to `false` at marker construction time when `isTouchDevice` is true. A
  post-construction force-disable loop in `initMap` catches any marker built
  before the device flag was confirmed (covers DevTools emulation mid-session).
- The `dragend` listener contains a belt-and-suspenders snap-back: if a drag
  fires on a touch device despite the above (e.g. DevTools switch), the marker
  is immediately snapped back to its stored position and `persistDrag` is not
  called.
- `persistDrag` has a final guard that snaps the marker and returns early if
  `isTouchDevice` is true — the position is never sent to the server.
- `isTouchDevice` is evaluated at page load via
  `window.matchMedia("(pointer: coarse)").matches`.

#### Travel handle — desktop only
- The direction-of-travel drag handle is hidden on coarse-pointer (touch)
  devices via `@media (pointer: coarse) { .signs-map-travel-handle { display: none } }`.
- `attachTravelHandleListeners` returns early when `isTouchDevice` is true.

#### Geolocation — "Use my location"
- A **location crosshairs button** next to "Add placement" triggers `geotagPlacement('new')`,
  which calls `navigator.geolocation.getCurrentPosition` with `enableHighAccuracy: true`
  and drops a pending ghost marker at the GPS fix without requiring a map tap.
  If a ghost marker already exists (the user tapped first), it is repositioned.
- An **"Update to my location"** button in the offcanvas editor coordinate row
  (OVERSEER+, existing placements only) calls `geotagPlacement('existing')`, moves
  the marker visually, and pre-fills the lat/lng inputs. The save still requires
  an explicit click — the position is not auto-persisted.
- Both buttons show a spinner and disabled state while the GPS fix is pending.
- An **accuracy badge** appears below the coordinate inputs for 6 seconds after
  a fix: `GPS fix: ±Nm (Excellent / Good / Fair / Poor)`. Thresholds: ≤5m
  Excellent, ≤15m Good, ≤40m Fair, otherwise Poor.
- Geolocation errors (permission denied, unavailable, timeout) surface as
  inline text in `#editorFeedback`.

#### Sidebar filters — collapse on mobile
- On `<lg` breakpoints the sidebar filter body (`#sidebarFiltersBody`) is
  collapsed by default. A **Filters** toggle button in the card header (hidden
  on `≥lg`) expands/collapses it with an animated chevron — same Bootstrap
  collapse pattern used elsewhere in the app.

#### Coordinate inputs — editable for canManage on touch
- The lat/lng fields in the editor are `readonly` only for view-only users.
  OVERSEER+ users can type coordinates directly (important now that drag is
  disabled on touch). The hint text updates accordingly: desktop shows
  "Drag the marker on the map to reposition", mobile shows
  "Enter coordinates manually, or tap the map to place."

#### Legend updates
- Keyboard shortcut entries (`<li>`) are hidden on `<lg` screens via
  `d-none d-lg-flex`; a "Tap marker → View details & actions" hint is shown
  instead.
- The direction-of-travel legend section is hidden on mobile via
  `d-none d-lg-block / d-none d-lg-flex`.
- Placement list `max-height: 40vh` cap removed on `≤991px` (the list sits
  inside a collapsible section and the page scrolls natively on mobile).

### Fixed
- **Accidental drag corruption** — three markers were displaced by accidental
  drags during mobile DevTools emulation testing before the touch guards were
  in place. The guards prevent any future occurrence; affected placements
  should be corrected via the editor's coordinate inputs or the "Update to my
  location" GPS button.

## [2.35.0] - 2026-06-02

### Added — Phase 2d: Delegated `manageSigns` Permission

#### Extra-permissions system
- New generic delegated-permissions mechanism: `req.session.extraPermissions`
  (string array) is built at login from per-volunteer flag columns on
  `volunteer_in`. `requirePermission()` checks this array as a fallback after
  the role-matrix check, so any permission can be granted to an individual
  volunteer without a role promotion. Adding a future delegated permission
  requires only a new DB column and one line in the login handler — no further
  changes to `requirePermission()`.
- First use: `extra_signs_placement BIT NOT NULL DEFAULT 0` on `volunteer_in`.
  When set, grants `manageSigns` to a REGISTERED volunteer without promoting
  them to OVERSEER.

#### ADMIN/ASSISTANT_ADMIN UI
- A new **Delegated Permissions** section appears in the Assignment & Role
  accordion on the Edit Volunteer page for ADMIN and ASSISTANT_ADMIN users.
- Contains a single **Manage sign placements** toggle (checkbox). When checked,
  the volunteer gains full `manageSigns` access — they can create, edit, drag,
  and delete sign placements on the Sign Map.
- The toggle is disabled (read-only) until the section's **EDIT** button is
  clicked, matching the existing Assignment section pattern.
- OVERSEER users editing a volunteer do not see this section — they can only
  set REGISTERED/KEYMAN role and crew flags as before.
- Server-side guard in `POST /edit-volunteer/assignment`: the
  `extra_signs_placement` value is stripped entirely when the actor is below
  ASSISTANT_ADMIN, so a crafted POST body cannot elevate a volunteer's
  permissions.

#### `dbSync.js`
- `updateVolunteerAssignment` gains a new `extraPerms` parameter
  (`{ extraSignsPlacement?: boolean }`) and writes `extra_signs_placement`
  in the same UPDATE as the role and crew columns.

### Fixed
- **Dashboard dept pill missing color on initial load** (`views/index.ejs`) —
  the server-rendered dept pill was slugified from `shift.dept_name`
  (`"Drop-off / Pickup"` → `db-dept-drop-off---pickup`), while
  `dashboardShifts.js` correctly uses `shift.dept_key`
  (`dropoff_pickup` → `db-dept-dropoff-pickup`). The CSS class never matched
  on first load; only after the first day-navigation (which uses the JS
  renderer) did the color appear. Fixed by switching the EJS slug to use
  `dept_key` to match the JS renderer.

### Legend update (`signsMap.ejs`)
- Added a **Direction of travel arrow** section to the collapsible legend
  explaining the drag handle ("Drag handle → set direction") and the dashed
  unset state ("Dashed arrow → no direction set yet").
- Updated the Esc shortcut description to note the stepped Street View
  dismiss behavior ("second Esc closes Street View first").

---

## [2.34.0] - 2026-06-02

### Added — Sign Map Phase 3b: Direction of Travel Handle

#### Direction-of-travel arrow handle
- Full markers (zoomed in at or above the detail threshold) now display a
  100px direction arrow extending from the marker center. The arrow uses an
  inline SVG with a double-stroke technique — a wider white halo painted
  first, then a cyan (`#00d4ff`) stroke on top — identical to the
  high-contrast approach used in Windows cursor files. The shape reads
  clearly on any map tile color (asphalt, grass, snow, rooftop) without
  needing to know the background.
- OVERSEER+ users can **drag the handle** to set the direction of travel.
  The arrow rotates live during the drag; the bearing is saved automatically
  on release via a PUT to the placements endpoint. No Save button required.
- Bearing is stored in the existing `heading` column on `sign_placements`
  (repurposed — see below). The in-memory placement and the editor input
  both update live as the handle is dragged.
- **Unset state:** when no direction has been saved, the handle renders as
  a dashed semi-transparent arrow, signalling "drag me to set a direction."
- View-only users (REGISTERED / KEYMAN) see the handle when a direction is
  set, but it is not interactive — they see the bearing without being able
  to change it.
- Tooltip is suppressed while the pointer is over the handle so it does not
  obscure the drag target.

#### `heading` column repurposed as direction of travel
- The `heading` column on `sign_placements` previously held an ambiguous
  "camera facing direction." It now specifically means **direction of travel
  (0–360°, clockwise from north)** — the bearing drivers travel *toward* the
  sign. No schema change was required; all existing NULLs remain valid.
- The offcanvas editor label updated from "Heading (facing direction, 0–360°)"
  to **"Direction of travel (0–360°, optional)"** with new helper text
  explaining that the value drives the map arrow and Street View positioning.
  Users can still type a bearing directly in the input instead of dragging.
- JSDoc updated on `createSignPlacement` and `updateSignPlacement` in
  `dbSync.js` to reflect the new semantic.

#### Street View approach positioning
- `openStreetView()` now offsets the camera **20m behind the sign** along
  the reverse of the travel bearing (`SV_APPROACH_DISTANCE_METERS = 20`),
  placing the viewer where an approaching driver would be standing.
- The panorama POV heading is set to the travel bearing so the camera looks
  forward toward the sign face.
- When no direction of travel is set, behavior falls back to the existing
  placement-coordinate position with a "Rotate to face the sign" hint.
- The Street View header badge now reads `Xdeg direction of travel` to
  clarify what the bearing represents.

#### CSS architecture
- Rotation is driven by a `--travel-bearing` CSS custom property on the
  handle wrapper. JS uses `style.setProperty("--travel-bearing", ...)` rather
  than overwriting `style.transform`, preserving the positioning translate
  that centers the SVG on the marker.
- The whole-map `grabbing` cursor override (`.signs-map-bearing-drag`) is
  applied to `mapRef.getDiv()` during a handle drag so the cursor stays
  consistent even when the pointer moves off the handle during a fast rotation.

### Changed
- `TRAVEL_HANDLE_LENGTH` constant updated from 40px to 100px.

---

## [2.33.0] - 2026-06-02

### Added — Sign Map Phase 3: Street View Modal Overlay

#### Street View overlay
- A new full-screen modal overlay opens when viewing any sign placement in
  Street View. Triggered via the **Street View** button in the offcanvas
  editor (existing placements only) or via **View in Street View** in the
  right-click context menu.
- The overlay is `position: fixed`, `z-index: 1095` — above the offcanvas
  (1080), tooltip (1085), and context menu (1090); below the photo lightbox
  (1100). Fades in/out via a 150ms CSS opacity transition.
- The header bar shows the sign text + arrow glyph, a direction-of-travel
  badge (e.g. `90° direction of travel`), and a close button (×).
- When no direction of travel is set, the header shows a "Rotate to face
  the sign" hint in place of the badge.
- A no-imagery footer bar appears automatically when the panorama's
  `status_changed` event fires with a non-OK status. It offers a
  **"Open in Google Maps"** deep link as a fallback.
- The panorama is destroyed (not just hidden) on close so Google's internal
  event listeners don't leak between sessions.
- Escape key closes the Street View overlay first; a second Escape then
  deselects the map marker (stepped dismiss).
- The Google Maps native Street View pegman control is now enabled on the
  map (`streetViewControl: true`).

#### CSS reset for Street View pane
- `.signs-sv-pane` carries the same `all: revert` CSS reset block as
  `#googleMap` so Bootstrap's global button styles don't corrupt Google's
  Street View navigation controls.

#### `openStreetView()` function
- `openStreetView(placementId)` — creates a `StreetViewPanorama` at the
  placement's coordinates with `pov.heading` from the stored direction of
  travel (or 0 if unset) and `pov.pitch: -5` (slightly downward, natural
  "looking at a sign" angle).
- `closeStreetView()` — removes the overlay and releases the panorama.

---

## [2.32.0] - 2026-06-02
### Added — Sign Map Phase 2c: Tooltip, Context Menu, Lightbox, Legend

#### Hover tooltip
- Hovering over any marker shows a tooltip with the sign preview (text +
  arrow), a status badge (Planned / Installed / Removed), mount type,
  location notes, coordinates, and a thumbnail if a photo has been uploaded.
- Tooltip repositions after the thumbnail loads so it never clips the image.
- Moving the cursor from the marker onto the tooltip keeps it open (200ms
  hide delay); moving away dismisses it.
- Tooltip appended to `<body>` with `position: fixed` to escape the
  `#googleMap` CSS reset block.

#### Right-click context menu
- Right-clicking any placement marker opens a custom context menu with:
  - **Edit** — opens the offcanvas editor (always available).
  - **View photo** — opens the photo lightbox (only when a photo exists).
  - **Mark as Planned / Installed / Removed** — quick status change without
    opening the editor; skips the current status. OVERSEER+ only.
  - **Get directions** — opens Google Maps in a new tab routed to the
    placement coordinates.
  - **Copy coordinates** — writes `lat, lng` to the clipboard.
  - **Delete placement** — triggers the existing delete confirmation flow.
    OVERSEER+ only.
- Menu dismisses on outside click or Escape; positioned to stay within
  viewport bounds.
- Context menu also appended to `<body>` with `position: fixed`.
- Map background right-click suppressed (browser default menu prevented).

#### Photo lightbox
- Clicking **View photo** in the context menu (or editor) opens the full-size
  placement photo in a full-screen overlay.
- Dismiss by clicking the overlay background, the × button, or pressing Escape.

#### Collapsible legend
- A **Legend & Shortcuts** section at the bottom of the sidebar sidebar panel
  (collapsed by default) shows:
  - Status dots (Planned / Installed / Removed) with labels.
  - Marker color palette swatches.
  - Keyboard shortcut reference (arrow keys = 0.5m nudge,
    Shift+Arrow = 5m nudge, Esc = deselect, Right-click = context menu).
- Bootstrap collapse with an animated chevron toggle button.

#### Listener hygiene
- `attachMarkerHoverListeners()` added — re-attaches `mouseenter`,
  `mouseleave`, and `contextmenu` to the new DOM node whenever `marker.content`
  is replaced (detail-level swap, status change, color change, save from editor,
  bulk color apply). Ensures tooltip and context menu always work after any
  marker rebuild.

### Notes
- Mobile UX gaps noted: context menu long-press is intercepted by Google Maps
  on touch devices; `mouseenter` tooltip never fires on touch. A proper mobile
  pass (bottom sheet or tap-to-peek for view-only users) is deferred to a later
  minor version.

## [2.31.0] - 2026-06-02

### Added — Sign Placement Phase 2c: Map UX + Direction per Placement

#### Compact markers + zoom-based detail swap
- Markers now render as **32px colored discs** with abbreviation text and
  an arrow badge when zoomed out, swapping to the full sign-preview block
  at close zoom. The threshold is adjustable via an on-map control
  (bottom-left pill showing current zoom level and a Detail ≥ input) and
  persists across sessions via `localStorage`.

#### Sign abbreviation system
- New `abbreviation NVARCHAR(6) NULL` column on `signs` table.
- Server-side heuristic (`computeSignAbbreviation`) auto-generates a
  2–3 character abbreviation from sign text (first-letter-of-each-word
  for multi-word, first-three-chars for single-word, digits preserved).
- Sign Builder exposes an optional override field; leaving it blank uses
  the heuristic. Compact map markers display the abbreviation.

#### Per-placement marker colors
- New `marker_color NVARCHAR(20) NULL` column on `sign_placements`.
- Eight-color preset palette (red, orange, yellow, green, teal, blue,
  purple, pink) with a swatch picker in the offcanvas editor.
- **Bulk apply** button sets color on every placement of a sign template
  in one click via `PATCH /signs/:id/placements/color`.
- Custom color overrides the status-based color on both compact discs
  and full marker borders; status remains visible in the sidebar dot.

#### Arrow direction moved to placements
- New `arrow_direction NVARCHAR(20) NULL` column on `sign_placements`.
- Backfill migration copies each placement's direction from its template.
- Arrow picker added to the map's offcanvas editor (compact 3×4 grid);
  new placements pre-fill from the template's default direction but can
  be overridden before saving.
- Arrow picker **removed from Sign Builder** — templates are now
  direction-agnostic; one "DROP-OFF / PICKUP" template serves all
  directional variants as separate placements.
- `getSignPlacements` and `getSignPlacementById` now read
  `p.arrow_direction` instead of `s.arrow_direction`.

#### Map UX polish
- Sidebar filter section now has a **"Filter placements"** header with
  filter icon and a horizontal rule separating filters from the Add
  Placement action button, making it clear the controls are filters.
- Migrated marker click listener from deprecated `click` to `gmp-click`
  event (suppresses Google Maps deprecation warning and fixes a
  drag-without-DevTools bug in some browser versions).

### Fix

## [2.30.0] - 2026-06-02

### Added — Sign Placement Phase 2b: Photo Upload

Volunteers can now attach a photo to any sign placement to document its
real-world installation, condition, or location context. Photos are stored
in Azure Blob Storage with managed-identity auth, processed for size and
EXIF privacy, and served through an authenticated proxy route.

#### Azure infrastructure
- **New Storage Account** `albanyjwparkingstg` in the `Parking` resource
  group (East US, Standard LRS, StorageV2). Anonymous blob access disabled
  at the account level; minimum TLS 1.2; soft delete enabled (7 days).
- **New blob container** `sign-photos` with private access.
- **RBAC** — App Service managed identity `albanyjwparking` granted
  `Storage Blob Data Contributor` scoped to the storage account (for
  production); developer accounts granted the same role for local dev.
- **Key Vault `ApiStorage`** — new secret `SignPhotosStorageAccount`
  (value: `albanyjwparkingstg`) plumbed into `azureConfig.js`'s
  `SECRET_MAP` and `CONFIG`.

#### New dependencies
- `@azure/storage-blob` — official Azure SDK for blob operations.
- `@azure/identity` upgrade — pinned to `4.5.0` to resolve a downstream
  `@azure/msal-node` / `@azure/msal-common` mismatch that prevented
  startup with the previously-pulled-in `4.13.1`.
- `sharp` — image resize/recompress (downscales to 1600px max, 85%
  JPEG, EXIF metadata stripped for privacy, EXIF orientation honored
  before stripping).
- `multer` — multipart/form-data parser for upload routes.

#### New backend module — `lib/blobStorage.js`
- `uploadSignPhoto(placementId, buffer)` — resize/recompress via sharp,
  upload to `sign-photos` container, return the blob name.
- `streamSignPhotoToResponse(blobName, res)` — stream blob bytes
  directly to an Express response with `Cache-Control: private, max-age=3600`.
- `deleteSignPhoto(blobName)` — best-effort delete via `deleteIfExists`.
- `processImage(buffer)` — exposed for potential reuse; sharp pipeline
  with EXIF rotate → resize → JPEG encode.
- `checkBlobAccess()` — debugging/health helper.
- Uses `DefaultAzureCredential` (managed identity in production, Azure
  CLI credentials locally via `az login`). No connection strings stored
  anywhere; auth is entirely identity-based.

#### New backend routes (`routes/signsRoutes.js`)
- **`POST /signs/placements/:placementId/photo`** *(manageSigns)* —
  Multipart upload accepting any image type sharp handles (jpeg, png,
  webp, heic, gif, avif, tiff). 12 MB hard cap on input; processed
  output is typically 200-500 KB. Replaces any existing photo and
  best-effort deletes the old blob.
- **`GET /signs/placements/:placementId/photo`** *(viewSigns)* —
  Auth-gated proxy that streams the blob's bytes. Photo URLs are
  never exposed directly to the browser; the proxy looks up the
  blob name from the DB row at request time.
- **`DELETE /signs/placements/:placementId/photo`** *(manageSigns)* —
  Removes both the blob (best-effort) and the DB column. Returns
  success even if the DB column was already null (idempotent).

The existing `DELETE /signs/placements/:placementId` route now also
best-effort deletes the photo blob before removing the row, preventing
orphan blobs from accumulating when placements are deleted outright.

#### New DB layer functions (`lib/dbSync.js`)
- `setSignPlacementPhoto(placementId, blobName)` — updates `photo_url`
  to the new blob name and touches `updated_at`.
- `clearSignPlacementPhoto(placementId)` — sets `photo_url` back to
  NULL when a photo is removed.

The existing `photo_url` column was repurposed (no schema change): it
now stores just the blob name (e.g. `42-1748812345.jpg`), not a full
URL. The proxy route assembles the URL at request time so no blob
endpoints leak into rendered HTML.

#### UI — Photo section in offcanvas placement editor
- **No-photo state:** dashed-border drop zone with a camera icon
  ("Add photo — Drop an image or click to choose").
- **Has-photo state:** thumbnail (up to 280px tall, full width of
  panel), with **Replace** and **Remove** buttons below.
- **Uploading state:** spinner with "Uploading and processing…" label.
- **Error state:** inline red text under the section.
- **Drag-and-drop** — drop a photo file from the OS file manager onto
  the drop zone; visual feedback (blue border) while dragging.
- **Cache-busting** — a session-scoped counter is appended as a query
  string to the proxy URL so replaced photos show immediately without
  a full page reload (the proxy itself sets `Cache-Control: max-age=3600`
  so unchanged photos still cache efficiently).
- **View-only mode** (REGISTERED / KEYMAN) — thumbnail visible when
  a photo exists; no upload/replace/delete controls; a "No photo for
  this placement" message appears in lieu of the drop zone when empty.

#### `azureConfig.js`
- `SIGN_PHOTOS_STORAGE_ACCOUNT` added to `SECRET_MAP` (maps to Key
  Vault secret `SignPhotosStorageAccount`) and to the `CONFIG` object
  with `.env` fallback. Boot log now reports `signPhotosConfigured: boolean`.

#### `.env` (developer setup)
  A new variable for local development:
  env

## [2.29.1] - 2026-06-02

A polish + bugfix release on top of 2.29.0's Sign Placement System. No schema
changes, no new features — purely cleanup of the map UX and the surrounding
CSP / config plumbing surfaced once real users started clicking around.

### Added
- **Custom Google Maps Map ID** (`6261df670165b61fc3ae73a4`) wired into
  `signsMap.js`, replacing the placeholder `DEMO_MAP_ID`. Configured via
  Cloud Console with POI categories (business, restaurants, gas stations,
  banks, etc.) hidden, keeping the convention-area map clean.
- **Keyboard nudging** for selected sign placements on `/signs/map`:
  - Click a marker → it gets a yellow halo with a pulsing dashed ring,
    visible until deselected.
  - **Arrow keys** nudge ~0.5m per press (fine adjustment).
  - **Shift+Arrow** nudges ~5m per press (coarse positioning).
  - **Esc** or clicking the map background deselects.
  - Each nudge debounces a 400ms PUT save to the server; in-flight saves
    serialize so rapid keypresses can't race.
  - Editor inputs (`#editorLat` / `#editorLng`) update live when the
    nudged placement is the one being edited.
  - Selection survives the offcanvas editor open/close cycle.
  - Selection survives drag operations — the marker stays keyboard-active
    immediately after release without needing a fresh click.
  - View-only roles (REGISTERED / KEYMAN) can't nudge — `canManage`
    short-circuits the handler.

### Changed
- **`GOOGLE_MAPS_API_KEY`** plumbed through `src/config/azureConfig.js`
  (`SECRET_MAP` entry mapping the Key Vault secret `GoogleMapsApiKey`,
  plus the `CONFIG` object with `.env` fallback). Startup log now reports
  `googleMapsConfigured: boolean` so it's obvious whether the key is
  reaching the server.
- **Map defaults to roadmap** instead of hybrid/satellite — vector-map
  satellite tiles render with washed-out colors under custom Cloud Console
  styles; the Map / Satellite toggle is still available for users who want
  satellite manually.
- **Template picker dropdowns** (both the sidebar status filter and the
  offcanvas editor's "Sign template" select) now show the arrow direction
  Unicode glyph and `(#id)` suffix beside each `sign_text`. Resolves
  the "six identical PARKING entries" problem when one template name has
  multiple arrow variants. Description appears as `— text` when set.
- **`style-src` CSP**: dropped the per-request nonce from the `style-src`
  directive in `index.js`. When both `'unsafe-inline'` and a nonce are
  present, browsers ignore `'unsafe-inline'` — which broke Google Maps'
  internal inline-style writes. The nonce was redundant since
  `'unsafe-inline'` was already permitted; removed it to restore inline-
  style fallback for libraries that depend on it. Nonce stays on
  `script-src` (where it actually matters for security).
- **`script-src` CSP**: added `'wasm-unsafe-eval'` to allow the Google
  Maps vector renderer to compile WebAssembly. Required for any vector
  map with a `mapId` set. Scope is limited to WebAssembly only — does
  NOT enable general `eval()` or `new Function()`.
- **`connect-src` CSP**: added `data:` (both prod and dev) so the Maps
  worker can fetch its embedded data-URI pixel resources.

### Fixed
- **Google Maps control rendering** — global `button` styles from
  `styles.css` (padding, box-shadow, `box-sizing: border-box`) were
  leaking into Google's internal control DOM, producing pill-shaped
  zoom buttons and visually corrupted icons. Added an aggressive CSS
  reset scoped to `#googleMap` (including `all: revert`,
  `box-sizing: content-box`, and selector specificity that beats global
  `button { ... }` rules without `!important`).
- **Doubled bottom-right map controls** — vector maps enable several
  controls by default that raster maps don't, including a "Map camera
  controls" button that appears above the zoom stack. Suppressed via
  explicit per-control options: `cameraControl: false`,
  `panControl: false`, `rotateControl: false`, `scaleControl: false`,
  `fullscreenControl: false`. The result is a clean Map/Satellite toggle
  top-left and a zoom +/- stack bottom-right, nothing else.
- **Offcanvas editor z-index** — the site navbar sits at `z-index: 1050`,
  above Bootstrap's default offcanvas `z-index: 1045`, causing the navbar
  to bleed through the editor panel. Bumped `.signs-placement-offcanvas`
  to 1080 and `.offcanvas-backdrop.show` to 1075.
- **Crosshair cursor in placing mode** — Google Maps writes inline
  cursor styles to `.gm-style`, overriding the class-level
  `.signs-map-placing { cursor: crosshair }` rule. Broadened the
  selector to target `.gm-style` and its direct children, winning the
  specificity battle without `!important`.
- **Keyboard nudging after a drag** — `document.addEventListener("keydown", ...)`
  was on the bubble phase, but Google Maps' internal DOM captures
  keyboard events on its container and stops their propagation, so the
  handler never fired until the user clicked elsewhere to move focus.
  Switched to the **capture phase** (`useCapture: true`) so the handler
  runs on the way down the tree, before Maps swallows the event. Now
  arrow keys work immediately after a drag without needing a sidebar click.
- **Drag-then-deselect race** — the map background's "click → deselect"
  handler was firing on the synthetic click that some browsers emit
  immediately after `dragend`, clearing the selection that the dragend
  handler had just re-set. Added a 300ms timestamp guard on the map-click
  handler that suppresses deselection during the post-drag window.

### Notes
- The Google Cloud Console style for the new Map ID must be **published**
  (not just saved as a draft) for changes to propagate. Propagation can
  take a few minutes; incognito + DevTools "Disable cache" bypasses any
  client-side caching during testing.
- The Map ID associated style currently has Roadmap as the base. Switching
  to Satellite/Hybrid as the base later requires a re-publish of the
  associated style; the code defaults to `roadmap` mapTypeId regardless.

## [2.29.0] - 2026-06-01

A major new feature area: the **Sign Placement System** for managing the
directional placards placed around the convention area (parking, lot status,
overflow routing, etc.). This release covers both Phase 1 (templates + library)
and Phase 2 (satellite-map placement). Phase 3 will add a bearing-tracked
Street View overlay; Phase 2b will add photo upload via Azure Blob Storage.

### Added — Schema
- **`signs` table** — reusable sign templates (`sign_text`, `arrow_direction`,
  optional `description`, audit columns, `is_archived` BIT for soft delete).
- **`sign_placements` table** — geographic instances of a template with
  `latitude`/`longitude` (`DECIMAL(10,7)`, ~1cm precision), nullable `heading`
  (compass bearing the sign faces — for the Phase 3 Street View overlay),
  `location_notes`, `status` (`planned`/`installed`/`removed`),
  `mount_type` (`cone`/`a-frame`/`existing-structure`, nullable), optional
  `photo_url`, and full install/remove audit trail.
- **`arrow_direction` allowed values** — `up`, `down`, `left`, `right`,
  `up-left`, `up-right`, `down-left`, `down-right`, `up-then-left`,
  `up-then-right`, `destination`, or null. Enforced via CHECK constraint.
- **`mount_type` allowed values** — `cone`, `a-frame`, `existing-structure`,
  or null. Enforced via CHECK constraint.
- FK from `sign_placements.sign_id` to `signs.sign_id` survives template
  archival so historical placements remain valid.

### Added — RBAC
- **`viewSigns`** — REGISTERED, KEYMAN, OVERSEER, ASSISTANT_ADMIN, ADMIN.
- **`manageSigns`** — OVERSEER, ASSISTANT_ADMIN, ADMIN.
- DESK explicitly does not see signs (scoped to attendance and account creation).

### Added — Sign Library *(`/signs`, REGISTERED+)*
- Card grid showing each template's preview (text + arrow + destination pin),
  description, and placement count.
- Live search/filter across sign text and description.
- Edit and Archive buttons surface only for users with `manageSigns`.
- Archiving a template is a soft delete — existing placements survive and the
  template stops appearing in the library or the map's template picker.

### Added — Sign Builder *(`/signs/builder` and `/signs/builder/:id`, OVERSEER+)*
- Live preview that updates as the user types and clicks arrow buttons.
- 4-row arrow picker grid:
  - Row 1: ↖ ↑ ↗ (up-left, up, up-right)
  - Row 2: ← ⊘ → (left, no-arrow, right)
  - Row 3: ↙ ↓ ↘ (down-left, down, down-right)
  - Row 4: ↰ ↱ 📍 (up-then-left, up-then-right, destination pin)
- The destination pin is rendered as a FontAwesome `fa-location-dot` icon
  (not Unicode) for consistent cross-platform appearance.
- Clicking the active arrow a second time deselects it.
- AJAX save to POST `/signs` (new) or PUT `/signs/:id` (edit); redirects to
  the library on success.

### Added — Sign Map *(`/signs/map`, REGISTERED+ view, OVERSEER+ edit)*
- Google Maps satellite + hybrid view of all non-archived placements as
  `AdvancedMarkerElement` DOM markers rendering the actual sign preview block.
- Status-coded marker borders: gray (planned), green (installed), red (removed).
- **Click-to-place** workflow — OVERSEER+ clicks "Add placement", clicks the
  map to drop a pin, then picks a template in the offcanvas editor.
- **Drag-to-reposition** — dragging a marker autosaves the new coords on
  drag-end; rejected saves snap the marker back.
- **Offcanvas editor** (slides in from the right) — edit status, mount type,
  heading (0–360°, optional), location notes; or delete. Read-only audit line
  showing `created_by` / `installed_by`.
- **Filters** — status chips (All / Planned / Installed / Removed) and
  template dropdown filter the markers and the sidebar list in tandem.
- **Sidebar placement list** synced to current filters; clicking a row
  opens the editor for that placement.
- View-only mode for REGISTERED / KEYMAN — drag disabled, no edit/delete.
- Graceful fallback when `GOOGLE_MAPS_API_KEY` is not configured — page
  loads with a warning panel in place of the map.
- Bootstrap JSON loaded via `<script type="application/json">` (CSP-safe;
  no inline JS, no API key in static HTML).

### Added — Routes (`routes/signsRoutes.js`)
- GET `/signs`, GET `/signs/builder`, GET `/signs/builder/:id`,
  GET `/signs/map` — render pages.
- POST `/signs`, PUT `/signs/:id`, DELETE `/signs/:id` — template CRUD (JSON).
- GET `/signs/:id/placements`, POST `/signs/:id/placements`,
  PUT `/signs/placements/:id`, PATCH `/signs/placements/:id/status`,
  DELETE `/signs/placements/:id` — placement CRUD (JSON).
- The `signsRouter` factory accepts `googleMapsApiKey` and `defaultMapCenter`
  dependencies from `index.js`.

### Added — DB layer (`lib/dbSync.js`)
- New SIGNS section: `getSigns`, `getSignById`, `createSign`, `updateSign`,
  `archiveSign`, `getSignPlacements` (filters by signId / status; excludes
  archived templates by default), `getSignPlacementById`,
  `createSignPlacement`, `updateSignPlacement`,
  `updateSignPlacementStatus` (auto-syncs `installed_by` / `installed_at` /
  `removed_at` audit columns based on the destination status),
  `deleteSignPlacement`.

### Added — Config
- **`src/config/azureConfig.js`** — `GOOGLE_MAPS_API_KEY` added to
  `SECRET_MAP` (mapped from Key Vault secret `GoogleMapsApiKey`) and to
  the `CONFIG` object with `.env` fallback. Boot log now reports
  `googleMapsConfigured: boolean`.
- **`index.js`** — passes `config.GOOGLE_MAPS_API_KEY` and a
  `defaultMapCenter` (MVP Arena: lat 42.6485, lng -73.7490, zoom 17) to
  the `signsRouter` factory.

### Added — Navigation
- **Sitemap** (`src/config/sitemap.json`) — new "Signs" group containing
  Sign Library, Sign Builder, and Sign Map entries with appropriate
  `permission` gates.
- **Header — Resources dropdown** — Sign Library link added below Maps,
  gated by `viewSigns`.
- **Header — Oversight dropdown** — new "Signs" category between Reports
  and Scheduling with Sign Library and Sign Builder links, conditional on
  the appropriate permission.
- **Oversight Tools page** — Signs section between Reports and Scheduling
  with Sign Library and Sign Builder cards. Mobile section-jump dropdown
  and desktop sidebar both updated.

### Changed — CSP (`index.js`)
- `script-src` adds `https://maps.googleapis.com` and `https://maps.gstatic.com`.
- `img-src` adds `blob:`, `https://maps.googleapis.com`, `https://maps.gstatic.com`,
  `https://*.googleapis.com`, `https://*.gstatic.com`, and
  `https://streetviewpixels-pa.googleapis.com`.
- `connect-src` (dev) adds the same Maps origins. Prod already permits
  `https:` broadly so no production change is required.
- New `worker-src: 'self' blob:` directive — Google Maps uses blob-URL
  Web Workers internally.

### Fixed
- **`signsBuilder.ejs` content swap** — the file was initially created with
  the contents of `signsList.ejs`, which caused
  `ReferenceError: signs is not defined` on every visit to `/signs/builder`.
  Replaced with the correct sign builder markup.
- **`signsBuilder.js` IIFE typo** — final-line `};)();` was a syntax error
  that prevented the entire script from running, leaving the live preview
  and arrow picker non-functional. Fixed to `})();`.

### New files
- `routes/signsRoutes.js`
- `views/authentication_and_accounts/signsList.ejs`
- `views/authentication_and_accounts/signsBuilder.ejs`
- `views/authentication_and_accounts/signsMap.ejs`
- `public/js/signsList.js`
- `public/js/signsBuilder.js`
- `public/js/signsMap.js`
- `public/styles/signs.css`

## [2.28.0] - 2026-05-29

### Added
- **Maps page** — new authenticated page at `/maps` (REGISTERED+, `viewMaps` permission).
  - Fetches subfolder structure from OneDrive via Microsoft Graph API and renders
    each subfolder as a section heading with file tiles beneath it.
  - Each tile shows the filename, OneDrive file description, last-modified date,
    and file size. View/Download button links to the OneDrive file.
  - **ScribbleMaps integration** — each subfolder can contain a `_meta.json` sidecar
    file mapping filenames to `scribbleUrl` and `embedUrl` entries. Files with a
    `scribbleUrl` get an Interactive Map button. Files with an `embedUrl` render a
    live map preview panel on the left side of the tile (iframe scaled to 120px
    via `position: absolute` + `transform: scale(0.333)`); clicking the preview
    opens the ScribbleMaps link in a new tab.
  - `_meta.json` content fetched via Graph `/drive/items/{id}/content` endpoint
    (bearer token auth — works correctly with service principal app-only tokens).
  - Empty subfolders are silently hidden (no heading rendered).
  - Graceful error state if OneDrive is unreachable.
- **`listOneDriveFolder()`** added to `lib/graphClient.js` — lists immediate
  subfolders of a given drive path and returns them as `DriveFolderSection[]`,
  each containing `DriveFileItem[]` with `scribbleUrl` and `embedUrl` merged
  from `_meta.json`.
- **`routes/mapsRoutes.js`** — new router factory wired into `index.js`.
- **`views/maps.ejs`**, **`public/styles/maps.css`**, **`public/js/maps.js`** — new files.
- **Maps entry in `sitemap.json`** — Resources group, `minRole: REGISTERED`,
  `permission: viewMaps`.
- **CSP `frame-src`** updated to allow `https://www.scribblemaps.com` and
  `https://widgets.scribblemaps.com`.

### Changed
- Tile grid column breakpoints changed from `col-sm-6` to `col-lg-6` so tiles
  with embed previews stay full-width on narrow viewports.

## [2.27.1] - 2026-05-29

### Fixed
- **Oversight structure rename refactor — completed.** Cleans up the
  collateral damage from the prior global find/replace of "hierarchy" /
  "command hierarchy" / "chain of command" → "oversight structure".
  - **SQL table name** in every oversight structure query was mangled as
    `dbo.oversight structure` (literal space, broken syntax). Every CRUD
    operation against the oversight structure tree was failing at the DB
    layer. Fixed 5 query call sites in `dbSync.js` to use the new
    snake_case `dbo.oversight_structure` (also covered for the `demo.`
    schema via the automatic `dbo.` → `demo.` rewrite in `lib/sql.js`).
  - **Broken CSS rule** `.db-oversight structure {` (literal space in the
    selector — invalid CSS) silently never applied. The dashboard oversight
    tree was missing its parent container styles entirely. Fixed to
    `.db-oversightstructure {` in `index.css`.
  - **Two runtime bugs in `views/index.ejs`** in the dashboard oversight
    card: `typeof oversight_structure` checked a variable that doesn't exist
    (the actual variable was `oversightstructure`, so the empty-state check
    always evaluated as defined and fell through), and `oversightructure.forEach`
    was a typo (missing `s`) that threw `ReferenceError` for every logged-in
    user viewing the dashboard. Both fixed.
  - **Numerous missing spaces** from the original find/replace concatenating
    "oversight structure" against the next word (`oversight structurenode`,
    `oversight structureAPI`, `oversight structureGET error:`,
    `oversight structuredelete error:`, `No oversight structureconfigured yet.`,
    etc.). Fixed across `oversightRoutes.js`, `oversightStructure.js`,
    `oversightStructure.ejs`, `oversightTools.ejs`, `index.ejs`,
    `sitemap.json`, `README.md`, `OVERSIGHT_GUIDE.md`.
  - **Stale "chain of command" comments** in `oversightStructure.css`,
    `index.css`, `oversightStructure.js`, `views/index.ejs`, and `README.md`
    (3 places in the project-structure tree) all updated to refer to oversight
    structure.
  - **RBAC concept un-polluted.** The original global rename wrongly caught
    `RBAC role hierarchy` (a separate concept from the parking-team org
    structure) in six places. Reverted in `roles.js` (file-header JSDoc +
    `ROLE_HIERARCHY` JSDoc), `oversightRoutes.js` (one comment in the
    role-assignment handler), `README.md` (database section: scheduling
    hierarchy), `OVERSIGHT_GUIDE.md` (Timelines section: schedule hierarchy,
    plus two missing-space lines under the Oversight Structure section), and
    `CHANGELOG.md` (the Pre-2.1.0 RBAC entry). The `ROLE_HIERARCHY` constant
    itself and the `roleHierarchy` template variable in `adminRoles.ejs` were
    already correctly preserved.

### Changed
- **Renamed three `dbSync.js` functions** to drop the legacy "Hierarchy" naming:
  - `addHierarchyNode` → `addOversightStructureNode`
  - `saveHierarchyOrder` → `saveOversightStructureOrder`
  - `deleteHierarchyNode` → `deleteOversightStructureNode`
  - All import and call sites in `oversightRoutes.js` updated accordingly.
- **Renamed variable `rawHierarchy`** → `rawOversightStructure` in
  `index.js`, `oversightRoutes.js`, and
  `views/authentication_and_accounts/oversightStructure.ejs`.
- **Renamed template variable `oversightstructure`** → `oversightStructure`
  (proper camelCase) in `index.js` and `views/index.ejs` (3 use sites).
- Added missing JSDoc to `deleteOversightStructureNode` per project convention.

### Removed
- **Duplicate oversight structure route block** in `oversightRoutes.js`.
  The file contained two complete sets of identical routes
  (`GET /oversight/tools/oversightstructure`, `POST /add`, `POST /save`,
  `DELETE /:id`) around line 4329 and again around line 5530. Express matches
  in registration order, so the first set was active and the second was dead
  code. The first set had materially worse code: no temp-id filtering in `/save`,
  no type coercion, mangled error labels, and was additionally broken by the
  rename (still called the removed `saveHierarchyOrder`). The second block was
  kept — it has proper `Array.isArray` validation, filters to positive IDs
  before saving (so unsaved temp nodes are correctly skipped), coerces all
  values via `Number()`, and ships full `@requires` JSDoc tags.

## [2.27.0] - 2026-05-28

### Added
- **Guided tour system** — Shepherd.js v15.2.2 mini-tours added to all 13
  oversight tool pages. Each page has a **Take a tour** button (top-right
  of the page header) that launches a step-by-step walkthrough tailored to
  that page's content and state.
  - Tours are context-aware: steps are conditionally included based on
    what is present on the page (e.g. the Timelines sessions tour skips
    shift and assignment steps when no shifts exist yet).
  - **Modal-integrated tour steps** — form modals on the Timelines page
    open programmatically during the tour so overseers can see every field.
    Modal save/delete buttons are neutralized during tour preview via the
    `.tour-preview` class (Cancel remains active).
  - **Three-tier z-index stack** ensures tours work correctly alongside
    Bootstrap modals: Shepherd overlay (9999), tour-preview modal (10000),
    Shepherd tooltip (10001).
  - `tourBase.js` — shared factory for `createTour()` and standard button
    sets (`startButtons`, `navButtons`, `finishButtons`).
  - Tour files: `volunteersTour.js`, `rolesTour.js`, `timelinesTour.js`
    (three sub-paths: event types, days, sessions+shifts), `schedulerTour.js`,
    `schedulerReportTour.js`, `oversightToolsTour.js`, `campaignTour.js`,
    `invitationTrackerTour.js`, `attendanceCheckinTour.js`,
    `attendanceReportTour.js`, `locationsTour.js`, `crewMatrixTour.js`,
    `reportsTour.js`.
- **Timelines — modal forms** — all six inline card panels on the Timelines
  page converted to Bootstrap modals:
  - Event Type (`#etFormPanel`) — `modal-lg`, secondary header
  - Convention Day (`#dayFormPanel`) — `modal-xl`, warning header
  - Copy Day (`#copyDayFormPanel`) — `modal-xl`, info header
  - Session (`#sessionFormPanel`) — `modal-lg`, secondary header
  - Shift (`#shiftFormPanel`) — `modal-xl`, primary header
  - Assign Location (`#assignFormPanel`) — `modal-lg`, success header
  - All modals position Delete on the far left of the footer (`me-auto`),
    separated from Save/Cancel. Cancel closes via `data-bs-dismiss`.
- **`public/css/tours.css`** — all tour and modal z-index rules:
  - `.shepherd-element.ajwp-tour-step` — step container at z-index 10001
  - `body.shepherd-has-active-tour .modal` — tour-active modals at 10000
  - `body.shepherd-has-active-tour .modal-backdrop` — suppressed during tours
  - `.modal.tour-preview .modal-footer .btn:not([data-bs-dismiss])` —
    disables Save/Delete buttons in tour-preview modals

### Changed
- `timelines.js` — all eight `openPanel()` callers updated to pass a focus
  element as the second argument; focus fires via `shown.bs.modal` event
  instead of immediately after the call.
- Shepherd CSS and `tours.css` added to all 13 tour-enabled pages.

## [2.26.0] - 2026-05-27

### Added
- **SMS opt-in/out management** — new SMS Management tab on the Volunteer
  Account Oversight page (`/editVolunteer?tab=sms`), visible to ASSISTANT_ADMIN+.
  - Filterable table of all volunteers with SMS status (Opted In / Opted Out / Never),
    opt-in timestamp and source, opt-out timestamp.
  - Manual toggle buttons — opt a volunteer out or re-opt them in without going
    through the Twilio STOP/UNSTOP flow. Mirrors the Twilio webhook behavior:
    opt-out sets `sms_opted_in = 0`, re-opt-in sets `sms_opted_in = 1` with
    `source = 'admin'`.
  - Search by name + filter by status. Tab loads data lazily on first activation.
  - Auto-activates when navigated to via `?tab=sms` query param.
- **SMS Management card** on Oversight Tools hub (Volunteer Management section,
  ASSISTANT_ADMIN+) linking directly to `/editVolunteer?tab=sms`.
- **Campaign Center soft warning** — when SMS channel is selected and one or
  more recipients have opted out, a confirmation dialog shows the count before
  sending. Does not block the send — just informs.
- **`getVolunteersForSmsManagement()`** — new `dbSync.js` function returning
  all active volunteers with full SMS status columns.
- **`setVolunteerSmsOptOutManual()`** — new `dbSync.js` function for oversight
  manual opt-in/out toggle.
- **`sms_opted_out`** added to `getVolunteersForMessaging()` return and
  `data-sms-opted-out` attribute on Campaign Center volunteer list items.
- New routes: `GET /oversight/tools/sms-management`,
  `POST /oversight/tools/sms-management/toggle`.
  
## [2.25.0] - 2026-05-27

### Added
- **Dynamic RSVP configuration** — campaign batches now support configurable
  response options instead of the hardcoded yes/no/maybe set.
  - **Response types:** Standard (yes/no/maybe, any subset), Custom (admin-defined
    labels), Poll (question + options).
  - **Free-text "Other"** — any response type can enable an "Other" button that
    reveals a text input; the volunteer's typed answer is stored in
    `invitations.response_other`.
  - **Campaign Center UI** — new response config builder appears below the
    "Response needed" checkbox when creating a campaign. Standard mode shows
    checkboxes to include/exclude yes/no/maybe; Custom and Poll show a textarea
    for options (one per line); Poll adds a question field.
  - **RSVP page** (`/invite/respond/:token`) — buttons rendered dynamically from
    `response_config`. Standard options get their existing icon+color treatment;
    custom/poll options use a generic outlined style. Poll prompt replaces the
    default "Will you be volunteering..." question.
  - **Invitation Tracker** — response column handles custom/poll/other responses.
    "Other" shows a truncated badge with the full text on hover.
  - **`invitation_batches.response_config`** `NVARCHAR(MAX)` — stores JSON config.
    `NULL` = default standard, fully backward-compatible.
  - **`invitations.response_other`** `NVARCHAR(500)` — stores free-text "Other"
    input. `NULL` when not applicable.
- **DB migrations** — `scripts/migrations/` folder established as the canonical
  home for all schema migration scripts. Every migration ships as two paired
  files: `migration_name.sql` (dbo) + `migration_name_demo.sql` (demo).
  `scripts/migrations/README.md` documents the convention and logs all migrations.
  - `addDepartmentId` — adds `department_id INT NULL DEFAULT(1)` to 9 core tables
    and creates a `departments` lookup table. Placeholder for future
    multi-department support. All existing rows and INSERTs unaffected.
  - `addResponseConfig` — adds `response_config` to `invitation_batches` and
    `response_other` to `invitations`.
- **CSP fix** — `db-oversightstructure-node` `--depth` CSS custom property moved from
  inline `style=` attribute in `index.ejs` to `data-depth` attribute applied
  via `el.style.setProperty()` in `dashboardShifts.js`.

### Fixed
- `alertScheduler` hoisted to module scope (`let alertScheduler = null`) so
  SIGINT/SIGTERM handlers don't throw `ReferenceError` during rolling App Service
  restarts when the old container receives SIGTERM before `startAlertScheduler()`
  was called. Null guard added to both shutdown handlers.
- `GraphTenantId`, `GraphClientId`, `GraphClientSecret` added to Azure Key Vault
  — eliminates missing-secret startup errors on every container boot.

## [2.24.1] - 2026-05-27

### Fixed
- `alertScheduler` hoisted to module scope with `let alertScheduler = null`
  so SIGINT/SIGTERM handlers no longer throw `ReferenceError` if startup
  fails before `startAlertScheduler()` is called (e.g. during rolling
  App Service restarts triggered by config changes).
- Added null guard (`if (alertScheduler)`) in both shutdown handlers.
- Added `GraphTenantId`, `GraphClientId`, `GraphClientSecret` to Azure
  Key Vault — eliminates missing-secret errors on every startup.

## [2.24.0] - 2026-05-27

### Added
- **Demo environment** — full parallel instance of the app at
  `demo.albanyjwparking.org` sharing the same Azure App Service, codebase,
  and database server, with complete data isolation via a separate SQL schema.
- **`demo` SQL schema** — all 23 production tables mirrored into `demo.*`
  using a dynamic T-SQL script that reads `sys.columns`, `sys.identity_columns`,
  `sys.default_constraints`, and `sys.indexes` to reproduce column types,
  IDENTITY, NOT NULL, DEFAULT constraints, and primary keys exactly.
- **`parking_demo` contained database user** — SQL auth user with
  `DEFAULT_SCHEMA = demo` and `SELECT/INSERT/UPDATE/DELETE` on `schema::demo`.
  No server-level login required (Azure SQL contained user pattern).
- **`AsyncLocalStorage`-based pool routing** (`lib/sql.js`) — `demoStorage`
  ALS instance propagates `{ isDemo: boolean }` through the entire async
  request chain. `getSqlPool()` and `query()` read the store automatically,
  routing all DB calls to the demo pool with zero changes to `dbSync.js` or
  any route handler.
- **`dbo.` → `demo.` SQL rewrite** in `query()` — all explicit `dbo.*`
  references in query strings are rewritten to `demo.*` at runtime when
  `isDemo` is true, handling every `FROM`, `JOIN`, `UPDATE`, `INSERT INTO`,
  and `DELETE` pattern in `dbSync.js` without modifying those queries.
- **`middleware/demoContext.js`** — detects `demo.albanyjwparking.org`
  hostname (configurable via `DEMO_HOSTNAME` env var), stamps `req.isDemo`,
  and wraps the request pipeline in the ALS context. Placed before session
  middleware and all routes so every downstream operation inherits the context.
- **Demo messaging suppression** — `demoStorage` guard added to
  `lib/messaging.js` `sendResetSms()` and `sendResetEmail()`. All Twilio
  and SMTP sends are silently suppressed (logged only) in demo context.
- **`scripts/seedDemo.js`** — full demo data seed script. Connects as
  `parking_demo` and populates all 23 demo tables with:
  - 70 volunteers (real roster structure, anonymized emails, 6 named login
    accounts with working PBKDF2 password hashes)
  - 7 event types, 8 locations/tasks (real MVP Arena / OGS Garage structure
    with addresses and coordinates)
  - 5 convention days, 28 sessions, 51 shifts, 82 schedule assignments
    matching the real scheduling architecture
  - Oversight structure (5-node tree)
  - 7 congregations, 7 roles, 3 message templates, 1 invitation batch with
    8 invitations
  - Safe to re-run — clears all tables in FK-safe order before inserting
- **`scripts/anonymizeDemo.sql`** — direct SQL `UPDATE` statements replacing
  real volunteer first names, last names, congregation city names, location
  names, addresses, and oversight structure titles with fictional alternatives
  in the `demo` schema. Safe to re-run.
- **`upgradeInsecureRequests: null`** in Helmet CSP — disables the
  `upgrade-insecure-requests` directive that was forcing HTTPS on all asset
  requests in local HTTP development. No effect in production (Azure terminates
  TLS before Express).
- **New env vars:** `DEMO_DB_USER`, `DEMO_DB_PASSWORD`, `DEMO_HOSTNAME`

### Demo login credentials
| Email | Role | Password |
|---|---|---|
| `admin@demo.com` | ADMIN | `Demo@2026!` |
| `asstadmin@demo.com` | ASSISTANT_ADMIN | `Demo@2026!` |
| `overseer@demo.com` | OVERSEER | `Demo@2026!` |
| `keyman@demo.com` | KEYMAN | `Demo@2026!` |
| `desk@demo.com` | DESK | `Demo@2026!` |
| `volunteer@demo.com` | REGISTERED | `Demo@2026!` |

## [2.23.2] - 2026-05-24

### Changed
- Eliminated all CSP `unsafe-inline` violations across 9 EJS templates
  - Moved 2 inline `<script nonce>` blocks to external JS files:
    `adminCreateVolunteer.js` (new), `adminSendReset.js` (new)
  - Replaced 2 inline `onchange` event handlers with `addEventListener`
    calls in `timelines.js` and `locationsAndTasks.js`
  - Replaced 24 inline `style=` attributes across 7 templates with
    named CSS utility classes in `styles.css`, `attendance.css`,
    and `shiftAlerts.css`
  - Replaced unrenderable `style=` on `<option>` in `oversightTools.ejs`
    with a text-based indent (`&nbsp;&nbsp;↳`)
- Removed phantom direct dependencies `@azure/msal-common` and
  `@azure/msal-node` from `package.json` (neither is imported directly)
- Added `overrides: { "@azure/msal-common": "15.13.3" }` to pin away from
  the broken v15.15.0 npm publish (missing dist `.mjs` files) that caused
  `ERR_MODULE_NOT_FOUND` on startup

  
## [2.23.0] - 2026-05-22

### Fixed
- Added 'DESK' _navRole to oversight dropdown in header to gain access
  to Create Volunteer, Checkin, and Attendance Report

## [2.23.0] - 2026-05-22

### Changed
- Invitation Tracker now collapses to one row per volunteer per campaign
  family. A "family" is a parent batch plus all direct follow-up children.
  The winning row per volunteer is resolved by: responded (non-revoked) first,
  then pending, then revoked, tiebroken by most-recent invitation id. This
  means a follow-up RSVP surfaces correctly when viewing the parent campaign.
- `getInvitationsForTracker` unified into a single family-aware CTE path.
  `family_root_id` (COALESCE(parent_batch_id, batch_id)) is computed and
  returned on every row. Server-side batch/day/response filters removed from
  the tracker page load — all filtering is now client-side so switching
  campaigns requires no page reload.
- Tracker campaign filter resolves child batch selection to the parent family
  root automatically — selecting a follow-up batch shows the merged parent view.
- Campaign center invite-status badges now reflect family-wide RSVP status.
  The `batches/:id/invited` endpoint resolves to the family root before
  querying so a follow-up RSVP correctly badges the volunteer as responded.

### Fixed
- Undeclared `modeFollowupBtn` variable in `campaignCenter.js` caused a
  ReferenceError that crashed the entire DOMContentLoaded handler, silently
  preventing invite-status badges and batch preview from loading when a
  campaign was selected. Fixed by adding the missing `getElementById` declaration.
- Split email/SMS sends that were created as two independent top-level batches
  (Scam Warning batches 7 and 8) caused every volunteer to appear twice in the
  tracker pending count. Fixed in data by setting batch 8 `parent_batch_id = 7`.

## [2.22.0] - 2026-05-22

### Added
- Campaign message types (Invitation, Alert, Follow-up) with logical defaults,
  auto-mode switching, and confirmation modal when defaults are overridden
- {link} merge chip hidden for Alert type
- Message type badge on Invitation Tracker campaign column
- Response required only filter on Invitation Tracker
- Schedulable flag on convention days — unschedulable days hidden from
  Scheduler while remaining available for invitations and timelines
- Report a Bug modal (footer, all authenticated pages, Ctrl+Shift+B)
- Bug Reports admin page (/oversight/tools/bug-reports, ASSISTANT_ADMIN+)
  with inline resolution editing and manual log panel
- bug_reports DB table with full lifecycle tracking

### Fixed
- Reminder send no longer falls through to createInvitation when no
  existing invitation row is found
- Campaign center name filter no longer clears already-selected recipients
- Invitation Tracker pending badge hidden for campaigns with response
  not required
- CSP violations from inline styles on tracker and bug report modal

## [2.21.0] - 2026-05-22

### Added
- Schedulable flag on convention days — unschedulable days (e.g. meeting-only
  days) are hidden from the Scheduler and Scheduler Report day pickers while
  remaining fully available for invitations, timelines, and attendance
- "Meeting only" badge on day cards in Timelines when schedulable is off
- schedulable column added to dbo.convention_days (DEFAULT 1, non-breaking)

## [2.20.0] - 2026-05-22

### Added
- Report a Bug modal available on every authenticated page via footer link (Ctrl+Shift+B shortcut)
- Bug Reports admin page (/oversight/tools/bug-reports, ASSISTANT_ADMIN+) with status filtering and inline resolution editing
- Manual bug log panel on admin page for logging bugs that were caught and fixed without a user submission
- bug_reports DB table tracking full lifecycle: description, steps, page URL, status, solution, files touched, fixed date, resolved by

### Fixed
- Reminder flow: isReminder=true no longer falls through to createInvitation when no existing invitation row is found for a volunteer — skips with a reason instead
- Campaign center: name/search filter no longer clears already-selected recipients from the send list
---
## [2.19.0] — 2026-05-22
### Added
- **JSON-driven sitemap** — new public page at `/sitemap` listing all app pages, filtered server-side to the visitor's current role and permissions. Guests see only public pages; logged-in users see every page their role can reach. No unaccessible paths are sent to the client.
- **`src/config/sitemap.json`** — single source of truth for all page metadata (title, path, description, icon, `minRole`, `permission`). Adding a new page requires only a new JSON entry — no HTML, no route changes.
- **Live search** (`public/js/sitemapSearch.js`) — filters cards and hides empty group sections in real time as you type. Shows a "no results" message when nothing matches.
- **Footer link** — Sitemap added to the footer link row alongside Privacy Policy and Terms of Service.
- **Oversight Tools card** — Sitemap card added at the bottom of the Oversight Tools hub, visible to all KEYMAN+ users.
- **New files:** `src/config/sitemap.json`, `routes/sitemapRoutes.js`, `views/sitemap.ejs`, `public/js/sitemapSearch.js`, `public/styles/sitemap.css`.

---

## [2.18.1] — 2026-05-21
### Fixed
- **SMS check-in: wrong `convention_day_id` written to attendance** — `getVolunteerShiftByCode`
  and `getVolunteerActiveShiftToday` return `convention_day_id` via the sessions chain, which
  can differ from the scheduler assignment day when old test days exist in the DB. Added
  `getSchedulerDayForVolunteerShift()` to `dbSync.js` (queries `shift_slot_assignments`) and
  used it in both SMS handler paths in `index.js` so attendance rows are always written with
  the day the scheduler actually placed the volunteer on.
- **SMS check-in: Twilio inbound webhook never reached server** — the Albany Parking
  Messaging Service in Twilio had its inbound Request URL set to the placeholder
  `https://yourdomain.com/api/sms/webhook`. Number-level webhook settings are overridden
  by the Messaging Service, so all volunteer replies were silently dropped. Updated to the
  correct application URL.
- **SMS check-in: T-15 guard missing from both inbound paths** — `CHECK` and shift-code
  reply handlers in `index.js` now call `hasT15AlertBeenSent()` before writing attendance.
  If no T-15 has been sent for the shift, the volunteer receives a message explaining they
  will be checked in automatically when the T-15 goes out.
- **Scheduler KM/KA pill check-in badge overlapping name** — the `.pill-badge-row` is now
  `position: absolute` inside KM and KA dropzones, floating as a small corner overlay
  instead of pushing the volunteer name out of view in the compact 44×34px slot.
  (`scheduler.css`)

---
## [2.18.0]
### Added
- **`public/js/timeUtils.js`** — new shared ES module centralising all time
  parse/format/input utilities. Exports: `EDT_OFFSET_HOURS` (single tz knob),
  `parseLocalTime`, `formatTimeDisplay`, `fmtTimeInput`, `localToUtc`,
  `utcToLocal`, `utcToEdtCard`, `utcToEdtDisplay`, `bindTimeInput`,
  `validateTimeInput`. Both `timelines.js` and `shiftAlerts.js` now import
  from this module; duplicate implementations removed from both files.
- **Department field on shift form** (`timelines.ejs`, `timelines.js`) — new
  required Department select (Lots & Garages / Signs / Security / Drop-off &
  Pickup / Mobile Support) in the Add/Edit Shift form. `department` is now
  included in the shift create/update payload. This fixes the scheduler
  "no scheduler data for this day" error caused by `getSchedulerData()`
  filtering `WHERE sh.department IS NOT NULL` — all UI-created shifts had
  `NULL` because the form never provided a value.
- **Inline time-input validation** — invalid time fields now highlight red
  (`is-invalid`) with a Bootstrap `invalid-feedback` message on blur, and
  submission is blocked until corrected. `invalid-feedback` divs added to
  all 9 time inputs across `timelines.ejs` and `shiftAlerts.ejs`.

### Changed
- `timelines.js`, `shiftAlerts.js` script tags changed to `type="module"`
  to support ES module imports from `timeUtils.js`.
- `shiftAlerts.js`: `lots_garages` department key corrected to
  `lots_and_garages` to match the scheduler and crew matrix.
- Save handlers across all four Timelines forms (day, copy-day, session,
  shift) now call `validateTimeInput()` instead of `parseTimeInput()`;
  error message updated to "Please correct the highlighted time fields."

---
## [2.17.0] = 2026-05-21
### Added
- Cookie consent banner (viewport-fixed, slide-up/down transition) with
  Accept All, Essential Only, and Manage Preferences options; choice
  persisted in localStorage
- `/privacy` — Privacy Policy page
- `/terms` — Terms of Service page (friendly, volunteer tone)
- Footer links to Privacy Policy and Terms of Service
- Cookie consent styles added to styles.css for global coverage

---

## [2.16.0] — 2026-05-19
### Added
- **Volunteer home page dashboard** — authenticated users now see a personalized
  dashboard instead of the generic landing page.
  - Full-page fixed parking background image with frosted-glass cards.
  - **Greeting pill** — frosted glass card showing a time-aware greeting
    (Good morning / afternoon / evening) and the next upcoming convention day
    in amber text.
  - **Live weather widget** (`public/js/dashboardWeather.js`) — fetches current
    conditions and a 3-day hi/lo forecast for Albany, NY from the Open-Meteo
    API (free, no API key, CORS-enabled). Displays current temp, feels-like,
    wind, and a compact 3-day forecast row with WMO weather-code icons. Sits
    inline with the greeting on desktop, stacks below on mobile.
  - **Your Shifts card** — shows the volunteer's slot assignments for the
    current (or next upcoming) convention day. Each shift shows the shift name,
    time range, location, department pill, and role badge (KM/KA). KM and KA
    contact rows appear below each shift with tap-to-call phone links.
  - **Day navigator** (`public/js/dashboardShifts.js`) — prev/next buttons in
    the Shifts card header let volunteers browse all convention days. Fetches
    via `GET /api/dashboard/shifts?dayId=N` without a page reload. Day label
    updates inline; buttons disable at the first/last day boundary.
  - **Oversight Structure card** — read-only indented tree showing the reporting
    oversight structureconfigured by admins. Phone numbers are tap-to-call links.
- **Oversight Structure admin page** — new page at `/oversight/tools/oversightstructure`
  (ADMIN only, `manageCampaigns` permission).
  - Visual tree editor: add root nodes, add children, edit role title and
    assigned volunteer inline, delete nodes (children promoted to parent level).
  - Up / Down buttons reorder within siblings; Indent (→) / Outdent (←)
    buttons change the parent relationship.
  - **Save order** bulk-saves all changes via `POST /oversight/tools/oversightstructure/save`.
  - New nodes get temporary negative IDs; a sequential add-then-save flow
    resolves real IDs before the bulk update.
  - New files: `views/authentication_and_accounts/oversightStructure.ejs`,
    `public/js/oversightStructure.js`, `public/styles/oversightStructure.css`.
- **New DB table:** `dbo.oversightstructure` (`id`, `volunteer_id`, `parent_id`,
  `role_title`, `sort_order`) — stores the oversight structure tree.
- **New `dbSync.js` functions:** `getVolunteerDashboardDay`, `getVolunteerShiftsForDay`,
  `getOversightStructure`, `addHierarchyNode`, `saveHierarchyOrder`, `deleteHierarchyNode`.
- **New API endpoints:**
  - `GET /api/dashboard/shifts?dayId=N` — volunteer's slot assignments for one day
  - `POST /oversight/tools/oversightstructure/save` — bulk save oversight structureorder
  - `POST /oversight/tools/oversightstructure/add` — add a single oversight structurenode
  - `DELETE /oversight/tools/oversightstructure/:id` — delete a node
- **Oversight Structure** added to Oversight Tools hub (Administration section)
  and the Oversight nav dropdown Administration collapse.
- **CSP** updated to allow `https://api.open-meteo.com` in `connect-src`.

### Changed
- **Landing page (logged-out):** Feature tiles are now clickable links.
  Logged-in users redirected to `/my-account`; logged-out users to `/login`.
  Lock badges hidden for logged-in users. Create Profile button hidden when
  already authenticated.
- **Home page route** moved to `index.js` (before the registration router)
  so it can inject dashboard data for authenticated users without touching
  `registrationRoutes.js`.
- **`getVolunteerShiftsForDay`** return now includes `dept_key` alongside
  `dept_name` so the client-side JS can apply department color pills.

---

## [2.15.0] — 2026-05-19
### Added
- **Volunteer blackout windows** — oversight staff can now define unavailable
  time windows for individual volunteers on a convention day. Blackouts are
  managed via the **Manage Blackouts** option in the scheduler right-click
  context menu on any volunteer pill.
  - New DB table `dbo.volunteer_blackouts` (`volunteer_id`, `convention_day_id`,
    `start_mins`, `end_mins`, `reason`, `created_by`, `created_at`).
  - New `dbSync.js` functions: `getBlackoutsForDay`, `getBlackoutsForVolunteer`,
    `createBlackout`, `deleteBlackout`.
  - New API routes: `GET /api/scheduler/blackouts/:dayId`,
    `POST /api/scheduler/blackouts`, `DELETE /api/scheduler/blackouts/:id`.
  - Blackouts load into the conflict tracker on day change, blocking drops
    into overlapping shift slots.
- **Scheduling conflict modal** — dropping a volunteer into an overlapping
  shift now shows a Bootstrap modal describing the conflict (existing
  assignment or blackout window) with **Place Anyway** / **Return to Pool**
  options. Security department bypasses the modal but still badges silently.
- **Conflict badges on DZ pills** — pills placed with a known conflict display
  a `⚠` warning badge. Conflicts are also listed in the right-click context
  menu under the Remove from Slot action.
- **`getConflicts` + `untrackBlackout` + `getBlackouts`** added to
  `schedulerConflicts.js` to support the above.

### Changed
- **Scheduler name pills** — first names are now abbreviated to an initial on
  DZ slot pills (e.g. `J. Smith`). Volunteers with a suffix always show the
  suffix for disambiguation (`J. Smith Jr.`). Pool pills retain the full name.
- **Oversight nav dropdown** — categories are now collapsible with animated
  chevrons. Dark background styling improved with better contrast on item text
  and icons. Uses `data-bs-auto-close="outside"` so clicking a category
  toggle does not close the dropdown.
- **Oversight Tools page sidebar** — frosted-glass background, branded active
  state, and improved readability against the hero image.

### Fixed
- **Full UI consistency pass** across all oversight tool pages:
  - All pages now share a consistent card-on-image layout.
  - Back button standardised to `← Oversight Tools` with `fa-arrow-left`
    icon, placed in the card header top-right on every tool page.
  - Attendance Check-In and Attendance Report wrapped in outer card.
  - Invitation Tracker wrapped in outer card; stats calculation correctly
    ordered before header render.
  - Campaign Center `mc-main` given explicit `background: var(--bs-body-bg)`
    so the hero image no longer bleeds through between cards.
  - Timelines and Event Types card header converted to flex layout; bottom
    back button removed; `data-authed="true"` added to body tag.
  - Decently Export card header converted to flex layout; bottom back button
    removed.
  - Permission Matrix: `styles.css` added (was missing), duplicate
    `permissionMatrix.css` link removed, back button moved to card header,
    EJS syntax error (`deleteVolunteer` missing trailing comma) fixed.
  - Reports page back button label updated to `← Oversight Tools`.

---

## [2.14.0] — 2026-05-19
### Added
- **Edit Volunteer — RSVP override panel**: A new "Convention Invitations"
  accordion section on the Edit Volunteer page shows all current-year
  invitations for the selected volunteer. Each row has a four-button toggle
  (Yes / No / Maybe / Pending) that saves immediately via AJAX — does not
  go through the Finalize flow. Clicking the active button a second time
  clears the response back to Pending. Revoked invitations are shown
  read-only. Intended for recording verbal RSVPs given directly to oversight
  staff on convention day.
- **New DB function** `setInvitationResponseById(invitationId, response)` —
  updates `response`, `responded_at`, and `last_updated` directly by
  invitation ID. Passing `null` clears the response back to pending.
- **New route** `POST /edit-volunteer/set-rsvp` — requires `editVolunteerInfo`
  permission (OVERSEER+).

---
## [2.13.0] — 2026-05-15
### Added
- **Shift alert scheduler** — `lib/alertScheduler.js` fully wired into `index.js`.
  `startAlertScheduler` called on startup with Twilio credentials and year; `alertScheduler.stop()`
  hooked into `SIGINT`/`SIGTERM` shutdown handlers. Fixed `initTwilio` missing `()` call
  that was preventing Twilio from initializing.
- **Inbound SMS webhook** — extended `/api/sms/webhook` to handle volunteer replies beyond
  STOP/UNSTOP/HELP. Shift code replies (e.g. `FRIN`) confirm the volunteer's RSVP and,
  if the shift is today, mark them as attended. `CHECK` replies mark the volunteer attended
  on their nearest shift today without requiring a code.
- **New `dbSync.js` functions** for inbound SMS handling: `findVolunteerIdByPhone`,
  `getVolunteerShiftByCode`, `getVolunteerActiveShiftToday`, `confirmShiftRsvpBySms`.
- **Timelines — SMS code field** — `sms_code` is now visible and editable in the shift
  edit form. Displayed as a dark monospace badge on the shift card when set.
- **Timelines — Invitable checkbox in shift form** — the Invitable toggle is now a labeled
  checkbox inside the shift edit form, making it discoverable without relying on the
  icon-only card button. `invitable` added to `updateShift` in `dbSync.js` and the
  `PUT /oversight/tools/timelines/shifts/:id` route.

---

## [2.12.0] — 2026-05-15
### Changed
- **Renamed: Messaging Center → Campaign Center**: The tool formerly known as
  Messaging Center is now Campaign Center. Route prefix changed from
  `/oversight/tools/messaging` to `/oversight/tools/campaigns`. Files renamed:
  `campaignCenter.ejs`, `campaignCenter.js`, `campaignCenter.css`.
  Rationale: preserves the "Messaging" namespace for a planned future
  live two-way SMS tool.
- **Campaign Center — send flow**: Removed the initial "Send to N recipients?"
  `confirm()` dialog. The send button already displays the recipient count, making
  the extra prompt redundant. The double-send warning (for volunteers with an
  existing unanswered invite for the same event) is retained.
- **Campaign Center — reminder update prompt**: Replaced the post-send
  "Update campaign message?" `confirm()` dialog with an inline button rendered
  inside the results card. The send flow no longer blocks on a third sequential
  modal dialog after a successful reminder.
- **Campaign Center — original message preview**: Added a "View original message"
  toggle link to the batch preview line in Add to Existing mode. Expands inline
  to show the saved subject and body for the selected campaign without leaving
  the page. Collapses and resets automatically when a different campaign is selected.
- **Campaign Center — Add to Existing auto-select**: Pending volunteers are now
  only auto-selected when the page is opened from the Invitation Tracker reminder
  flow (`?batchId=`). Manually selecting a campaign in Add to Existing mode shows
  invitation-status badges on the volunteer list without auto-selecting anyone.
- **Campaign Center — campaign dropdown oversightstructure**: Both the "Add to Existing"
  and "Follow-up to" `<select>` elements now prefix child/follow-up campaigns
  with `↳`, matching the formatting already used in the Invitation Tracker
  campaign filter.
- **Invitation Tracker — pending stat card**: Added `cursor: default` to clarify
  the card is not clickable. Filtering to "pending" is intentionally disabled
  because it breaks the volunteer-deduplication logic that keeps stat card counts
  accurate when a volunteer appears in both a parent and a follow-up campaign row.

---

## [2.11.1] — 2026-05-15
### Fixed
- **Campaign Center — "Response needed" hidden on load**: `mcResponseNeededWrap`
  carried `d-none` in its initial class but `setCampaignMode("new")` was never
  called during init, so the checkbox never appeared in New Campaign mode unless
  the user clicked away to another mode and back.
- **Invitation Tracker — Edit Campaign button broken**: The button was rendered
  with `id="iteditcampaignbtn"` (all lowercase) in the EJS but the JS referenced
  `getElementById("itEditCampaignBtn")` (camelCase), making the entire
  edit-campaign flow silently non-functional.
- **Campaign Center — wrong send hint in Follow-up mode**: The `!hasName` branch
  in `updateSendButton()` fell through to the Add to Existing hint text
  ("Select an existing campaign") when in Follow-up mode. Now shows
  "Select a parent campaign" or "Enter a campaign name" depending on what
  is actually missing.
- **Campaign Center — orphaned JSDoc block**: Removed a stale JSDoc comment
  above `setCampaignMode()` left from before Follow-up mode was added; it
  described only the two-mode `'new' | 'add_to'` signature.

---

## [2.11.0] — 2026-05-13
### Added
- **Schedule Publish** — new Publish button on the schedule report page
  (`schedulerReport.ejs`, `schedulerReport.js`).
  - Generates a PDF of the current report via **Puppeteer** (headless Chrome)
    using an internal secret-protected render route
    (`GET /internal/pdf/report?dayId=N&secret=TOKEN`) that bypasses session
    auth so Puppeteer can load the page without a cookie.
  - Uploads the PDF to **SharePoint / OneDrive** via Microsoft Graph API
    (client-credentials flow, `Files.ReadWrite.All` application permission).
    Always overwrites the same filename so re-publishing keeps one canonical
    copy in the distribution folder.
  - Sends **email + SMS** notifications (via existing Twilio / IONOS
    infrastructure) to all OVERSEER+ volunteers and every volunteer
    scheduled for that day. Scheduled volunteers receive a personalised
    message listing their shift assignments; oversight-only recipients
    receive the link. Lists are merged and deduplicated so no one gets two
    messages.
  - Publish result (SharePoint URL, email count, SMS count) is recorded in
    the new `dbo.schedule_publishes` table.
  - Confirmation modal with spinner, success state (clickable SharePoint
    link + send counts), and error state.
  - Permission: `accessAdminConsole` (ASSISTANT_ADMIN+).
- **New files**:
  - `lib/graphClient.js` — Graph API token cache + OneDrive file upload
  - `lib/publishSchedule.js` — PDF generation, upload, notification, DB
    record orchestration; exports `PDF_SECRET` (startup random)
  - `scripts/azure-app-setup.ps1` — PowerShell script to create the Azure
    App Registration, add `Files.ReadWrite.All` permission, grant admin
    consent, and create a client secret
  - `scripts/append-env-secrets.ps1` — idempotent upsert of Graph secrets
    into the `.env` file
- **New DB table**: `dbo.schedule_publishes` (run migration manually).
- **New DB functions** (`dbSync.js`):
  - `getPublishNotificationData(dayId)` — merged OVERSEER+ + scheduled
    volunteer list with shift assignments for notification personalisation
  - `recordSchedulePublish(data)` — inserts publish audit record
- **New routes** (`oversightRoutes.js`):
  - `GET  /internal/pdf/report` — secret-protected Puppeteer render
  - `POST /oversight/tools/scheduler/publish` — full publish pipeline
- **Config**: `serverPort` and `graphConfig` added to `oversightRouter`
  factory; `index.js` passes `PORT` and Graph secrets from Key Vault.
### Changed
- `package.json` engines lowered from `>=24.0.0` to `>=22.0.0` to match
  the current LTS version in use.
- `.dockerignore` now excludes `scripts/` folder.

---

## [2.10.1] — 2026-05-13
### Fixed
- **Schedule report — blank first print page** (`schedulerReport.css`): the
  `page-break-before` rule used `.report-dept:not(:first-child)`, which
  matched every department because `.report-page-header` is the actual
  first child of `.report-container`. Changed to the adjacent-sibling
  selector `.report-dept + .report-dept` so only the second and later
  departments get a forced page break.
- **Schedule report — print / save PDF button** (`schedulerReport.js`): the
  `onclick` and `onchange` inline handlers on the print button and day
  picker were blocked by CSP. Moved both to `schedulerReport.js` with
  `id="report-print-btn"` and `id="report-day-picker"`.
- **Schedule report — phone numbers**: KM and KA rows now display the
  volunteer’s phone number right-aligned on the same line
  (`schedulerReport.ejs`, `schedulerReport.css`, `dbSync.js`).
- **Scheduler time bands**: all bands showing as one color because
  gap-detection found no gaps between back-to-back sessions. Now uses
  session label keywords (Pre / Morning / Lunch / Afternoon / Post) for
  color classification; gap-detection kept as fallback
  (`schedulerDomActions.js`).
- **Scheduler time-band dividers**: midpoint dividers now placed at the
  boundary between contiguous same-class sessions (Morning A→B,
  Afternoon A→B) instead of splitting each session at its midpoint.
- **Context menu contact rows** (`schedulerContextMenu.js`): phone taps
  open the dialer; email taps open the mail client. Contact section only
  renders when the volunteer has at least one of the two.

---

## [2.10.0] — 2026-05-13
### Added
- **Right-click context menu** on all volunteer name pills in the scheduler.
  Context-sensitive: pills in a DZ show **Remove from Slot** at the top;
  both pool and DZ pills show:
  - **View / Edit Volunteer** — opens the oversight profile in a new tab.
  - **Today's Assignments (N)** — floating panel listing every shift the
    volunteer is currently placed in, grouped by department with times.
  - **Highlight on Grid** — pulses a gold outline on all shift blocks the
    volunteer occupies (4 flashes).
  - **Copy Name** — copies the display name to the clipboard.
  - **Manage Blackouts** / **Message Volunteer** — greyed stubs with a
    "soon" badge; architecture ready for both.
- **Pool pills stay in pool permanently.** Dropping a pill into a slot now
  places a lightweight DOM clone in the DZ; the original pool pill remains
  visible and draggable. The same volunteer can be assigned to any number
  of non-overlapping shifts without disappearing from the pool.
- **Time-conflict guard** (`schedulerConflicts.js`) — prevents assigning
  a volunteer to two overlapping shifts. Security department is exempt
  (overlapping coverage shifts by design). The conflict map is also the
  planned extension point for individual blackout windows.
- **Pool pill assignment badge** — an amber **N×** badge appears on a
  pool pill when that volunteer holds N active assignments; disappears
  when all slots are vacated.
- **Drag animation fix** — removing the physical pill-move on drop
  eliminates the visual snap/jump that was visible especially in the
  wide Lots & Garages grid.

### New files
- `public/js/schedulerConflicts.js`
- `public/js/schedulerContextMenu.js`

---

## [2.9.0] — 2026-05-13
### Added
- **Schedule Report** — new printable/downloadable report page at
  `/oversight/tools/scheduler/report?dayId=N`. Accessible via a **Report**
  button in the scheduler day banner (opens in a new tab).
  - One section per department (Lots & Garages, Signs, Security,
    Drop-off/Pickup, Mobile Support), each starting a new print page.
  - Shifts displayed as sub-sections with time range; each location rendered
    as a column card showing KM (blue), KA (teal), and regular volunteers.
  - Day picker in the toolbar lets the user switch days without leaving the
    report. **Print / Save PDF** button opens the browser print dialog.
  - Faithful to the crew-schedule format used in prior-year workbooks.
- **Scheduler: time-band label classification** — session bands are now
  colored by label keyword ("Pre", "Morning", "Lunch", "Afternoon",
  "Post") rather than gap-detection. Falls back to gap-detection for
  sessions whose labels don’t match any keyword.
- **Scheduler: midpoint dividers** — a dashed line appears between
  contiguous same-class sessions (Morning A → Morning B,
  Afternoon A → Afternoon B) marking the song-and-announcements break.
- **Scheduler: KM/KA role badges** — pills dropped into KM or KA slots
  display a small inline badge (pure CSS `::after`).

### New files
- `public/styles/schedulerReport.css`
- `views/authentication_and_accounts/schedulerReport.ejs`

---

## [2.8.0] — 2026-05-13
### Added
- **Scheduler: live slot persistence** — every drag-drop saves immediately to
  the new `shift_slot_assignments` table. Dropping a pill back to the pool
  deletes the record. Assignments reload automatically when a day is selected,
  pre-populating the grid with any previously saved work.
- **Scheduler: undo / redo** — Undo and Redo buttons appear in the day banner
  (with FontAwesome rotate icons). Ctrl+Z undoes the last assignment or
  unassignment; Ctrl+Y / Ctrl+Shift+Z redoes it. Each undo/redo mirrors the
  DB operation (DELETE or re-INSERT) so the database always reflects the
  current visual state. History clears automatically on day change.
- **Scheduler: occupied-slot guard** — a dropzone that already contains a pill
  now rejects further drops, preventing double-assignments to the same slot.
- **New DB table:** `dbo.shift_slot_assignments` — stores one row per
  volunteer-slot pairing with `schedule_assignment_id`, `convention_day_id`,
  `volunteer_id`, `slot_type` (keyman / keyman_asst / volunteer), and
  `slot_index`. Unique constraint on `(schedule_assignment_id, slot_type,
  slot_index)`. Cascades on `schedule_assignments` delete.
- **New API endpoints:**
  - `GET  /api/scheduler/slots/:dayId` — all saved assignments for a day
  - `POST /api/scheduler/slots` — persist a new slot assignment
  - `DELETE /api/scheduler/slots/:id` — remove a slot assignment
- **New frontend module:** `schedulerHistory.js` — undo/redo command stack,
  API save/delete helpers, and `silentlyPlacePill` for initial grid population.

---

## [2.7.0] — 2026-05-13
### Added
- **Scheduler: multi-location sub-columns** — departments with multiple
  locations (Lots & Garages, Security, Dropoff/Pickup) now render one
  sub-column per location within the department. A spanning dept-name
  header sits above individual location sub-headers. Single-location
  departments (Signs, Mobile Support) are unaffected.
- **Scheduler: department visibility toggles** — the day banner now
  contains a labeled row of colored pill buttons (one per department).
  Click a pill to collapse that department's columns to zero width;
  click again to restore. Hidden departments show a ⦸ indicator so they
  remain discoverable and clickable.
- **Scheduler: column reorder by drag** — drag any department toggle pill
  onto another to swap their column order. Uses pointer events (not the
  HTML5 drag API) to avoid conflicts with agnostic-draggable.
- **Timelines: Min / Target / Max assignment fields** — the schedule
  assignment form now has three numeric inputs (Min, Target, Max) instead
  of a single "Volunteers Needed" field. All three are stored on
  `schedule_assignments.vol_min`, `volunteer_need` (vol_ideal), and
  `vol_max`. Assignment badges in the shift card display as
  `(min / target / max)`.

### Fixed
- Scheduler dropzones no longer resize when a name pill is dropped or
  removed — dropzones now have a fixed 34px height.
- Dropped name pills wrap text over two lines and hide crew badges
  (badges are useful in the pool but noise once assigned).
- Department toggle `is-hidden` class renamed to `dept-hidden` to avoid
  conflict with the global `styles.css` rule `.is-hidden { display: none
  !important }` that was silently nuking the toggle buttons.

---

## [2.6.0] — 2026-05-12
### Added
- **Drag-and-drop Scheduler** — new page at `/oversight/tools/scheduler`
  (OVERSEER+ via `createAssignments` permission). Sidebar shows a live
  volunteer pool filtered by rank and/or department. Selecting a convention
  day loads a time-based calendar grid (15-minute row resolution) organised
  by department columns. Name pills drag from the pool into shift slot
  dropzones; dropping back onto the pool returns them.
- **Drop guards** — role check (keyman/keyman-asst slots enforce minimum
  role level) and department check (volunteers only accepted into departments
  their crew flags permit).
- `agnostic-draggable` UMD bundle added to `public/vendor/` as the drag
  library underpinning the scheduler.
- **New DB columns:** `shifts.department NVARCHAR(50)` (department key for
  grid grouping) and `schedule_assignments.vol_min / vol_max INT` (flanking
  the existing `volunteer_need` as vol_ideal).
- **New API endpoints:**
  - `GET /api/scheduler/volunteers` — active registered volunteer pool
  - `GET /api/scheduler/:dayId` — full shift/dept/location payload shaped
    for the frontend grid builder
- **New frontend modules:** `scheduler.js`, `schedulerDomActions.js`,
  `schedulerDomEvents.js`, `schedulerDraggable.js`, `schedulerTimeUtils.js`,
  `departments.js`, `scheduler.css`
- Scheduler card added to the Oversight Tools hub under Scheduling.

---

## [2.5.3] — 2026-05-11
### Added
- External service watchdog — periodic background checks verify Twilio (every 5 min)
  and SMTP (every 10 min) connectivity. Resets cached clients on failure so the next
  real request triggers a clean re-initialization rather than reusing a broken client.
  Both intervals use `.unref()` to avoid blocking graceful shutdown.
- `resetSmsClient()` exported from `lib/messaging.js` so the watchdog can null the
  cached Twilio SMS client independently of the main `index.js` client.

### Fixed
- `initTwilio()` now throws a descriptive error when `TWILIO_ACCOUNT_SID` or
  `TWILIO_AUTH_TOKEN` are missing, instead of passing `undefined` to the Twilio SDK
  and receiving a cryptic "username is required" failure.
- Root cause of phone verification outage identified — stale container had cached
  empty credentials from before Key Vault secrets were accessible. Restart resolved;
  watchdog prevents silent recurrence.

---

## [2.5.2] — 2026-05-06
### Fixed
- Follow-up campaigns now automatically inherit the parent batch's `convention_day_id`,
  `session_id`, and `shift_id` when no event is selected in the Messaging Center.
  Previously, follow-up invitation rows were stored with NULL event context, causing
  them to be excluded from attendance check-in.
- Retroactive DB patch applied to batch 3 ("Meeting date omission") to inherit
  `convention_day_id = 15` from parent batch 2 ("Training · May 23").
- Attendance check-in deduplication — volunteers invited via multiple campaigns
  to the same shift no longer appear as duplicate rows. `ROW_NUMBER()` CTE picks
  the most relevant invitation (responded first, then most recent) per volunteer.

---

## [2.5.1] — 2026-05-06
### Added
- RSVP history accordion panel on My Account — shows current-year invitations
  with convention day, shift, last date sent, RSVP response, and responded-on date.
  Panel is hidden when no invitations exist. All formatting done server-side.

### Changed
- `package.json` description updated to reflect actual app purpose.

### Removed
- `kickbox`, `jq`, `build`, `docker`, `netstat`, `bind` npm packages — all were
  unused ghost dependencies responsible for the majority of audit vulnerabilities.
- `types/kickbox.d.ts` — no longer needed.

### Fixed
- `npm audit` reduced from 33 vulnerabilities to 2 low-severity (residual `csurf`
  dependency, no fix available without a major refactor).

---

## [2.5.0] — 2026-04
> Details not fully captured. Known to include home page / landing page changes
> and additional feature work. Jake bumped from 2.4.1.

---

## [2.4.1] — 2026-04
### Fixed
- Invitation Tracker 500 error — `canManageCampaigns` missing from route render
  object and incorrect casing in `invitationTracker.ejs`.
- Decently export incorrect filter — removed erroneous `AND accountType = 'registered'`
  from `getDecentlyExportRows()` in `dbSync.js`.

---

## [2.4.0] — 2026-04
> Minor bump applied by Jake to bundle home page integration with prior fixes.
> Superseded the planned 2.2.1 patch release.

---

## [2.2.0] — 2026-04-20
### Added
- **Messaging campaigns** — parent-child batch linking via `parent_batch_id`,
  `response_needed` flag, Follow-up mode in Messaging Center.
- **Invitation Tracker** — admin campaign edit modal, stat cards and Remind button
  recompute live from filtered rows.
- **Permission system** — `manageCampaigns` (ADMIN), `createCampaign` (OVERSEER+),
  `deleteVolunteer` (ASSISTANT_ADMIN+) added to `roles.js`. Grouped Permission
  Matrix UI with human-readable labels.
- **Volunteer soft-delete / reinstatement** — `registration_status = 'deleted'`,
  `deleted_status`, `deleted_at`/`deleted_by` audit columns. Confirmation modal
  and active/inactive/deleted filter controls in volunteer oversight.
- **App versioning** — version injected into all views via `res.locals.appVersion`
  using `createRequire`; displayed in footer.

### Fixed
- Draft promotion bug — `promoteIfComplete()` now called after finalize saves.
- Reports page CSP violation — inline `window.REPORT_DATA` script converted to
  `type="application/json"` data block.

### Changed
- Footer restyled — navy background matching navbar.
- My Account dropdown moved to right-aligned `navbar-nav ms-auto`.

---

## [2.1.0] — 2026-04-16
### Added
- **Messaging Center** — bulk invitation campaigns, batch name auto-suggest,
  template builder with merge fields, double-send warning, results log.
- **Invitation Tracker** — filter by campaign/day/response, inline revoke/reinstate,
  stat cards including revoked count.
- **RSVP page** — event context block (date, time, shift type, location), revoked
  state screen, SMS opt-in consent.
- **Invitable shifts** — per-shift toggle in Timelines (yellow button + badge).
- **Twilio SMS webhook** — handles STOP/UNSTOP/HELP, logs to `sms_opt_out_log`,
  updates volunteer opt-out flags on `volunteer_in`.
- **SMS opt-in** — stamped on RSVP response submission.

---

## [Pre-2.1.0] — 2026-03 to 2026-04
> Versioning was not yet in place. The following work was completed before the
> versioning system was introduced.

### Infrastructure
- Azure SQL connection pool stale-reference fix — `_pool` nulled in error handler,
  keep-alive ping every 3 minutes (self-cancels on pool supersession or failure).
- Docker image migrated to `node:24-bookworm-slim`; CI runner updated to Node 24.
- Azure Key Vault secret loading parallelized — cold start time reduced.
- SSH host key generation switched from RSA 4096 to ed25519.

### Features
- **RBAC system** — role hierarchy, permission matrix (`roles.js`), `requirePermission()`
  middleware, `canAssignRole()` enforcement.
- **Assignment & Role section** — OVERSEER+ can set volunteer role and crew
  assignments (Lots & Garages, Signs, Security, Mobile Support, Dropoff & Pickup).
- **Oversight Tools hub** — rebranded from Admin Tools, grouped by section.
- **Decently Export/Import** — CSV export with export tracking, import with
  active-status sync.
- **Send Links page** — draft/registered tabs, per-channel 24hr cooldown.
- **Create Volunteer** — admin tool with duplicate detection, congregation picker.
- **Locations page** — location management at `/oversight/tools/locationsAndTasks`.
- **Timelines** — convention days, sessions, shifts, schedule assignments, copy day.
- **Attendance** — check-in tool and report page (DB, routes, views, JS all complete).
- **Session keepalive** — `sessionKeepAlive.js` pings `/api/session/touch` on a
  rolling timer for authenticated users.
- **Registration flow** — full draft-based lifecycle, continue-registration,
  account upgrade, `bfcache` guard.