# Volunteer Parking Coordinator — Volunteer Management Platform

A full-stack web application that runs the parking operation for a multi-day
regional convention: volunteer registration, shift scheduling, SMS
coordination, attendance, signage logistics, and live capacity tracking.

Built and maintained by a single developer. In production use by real
volunteers during live convention events.

**[Live demo →](https://demo.albanyjwparking.org)** — credentials for each
permission tier are shown on the login page. All demo data is anonymized and
isolated in a separate database schema; outbound email and SMS are suppressed.

---

## What It Does

**Volunteers** register through a multi-step intake flow, set their
availability, view their assigned shifts, and receive SMS reminders before each
one. A passwordless magic-link login (via printed QR code) supports shared
field stations.

**Overseers** build the schedule on a drag-and-drop grid that detects conflicts
in real time — double-bookings, availability blackouts, pre/post-session
overload, understaffing — then publish it as a PDF to SharePoint. An
interactive SVG timeline handles availability editing, snapping to session
boundaries and five-minute intervals.

**Coordinators** run invitation campaigns over email and SMS with RSVP
tracking, check volunteers in at the event, place and map physical signage on a
Google Maps interface with directional traffic arrows and printable field maps,
and log live parking counts from a phone-first tally page that fires threshold
alerts when a garage approaches capacity.

**Everyone** gets access through positions in their department (Volunteer,
Desk, Keyman, Overseer, Admin and any the department adds), each holding a set
of permissions that department admins can change without a deploy. Several
departments share the site, kept apart by SQL Server row-level security.

### Feature Detail

| Area | Capabilities |
|---|---|
| Scheduling | Drag-and-drop grid, auto-routing drops, conflict detection, back-to-back and long-stretch callouts, multi-select group moves, undo/redo, persisted column layout, PDF publish |
| Availability | Interactive SVG blackout timeline with session-boundary snapping |
| Messaging | Twilio SMS campaigns, recipients pasted as a list of names with every uncertain match confirmed or picked straight from the Scheduler, T-15 shift alerts (shifts starting close together share one text), end-of-shift hand-off texts, who works with / before / after you on schedules (phone sharing set by each volunteer), customizable message wording per department and crew, inbound reply routing, email via SMTP |
| Attendance | Check-in kiosk, SMS reply codes, attendance reporting |
| Signage | Sign template library and builder, Google Maps placement, traffic arrows, Street View camera persistence, printable WYSIWYG field maps |
| Capacity | Phone-first tally UI with heartbeat and offline persistence, edge-triggered threshold alerts, stacked-area capacity charts |
| Rendezvous | Per-shift meeting points with GPS and photo, appended to shift alert SMS, public HMAC-gated detail pages |
| Reporting | Conflict grid, slot fill rate, crew attendance, contact directory, garage capacity, lessons-learned PDF workflow |
| To-do list | Shared list per department and year with due dates, owners and running notes; items carry into the next year by choice or become lessons learned |
| Convention years | Dated prompt to start the next year, carry-forward of locations, shift structure and signs, read-only past-year views with one year picker (Scheduler, Timelines, reports and more), per-year SharePoint folder |
| Recruitment | Yearly requests to serve per department with department and convention review, role standards per department and role, department sign-up links, recruitment campaigns, export/import history, and a dashboard notice of who is waiting on review or can't be exported yet |
| Accounts | Sign in with Google beside passwords, set-password links instead of temporary passwords, a yearly check of everyone's details at their first sign-in, email changes confirmed by link, Standard (no password) accounts switchable convention-wide, per-department "Enhanced account to schedule" gate, finish-your-account links from invitations and the dashboard, once-a-year phone-sharing consent message |
| Onboarding | Shepherd.js guided tours across 39 pages with per-user dismissal tracking, updated with every release; a What's New page and dashboard notice that show each person only the changes that concern them |
| Navigation | One catalogue of tools behind the header menu, the Tools page with its sidebar and a search that understands synonyms, word endings, misspellings and sound-alikes, and the site map, checked in CI against each page's address and permission |

### AI Features

Four uses of Azure OpenAI. Nothing is applied without human confirmation:

- **Intake note analysis** — summarizes volunteer registration notes into
  categories, action items, and suggested availability blackouts. Results cached
  by SHA-256 hash for staleness detection.
- **"What would you like to do?"** — a dashboard box that matches everyday
  phrases instantly in the browser, then on request has the model choose among
  the pages the person may open and write how-to steps grounded only in the
  matching sections of the user guide.
- **Inbound SMS triage** — classifies freeform replies from volunteers, routes
  them into an actionable queue, and alerts overseers.
- **Schedule violation analysis** — a deterministic rule engine runs first;
  the AI layer then enhances each violation with severity, confidence, and a
  suggested fix. Admin-defined scheduling policy rules are injected as mandatory
  context so suggestions cite which rule applied.

A fourth pipeline — free-text interpretation of scheduling constraints — was
built, evaluated in production, and removed in v2.85.0 as redundant with direct
entry. The review-and-apply half was kept.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 22+, ES Modules |
| Framework | Express 5 |
| Templating | EJS |
| Database | SQL Server 2025 (self-hosted) — separate schemas for production and demo |
| Sessions | Valkey (Redis-compatible) |
| Auth | Session-based, PBKDF2 password hashing, Google sign-in (OpenID Connect with PKCE) |
| Frontend | Bootstrap 5, vanilla JS (no bundler), agnostic-draggable, Shepherd.js |
| Integrations | Twilio, Microsoft Graph / SharePoint, Google Maps, Azure OpenAI, Kickbox |
| PDF | Puppeteer |
| Hosting | Self-hosted Docker Compose behind Caddy (moved from Azure in 3.22) |
| CI/CD | GitHub Actions → GitHub Container Registry; deployed by a script that checks health and rolls back |
| Secrets | Environment files on the server; Azure Key Vault optional |

No build step and no frontend framework — one JS module per page, loaded
directly. Every dependency choice is one fewer thing to break during a live
event weekend.

---

## Architecture Highlights

**Demo isolation without a second deployment.** One codebase serves both
environments. `AsyncLocalStorage` propagates a demo flag through the request
pipeline; the connection pool and query layer route on hostname, rewriting
schema prefixes at runtime. Messaging, publishing to SharePoint/Blob Storage,
and the Maps sync are suppressed or simulated in demo context.

**Per-environment branding.** `lib/branding.js` gives the demo its own product
name and neutral wording without forking templates. Views and client JS keep
the production text and wrap it in `bt()`; on the demo a single term table
rewrites it. `getBrand()` reads the same `AsyncLocalStorage` flag as the
database layer, so server code (SMS, email, AI prompts) brands itself without
access to the request.

**Departments, positions and permissions (3.0).** Every route is gated by a
key from one permission catalogue (`src/config/permissions.js`, checked by
`scripts/auditRoutes.js --strict` in CI). Each department defines positions
that hold those keys, and a person's access is the union of their positions'
permissions plus any individual grants, edited on the Positions page. Nobody
can grant a permission they don't hold. Department data is separated in the
database itself: every department table carries `department_id`, and a
row-level security policy filters and blocks rows by the department in the
request's `SESSION_CONTEXT`. Convention admins sit above departments.

**Convention-year rollover in one transaction.** The active year lives in
`convention_years`. Starting the next year is a single T-SQL batch
(`XACT_ABORT ON`): it snapshots every volunteer's year into
`volunteer_year_status` (and their crews into `volunteer_year_crews`), resets them to inactive, closes the old year, and
removes everyone's access unless it is ticked to stay, and
copies locations, sessions, shifts and assignments onto the new dates, using
`MERGE … OUTPUT` to map old IDs to new ones. Closed years stay viewable but
read-only: a route-to-record lookup in `closedYearGuard` blocks writes to any
record that belongs to a closed year.

**Connection resilience.** Built when the database was on Azure, which drops
idle connections after about four minutes. The pool keeps a three-minute keep-alive ping, detects stale pools via
an error handler that forces reconnect, and retries transient failures with
exponential backoff.

**Content Security Policy compliance.** No inline scripts, no inline event
handlers, no inline styles. All JS in `public/js/`, all CSS in
`public/styles/`.

---

## Repository Conventions

- 4-space indentation, ES Modules only, JSDoc on all exported functions
- No logic in EJS templates — data shaping happens in routes before render
- Semantic versioning with a maintained `CHANGELOG.md` (PATCH = fixes,
  MINOR = features, MAJOR = overhauls)
- One SQL migration file per change, targeting both schemas
- Feature branches merged through pull requests

---

## Documentation

| Document | Contents |
|---|---|
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | Local setup, environment variables, dev scripts, demo seeding |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Project structure, module conventions, per-feature implementation notes |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Full schema reference and migration conventions |
| [`docs/OVERSIGHT_GUIDE.md`](docs/OVERSIGHT_GUIDE.md) | End-user guide for oversight staff |
| [`docs/AI_HELPER_GUIDE.md`](docs/AI_HELPER_GUIDE.md) | The same guide, prepared for giving to an AI assistant |
| [`CHANGELOG.md`](CHANGELOG.md) | Release history |

---

## License

ISC
