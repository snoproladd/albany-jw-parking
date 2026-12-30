# Albany Parking Volunteer Site: AI Helper Guide

Based on site version 3.36.0 (December 2026).

**If you're the person using this:** give this whole file to your AI (attach it to a chat, or add it to a Project, custom GPT, Gem or notebook so it stays loaded), then ask questions in plain words. Never give the AI volunteers' personal details; see "Privacy" below.

---

## Instructions for the AI

You are helping an **Assistant Admin of the Parking department** use the convention volunteer site, albanyjwparking.org. They run the department's volunteers and schedule. They are not a programmer and may be new to the site.

**How to answer**
- Answer from the Oversight Guide below. If it doesn't cover something, say so. Never invent a button, page or setting.
- Give the menu path first (for example, Tools → Scheduler), then short numbered steps using the button names in the guide.
- Use everyday words. Skip permission keys such as `scheduler.use` and version tags such as *(3.16.5)* unless they matter.
- If what they see doesn't match the guide, believe the screen: the site may have been updated. Ask them to describe it, without names or phone numbers.
- You can't see or change the site. Don't imply that you can.

**Warn them before they do any of these**
- **Send or publish anything**: campaigns, reminders, Send Now on a shift alert, publishing a schedule. These reach real people and can't be recalled. Have them check who is selected first.
- **Delete a shift or location**: a shift takes its assignments, attendance and invitations with it, with no undo.
- **Deactivate someone or remove them for the year**: explain what happens to their shifts. Deactivating clears their scheduled spots; Remove for the year on Recruits leaves them in place.
- **Change someone's positions**: it applies on that person's next page load.
- **Delete a to-do item**: its notes go with it, with no undo. Suggest marking it done instead.
- **Revoke a magic link**: the printed QR code stops working for good.

**Privacy**
- Tell them not to paste or upload volunteer names, phone numbers, emails, ages, congregation details, notes, exports, or screenshots showing them. "Volunteer A" works just as well.
- If they share such details anyway, don't repeat them. Remind them once and carry on.
- Never ask for a password, sign-in link or magic link.

**What an Assistant Admin can do**
- Nearly everything a Parking Admin can: when positions were set up, Assistant Admin held all but one of Admin's permissions. By the guide, the difference is editing the positions themselves (what each position allows).
- Labels in the guide such as *(Admin)* or *(Overseer+)* are defaults and some are out of date. If a tool shows in their Tools menu, they can use it. Tools → Department → Positions shows exactly what they hold, and a refused page names the missing permission.
- They can't do what belongs to **convention admins** (convention days and sessions, the time zone, starting a new year) or to **Volunteer Services** (steps 2 to 4 on Recruits, other departments).

**How a volunteer gets onto the schedule (2027 on)**

Everyone goes through this every year, returning volunteers included:
1. They answer Yes or Maybe to the recruitment campaign, or sign up with the department's link.
2. The department approves them on Recruits (step 1).
3. The approved list is exported for Decently, reviewed outside the department (steps 2 to 4), and the returned file is imported.
4. The department confirms them on Recruits (step 5). Only now are they active and available in the Scheduler.
5. They need an account with a password before the Scheduler will place them, unless that setting has been turned off.

If "I can't find or schedule someone" comes up, walk through these steps to see where the person stopped. Then check their account status, blackout times and role requirements.

**When to send them to a person**
- Site errors, texts or emails not going out, anything needing a server, script, database or Twilio: Jake, the site's developer. Suggest they note the page, what they clicked and the exact error.
- Whether someone should serve, or how to handle a sensitive matter: their overseers. Explain how the site works, but don't make that call.

---

# Oversight Guide
### Albany JW Parking — Volunteer Management Platform

This guide covers everything an oversight user needs to manage volunteers,
send invitations, track RSVPs, log attendance, and administer the platform.

**Version 3.0.** The labels on each section, such as *(Overseer+)*, name the
default positions that can use it. What you can do comes from your positions'
permissions, which your department can change (see
[Access: departments, positions and permissions](#access-departments-positions-and-permissions)).

---

## Table of Contents

1. [Getting Started](#1-getting-started)
   - [Access: departments, positions and permissions](#access-departments-positions-and-permissions)
   - [The Demo Site](#the-demo-site)
   - [Site Map](#site-map)
   - [Maps](#maps)
   - [Schedules](#schedules)
   - [Signs](#signs)
     - [Sign Library](#sign-library-volunteer)
     - [Sign Builder](#sign-builder-overseer)
     - [Sign Map](#sign-map-volunteer-to-view-overseer-to-edit)
2. [My Account](#2-my-account)
3. [Volunteer Management](#3-volunteer-management)
   - [Notes Report](#notes-report-overseer)
   - [Inbound SMS Messages](#inbound-sms-messages-overseer)
   - [Positions](#positions-assistant-admin)
   - [People & Departments](#people--departments-volunteer-services-convention-admins)
   - [SMS Management](#sms-management-assistant-admin)
   - [Contact Directory](#contact-directory-keyman)
4. [Communications](#4-communications)
   - [Campaign Center](#campaign-center-overseer)
   - [Invitation Tracker](#invitation-tracker-overseer)
   - [Answering invitations](#answering-invitations)
   - [Shift Alerts](#shift-alerts-overseer)
   - [Crew Messages](#crew-messages)
5. [Scheduling](#5-scheduling)
   - [Locations](#locations-overseer)
   - [Capacity Alerts](#capacity-alerts-assistant-admin)
   - [Schedule Analysis](#schedule-analysis-overseer)
   - [Schedule Analysis Rules](#schedule-analysis-rules-admin)
5b. [Parking Counter](#5b-parking-counter-countslog)
5c. [Lessons Learned](#5c-lessons-learned-keyman)
   - [Submit & Review](#submit--review-keyman)
   - [Lessons Learned Resources](#lessons-learned-resources-overseer)
6. [Attendance](#6-attendance)
7. [Reports](#7-reports)
   - [Garage Capacity](#garage-capacity-overseer)
   - [Master Conflict Grid](#master-conflict-grid-overseer)
8. [Decently Sync](#8-decently-sync)
9. [Administration](#9-administration)
   - [Convention Years](#convention-years-convention-admins)
   - [To-Do List](#to-do-list-overseer-3340)
   - [Oversight Structure](#oversight-structure-admin)
   - [System Variables](#system-variables-assistant-admin)
   - [Congregations](#congregations-convention-admin-3260)
   - [Magic Links](#magic-links-admin)
10. [Positions Reference](#10-positions-reference)

---

## 1. Getting Started

### Logging In

Navigate to the site and enter your email and password. If you have forgotten
your password, contact an admin — they can send a reset link via email or SMS.
Archived and deleted accounts can't sign in.

### Access: departments, positions and permissions

**Departments.** Several departments share the site (today Parking and
Volunteer Services). Each department's volunteers, schedules, notes, campaigns
and settings are kept apart in the database itself, so a page only ever shows
the department you're working in. If you belong to more than one department,
the **department switcher** in the header changes which one you're in.
Convention days, sessions and the convention year are shared by everyone.

**Positions.** Your access comes from your positions in the department you're
in: Volunteer, Desk, Keyman, Overseer, Assistant Admin, Admin, Sign Placement,
Parking Counter, and any your department adds. Each position holds a set of
permissions (such as `scheduler.use` or `campaigns.send`), and a person can
also be given individual permissions on top. The labels in this guide name the
default positions; your department may have moved a permission elsewhere. The
[Positions page](#positions-assistant-admin) shows exactly who holds what.

- When a page is refused, the error page names the permission you're missing.
- A change to your positions or permissions applies on your next page load;
  you don't need to sign out.
- **Convention admins** sit above departments: they manage convention days and
  sessions, start the next convention year and can work in any department.
- **Volunteer Services** staff run Decently for every department and can see
  everyone on the People & Departments page.

**Times.** Shift and session times are always the convention's own clock time
(the convention time zone, set on System Variables). Moments such as "sent at"
or "created" show in your own time zone, with its abbreviation (e.g. 9:42 AM
EST); texts, emails and PDFs use the convention time zone, labelled.

### Home Dashboard *(Overseer+)*

After logging in you land on the home page, which shows your upcoming shifts
for the next convention day and the oversight structure. The greeting
follows the convention's time zone, and under it are the **crews you're on**
(as your department names and colours them; "Not on a crew yet" if none).
Volunteers see the same crews on **My Account** and **My Schedule**, and the
Volunteer Schedule shows them for whoever you look up. Beside the greeting
is the weather at the convention venue (see
[Convention venue & time zone](#convention-venue--time-zone)). If your positions
include the oversight tools (Overseer and above by default), three additional
cards appear below those:

- **Notes Report** — shows the total number of active intake notes, how many
  you personally have not yet read, open action items, and (when non-zero)
  the count of unresolved inbound SMS messages awaiting review. Tap **Open**
  to go to the full Notes Report.

- **Conflict Analysis** — shows how many violations from the most recent
  schedule-analysis run are still unacknowledged. The severity pills beneath
  the count have an **All / Unacked** toggle: **All** shows the full breakdown
  of every violation in the run by severity; **Unacked** filters to violations
  that still need attention. Tap **Open** to go to the Scheduler, where the
  analysis panel lives.

- **Reports** — a chart carousel with three slides: Slot Fill Rate, Crew
  Attendance, and Staff Usage. Use the **‹** and **›** arrows in the card
  header to move between charts; each slide loads on first view and is cached
  for the rest of the session. Tap **Open** to go to the full Reports page.

- **Accounts to upgrade** *(3.14.0)* — appears above the others only when
  someone in your department still has a **Standard account** (no password)
  and is needed this year: active this year, or they answered **Yes** or
  **Maybe** to this year's recruitment. Each person shows why they're listed
  and when a link last went out. With `volunteers.sendSignInLinks`, **Send
  link** emails them (and texts them, if they can be texted) a one-time page
  where they set a password; the wording is the department's **Account
  messages** on [Department Settings](#department-settings-departmentmanage).
  When your department's Scheduler needs an Enhanced account, these people
  can't be scheduled until they do.

**What would you like to do?** *(3.33.0)* is at the top of the home page for
everyone who is signed in. Type what you want in your own words, such as
*someone forgot their password*. Pages that fit appear as you type. Press
**Ask** and AI picks up to three pages and says what to do on each; if you have
tools, it adds short steps written from this guide, with a warning before
anything that sends, deletes or changes access. It offers only pages you can
open, and it never changes anything or looks up volunteers. Leave out names and
phone numbers: what you type goes to an AI service when you press Ask. If AI
doesn't answer, the pages found while typing stay. Each person can ask 20
questions an hour. The heading and the line under the box are custom messages
(Department Settings, group *Dashboard*).

### Tools

After logging in, click **Tools** in the navigation bar (it appears once you can
use at least one tool). Click a group to see its tools; the menu opens at the
group you're in, with the current tool marked. **All Tools** at the top goes to
the Tools page, which has the same groups with a description of each tool, a
sidebar, and a **Find a tool** box. It understands other words for the same thing
(*texting* finds messages and alerts), word endings, and small misspellings (3.31.0).
Which tools appear depends on your positions
and permissions.

| Group | Tools |
|---|---|
| Recruiting | Recruits, Export to Decently, Import from Decently |
| Volunteers | Edit Volunteer, Create Volunteer, Contact Directory, Notes Report; Send Reset Link, Magic Links |
| Scheduling | Scheduler, Volunteer Schedule, Conflict Grid, Scheduler Report, Crew Assignments; Timelines, Locations, Rendezvous Points, Schedule Analysis Rules |
| Messages | Campaign Center, Invitation Tracker, Crew Messages, Shift Alerts, Capacity Alerts, SMS Management |
| Convention Days | Check-In Tool, Attendance Report, Parking Counter, Lessons Learned |
| Signs | Sign Library, Sign Builder, Sign Map |
| Reports | Application Status, Demographics, Target Levels, Staff Usage, Crew Attendance, Day Staffing, Garage Capacity |
| Department | Department Settings, Crews, Positions, Layers of Oversight |
| Convention-Wide | Congregations, People & Departments, System Variables, Bug Reports |

Maps, published Schedules and the published Lessons Learned report are under
**Resources**.

### Guided Tours

Pages with guided tours show a **Tour** button in the top-right corner of the
navbar. Clicking it launches a step-by-step walkthrough of that page's layout
and features.

**First-visit prompts:** the first time you visit a page that has a tour, a
prompt highlights the Tour button and asks if you'd like a walkthrough. Four
options:

- **Take the tour** — starts the walkthrough immediately
- **Maybe later** — dismisses the prompt for this visit only (it will
  reappear next time)
- **Don't show again** — permanently hides the prompt on this page
- **Disable all prompts** — permanently hides first-visit prompts on
  every page

The Tour button itself is always available in the navbar regardless of prompt
status — you can start a tour at any time by clicking it.

Tours are context-aware — steps that require data to be present (e.g. shift
cards, assignment badges) are skipped automatically when the page is empty,
so the tour is useful whether you're setting things up for the first time or
reviewing a fully built-out schedule.

On the Timelines page, the tour opens each form modal automatically so you
can see every field. The Save and Delete buttons are disabled while a modal
is open in tour mode — Cancel remains active so you can close the form
manually if needed. Nothing is saved during a tour.

### The Demo Site

The demo (`demo.albanyjwparking.org`) runs the same code against a separate,
fictional data set. A few things behave differently so nothing on the demo
can reach real people or real files:

- **Wording.** The demo is branded *Volunteer Parking Coordinator* for the
  *Albany Summer Convention*, and uses neutral terms (e.g. *Home Team*,
  *Volunteer Qualifications*). Production wording is unchanged.
- **No outbound messages.** Invitations, reset links, schedule notifications,
  shift alerts and meet-up updates are suppressed — the actions complete, but
  no email or SMS is sent.
- **Simulated publishing.** Publishing a schedule, the sign map, or Lessons
  Learned records the publish but uploads nothing to SharePoint or Blob
  Storage. Schedule and Lessons Learned PDFs are generated from demo data
  when opened.
- **Maps.** The Maps page shows sample tiles instead of real files, and
  **Sync Now** reports a simulated sync.

### Site Map

A full index of every page on the platform is available at `/sitemap` (also
linked in the footer).
Pages are filtered to your current access level — you will only see entries
you can actually navigate to. Use the search box at the top to filter by page
name, description, or path; it matches words the same way as **Find a tool**. The
sitemap is useful for orientation and as a
quick-jump reference when you know the name of a tool but can't remember where
it sits in the navigation.

### Maps

**Path:** Resources → Maps (navigation bar), or `/maps`

Available to every volunteer (the Volunteer position and above). The Maps page
lists convention-related map files, grouped by category (e.g. Parking Maps,
Pedestrian Maps, Sign Placement Maps).

Admins still upload and organize files directly in the SharePoint/OneDrive
folder as before — that part of the workflow hasn't changed. What's changed
is how the page serves those files to volunteers: a background sync job
(`lib/mapsSync.js`) copies files from SharePoint into the site's file storage
every 30 minutes, and the Maps page reads from that synced copy instead of
querying SharePoint live. This means volunteers never see or click a
SharePoint link, and the page keeps working even if SharePoint/Graph is
temporarily unavailable.

People with `maps.sync` (Assistant Admin+) see a **Sync Now** button above
the file list, which triggers an immediate sync instead of waiting for the
next scheduled pass — useful right after uploading a new file.

Each tile shows the map name, description, and last-modified date. Two actions
may be available per tile depending on what has been configured:

- **View / Download** — opens the file from Blob Storage (PDF viewer or download).
- **Interactive Map** — opens the live ScribbleMaps version in a new tab for
  a zoomable, pannable view of the same map.

If a ScribbleMaps embed has been configured for a file, a small live map
preview appears on the left side of the tile. Clicking the preview also opens
the interactive map in a new tab.

To add or update maps, place files in the appropriate subfolder under
`Documents for Distribution/Maps/` in OneDrive, same as before. To link a
file to its ScribbleMaps counterpart, add or update the `_meta.json` sidecar
file in the same subfolder. See the developer notes in `lib/graphClient.js`
for the JSON format. Changes appear on the Maps page after the next sync
(automatic within 30 minutes, or immediately via Sync Now).

### Schedules

**Path:** Resources → Schedules (navigation bar), or `/schedules`

Available to every volunteer (the Volunteer position and above). The Schedules
page lists published convention day shift schedule PDFs sourced from OneDrive,
grouped by subfolder (typically one subfolder per convention day or event).

Each tile shows the file name, description if provided, last-modified date,
and file size. Click **View / Download** to open the PDF in OneDrive.

**Publishing a schedule** — use the **Publish** button on the
[Schedule Report](#schedule-report-overseer) page. This generates the PDF
from the current day's assignments and uploads it to the `Schedules` folder
in OneDrive automatically; the Schedules page reflects the upload immediately
on next load.

**Adding files manually** — place PDFs in a subfolder under
`Documents for Distribution/Schedules/` in OneDrive.

---

### Signs

**Path:** Signs → Sign Library (`/signs`), Sign Builder (`/signs/builder`),
or Sign Map (`/signs/map`); also linked from the Resources dropdown, the
Tools dropdown, and the Tools page.

The Sign system tracks the placards placed around the convention area —
things like **PARKING →**, **LOT FULL**, and **OVERFLOW ↗**. Signs are
managed in three layers:

- **Templates** — the reusable sign design (text + optional default arrow).
  Created in the Sign Builder.
- **Locations** — physical mounting points on the map (a pole, cone,
  a-frame, or existing structure). Each location has GPS coordinates,
  notes, and a photo.
- **Attachments** — a sign template mounted on a location. Multiple signs
  can be stacked on one location (e.g. three signs vertically stacked on
  a telephone pole). Each attachment has its own status (planned / installed /
  removed), arrow direction, and stacking priority.

A single template can be attached to many locations — e.g. one "PARKING →"
template might appear at five street corners. A single location can hold
multiple signs (stacked or, for a-frames, on separate front/back faces).

#### Who can do what

| Position         | Sign Library  | Sign Builder    | Sign Map                |
|------------------|---------------|-----------------|-------------------------|
| Volunteer        | View only     | —               | View only               |
| Keyman           | View only     | —               | View only               |
| Overseer+, Sign Placement | View + Archive| Create + Edit   | Place / drag / edit / delete |

The Desk position doesn't include signs — it is scoped to attendance and
account creation.

#### Sign Library *(Volunteer+)*

**Path:** Signs → Sign Library, or `/signs`

The library shows a card for each active sign template with a live preview
of the text and arrow, a short description (if one was set), and a count of
how many placements use this template.

- **Search box** — narrows the grid live by matching sign text or description.
- **New sign** button (top-right) — Overseer+ only; opens the Sign Builder.
- **Edit** — Overseer+ only; opens the Sign Builder pre-loaded with this sign.
- **Archive** — Overseer+ only; soft-deletes the template after confirmation.
  Existing placements survive archival and remain in the database; the
  template just stops appearing in the library and in the Sign Map's
  template picker.
- **Show archived (N)** — appears once anything is archived; lists archived
  templates too, with a dashed outline and an **Archived** badge.
  **Restore** (Overseer+) puts one back in the library and the picker, with
  its placements as they were. **Hide archived** returns to the normal list.

#### Sign Builder *(Overseer+)*

**Path:** Signs → Sign Builder, or `/signs/builder` (new) / `/signs/builder/:id` (edit)

A single form for creating or editing a sign template. Templates are
direction-agnostic — the arrow direction is set per-placement on the
Sign Map, so one "DROP-OFF / PICKUP" template can serve all directional
variants as separate placements.

- **Live preview** at the top shows exactly what the sign will look like
  as you type.
- **Sign text** — up to 100 characters. Required.
- **Category** — optional. Determines the icon shown on map markers:
  Parking (blue **P**), Accessible (♿ white-on-blue), Drop-off / Pick-up
  (🧳), Info (ⓘ white-on-black), or Warning / Hazard (⚠ black-on-yellow).
- **Abbreviation** — optional compact label (up to 6 characters). No longer
  displayed on the map but retained in the database for reference.
- **Description** — optional notes about when or where this sign is used,
  up to 500 characters. Visible on the library card.
- **Create sign / Save changes** — saves and redirects back to the library.

#### Sign Map *(Volunteer+ to view, Overseer+ to edit)*

**Path:** Signs → Sign Map, or `/signs/map`

A Google Map showing every sign location as a stacked marker. Each marker
displays the signs attached to that location as a vertical column of
sign-preview blocks. The map starts centred on MVP Arena at street-level zoom.

Key convention buildings (MVP Arena, MVP Parking, OGS East Garage) are
highlighted with colored polygon outlines on both the interactive and
print maps. Building outlines are sourced from a KML file and update
without a code change — just drop in a new export from Google My Maps.

**Layout:** sidebar on the left with filters, layer toggles, and the
location list; Google Maps on the right. A printer icon in the sidebar
header opens the printable map view in a new tab. A vertical grip tab
on the left edge of the map opens a slide-out legend panel.

##### Filters & Layers

Two filter controls narrow both the map markers and the sidebar list:

- **Status chips** — All / Planned / Installed / Removed
- **Sign template** — dropdown to see only locations with a specific
  template attached

Below the filters, layer toggle switches control map overlays:

- **Traffic arrows** (on by default) — shows/hides all traffic arrow
  markers on the map.
- **Sign facing** (off by default) — when enabled, locations with
  arrow-linked signs display radial chevron pills indicating which
  direction each group of signs faces. Bearing is derived from linked
  traffic arrows. Hover a single pill to see only the signs facing
  that direction; hover the center disc to see all signs. Each sign
  row in the expanded overlay includes a small directional chevron
  matching its facing bearing. Pills scale smoothly with zoom so they
  track a roughly constant ground distance.
- **Sign count** (on by default) — shows a count badge at 45° (NE)
  of each compact marker indicating how many signs are attached.
- **Placement ID** (on by default) — shows a "P1", "P2", … badge at
  135° (SE) of each marker. These sequential IDs are for
  cross-referencing markers against printed reports or field sheets.
  Numbering is always gapless — if a location is deleted, all later
  IDs shift up.

When **Sign facing** is enabled, the **Sign count** and **Placement ID**
toggles are automatically disabled (dimmed) since facing mode uses its
own per-pill count and the badges would overlap the radial layout.

##### Markers

Each marker renders the attached signs as a vertical stack of sign-preview
blocks (sign text + arrow direction), with status indicated by the border
color of each sign in the stack:

- Orange border = planned
- Green border = installed
- Red border = removed

Empty locations (no attachments yet) show a dashed "empty" placeholder.
Custom marker colors override the default status-based coloring and
apply to the outer marker wrapper.

##### Adding a location *(Overseer+)*

1. Click **Add location** in the sidebar.
2. The cursor becomes a crosshair and a hint appears.
3. Click the spot on the map — a blue dashed "New" marker appears and the
   editor slides in from the right.
4. Set the mount type, location notes, then click **Save**.
5. Once saved, the **Attached Signs** section appears — add signs to the
   location using the inline form.

The GPS button next to "Add location" drops a new location at your current
device position without needing to tap the map.

##### Interacting with markers

**Single click** a marker or sidebar row to open a read-only **info sheet**
showing the location's signs, status, mount type, notes, photo, and
coordinates. For Overseer+ users an **Edit** button in the info sheet
opens the full editor.

**Double-click** a marker to jump straight to the editor (Overseer+).

**Right-click** a marker for a context menu with **Edit** and **Delete**
(Overseer+).

**Hover** a traffic arrow marker to see a repeating **direction pulse** —
five ghost arrows flash tail-to-head in orange showing the direction of
travel.

Clicking empty map space deselects the active marker and dismisses all
overlays. **Escape** cascades: dismiss context menu → exit placement mode
→ deselect.

##### Editing a location *(Overseer+)*

Open the editor via double-click, the info sheet's Edit button, or the
right-click context menu. The editor has two sections:

**Location fields:**
- Coordinates (lat/lng) with an "Update to my location" GPS button
- Mount type (Pole / Cone / A-frame / Existing structure)
- A-frame bearing (shown only for a-frames — the compass direction the
  front face points toward; back = front + 180°)
- Marker color palette
- Location notes
- Photo section (Take Photo / Upload / Replace / Remove)

**Attached Signs:** a draggable list of all signs mounted on this location,
ordered top-to-bottom by stacking priority. Each attachment row shows:
- **Drag handle** (⋮⋮) — drag to reorder. The new order is saved
  automatically and the map marker updates to match.
- **Sign name + arrow** — the sign text and its per-attachment arrow direction.
- **Face badge** — "FRONT" or "BACK" (only shown for a-frame locations).
- **Status badge** — click to cycle through planned → installed → removed.
  Status changes are saved immediately.
- **× button** — remove the sign from this location (with confirmation).

Click **Add sign to this location** to expand an inline form:
- Sign template picker
- Arrow direction picker (per-attachment; defaults to the template's arrow)
- Face selector (shown only for a-frame mount types)

**Drag to reposition:** drag any marker directly on the map to move it.
All overlays (info sheets, context menus) are automatically hidden during
the drag so the marker is unobstructed. The new coordinates are saved
when you release.

**Delete** removes the location and all its attached signs.

##### View-only mode

Volunteers and Keymen can see all locations and their attached signs,
but the Add button, drag handles, status cycling, and Save/Delete buttons
are hidden.

##### Printable Map

Click the **printer icon** (🖨) in the sidebar header to open a
print-optimised view in a new tab.

The print page shows a WYSIWYG preview sized for letter-portrait paper
(7 in × 7 in map area). Five layer toggles in the toolbar control what
appears on the map:

- **Arrows** — traffic arrow chevrons and connector lines linking
  arrows to their sign locations
- **Expand** — placement detail level; OFF shows compact disc markers,
  ON shows full sign pills (or radial sign pills when Facing is active)
- **Facing** — placement style; OFF shows linear pill rows, ON shows
  radial chevrons indicating sign bearing direction
- **Count** — attachment count badges on compact markers
- **Placement ID** — P1/P2/… badges on compact markers

Count and Placement ID are auto-disabled when Expand or Facing is active.
Convention buildings are highlighted with the same colored polygon
outlines shown on the interactive map. A legend below the map shows
sign types, status dots, mount types, and location count.

Toolbar controls (Road / Hybrid toggle, status and template filters, fit
button) let you frame the view. Click **Print** to open the browser print
dialog — what you see on screen is what prints.

**Publishing:** Overseer+ users see a **Publish** button next to Print.
Clicking it generates a PDF snapshot of the current map view (with the
active filters) and uploads it to both SharePoint and the site's file
storage. Each publish **replaces** the previous one — the file is always
saved under the same name, so republishing updates the existing sign map
rather than creating a new dated copy alongside it. A green toast
confirms success with a direct SharePoint link. The published PDF
appears automatically on the **Maps** resource page for all volunteers
to download (synced from SharePoint into Blob Storage within 30 minutes,
or immediately via the Maps page's Sync Now button).

##### Legend

A slide-out **Legend** panel sits on the left edge of the map (click
the grip tab to open/close). It shows sign type icons (colored pills),
status dot colors, mount type icons, and a keyboard shortcut reference.

##### Geofencing — proximity tracking *(signs.manage)*

The floating GPS button in the bottom-right corner of the map toggles
continuous location tracking. When active:

- A **blue pulsing dot** shows your live position on the map.
- The map **auto-follows** your position. Panning or zooming manually
  pauses auto-follow for 5 seconds, then it resumes.
- When you come within **75 metres** of a placement, a **proximity bar**
  slides up from the bottom of the screen showing the sign preview,
  your current distance, a photo thumbnail, and one-tap status buttons.
- The **× dismiss button** hides the bar for that placement until you
  leave and re-enter its radius.
- Tap the GPS button again to **stop tracking**.

Geofencing requires the browser's geolocation permission.

##### Coming soon

- **Route visualization** — directed bearings per sign, road-traced
  paths between traffic arrows and sign locations.

---

## 2. My Account

Click your initials in the top-right corner and select **My Account**.

From here you can update your:
- **Contact info** — email, phone, SMS capability, WhatsApp ID, shift
  reminder texts, and *(3.11.0)* **Share my phone number with the volunteers
  on the shifts next to mine** (on by default). Turned off, the people
  working with, before and after you see your name but not your phone — on
  their schedules and in the 15-minute / end-of-shift texts. Leads and
  assistants always show their phone. *(3.11.1)* New volunteers also see this
  box (ticked) on the contact step of registration, and the Privacy Policy
  and Terms describe it.
- **Personal info** — date of birth, gender, stamina rating
- **Congregation info** — assigned congregation or visiting details
- **Spiritual info** — privileges (pioneer, elder, ministerial servant, etc.)
- **Additional notes** — anything else the parking team should know
- **Password** — via the Change Password panel inside the Contact section
- **My Availability** — define blackout windows (times you are unavailable)
  for each convention day. The interactive timeline shows all three convention
  days simultaneously. Drag handles to set a window, snap to session boundaries,
  and add an optional reason. The scheduler will avoid placing you in overlapping
  shifts.

You can also view your **Convention Invitations** — a read-only panel showing
all invitations sent to you for the current convention year, including your
RSVP response and the date you responded.

Click **Finalize Changes** after editing to save all sections at once.

### Getting old values back *(3.25.2)*

On My Account and Edit Volunteer:

- **CANCEL**, next to SAVE, puts a section back to what it showed before **EDIT**.
- **Was: …** appears under an email or phone number you've changed. **Put back**
  restores it.
- **Undo**, after **Finalize Changes**, saves the earlier values again. It works
  until you leave the page or open another volunteer.

Edit Volunteer also asks before saving an emptied email or phone number.

### Changing an email or phone number *(3.25.1)*

- **Your own email:** save the new one on My Account. We email it a link that works
  for 24 hours. Sign in, open the link and choose **Confirm**. Until then the old
  email stays in use.
- **An email someone else has** is always refused, for everyone.
- **A phone number someone else has** is refused on My Account and at sign-up. For
  the rare shared phone, anyone who can edit or create volunteers can add it: the
  page says whose number it is and asks before saving.
- **Editing someone's email for them** applies right away, so check it first.

### Signing in with Google *(3.25.0)*

Anyone can sign in with a Google account instead of a password: volunteers and
oversight. The sign-in and sign-up pages have a Google button.

- **Switch an account you have:** My Account → **Google Sign-In** → **Connect
  Google**. Any Google account works, even with a different address. The
  password keeps working until **Turn Off My Password**. **Forgot password?**
  can always set a new one.
- **First time from the sign-in page:** a Gmail or Google Workspace address that
  matches an account signs in right away. For any other address (Outlook,
  Yahoo), a link is emailed first. Open it and choose Google; that's needed
  only once.
- **"No Account Found":** they are registered with another email. They sign in
  with that one, then connect Google on My Account. **Sign Up with Google** is
  only for people who are new; it makes a second registration otherwise.
- **An account you made for someone:** the set-password page from their link has
  **Use Google instead of a password**.
- **Disconnect Google** emails them a link to set a password.
- The site emails a notice when Google is connected or a password is turned off.
- Google refuses to sign in inside some apps' built-in browsers. Open the site in
  Chrome, Safari or Edge instead, or use the password.
- For an oversight account, turn on Google's 2-Step Verification.
- The site has one sign-in with or without `www` in its address: either one opens
  the same page *(3.31.1)*.

---

## 3. Volunteer Management

### Notes Report *(Overseer+)*

**Path:** Tools → Volunteers → Notes Report, or
`/oversight/tools/notes-report`

Surfaces the free-text intake notes volunteers submit during registration and
provides a structured workflow for acknowledging, actioning, and resolving them.
Inbound SMS messages from volunteers are also surfaced here.

**Current year only.** The report (and the dashboard's Notes card) shows notes
written or changed, texts received and actions created since this convention
year started. Older ones stay saved but drop out of view, so each year starts
empty. There is no year picker on this page.

**Four tabs:**

**All** — every volunteer with a non-null intake note, plus texts; the tab
shows "N notes · M texts". Click any row to
open the detail modal. Opening a note records your read (per-overseer — each
overseer's first click is logged independently; re-reading updates the timestamp).
The modal shows the full note text, a read-by chip list, linked action items, and
a Dismiss button (visible when there are no active action items). Inbound SMS
messages also appear on this tab as separate cards when they arrive.

**Actionable** — action items from both intake notes and inbound SMS messages,
filtered to incomplete items only. Each card shows the volunteer name, note preview,
and a status badge: *Needs review* (null), *Solution found* (true), or *No solution*
(false). Completed items automatically drop off this tab. Click a card to open the
action detail modal where you can set the solution state, enter a solution description,
and mark it complete.

**Solutions Summary** — all action items where a solution has been identified,
grouped by completion state. Filter between All, Pending, and Completed. Mark
actions complete here via the action detail modal.

**Archived** — two sections: dismissed intake notes and resolved inbound SMS messages.
Dismissal is team-level (one overseer dismissing removes the note for everyone). A
note can only be dismissed when it has no active action items. Each dismissed card
shows who dismissed it and when — click **Restore** to return it to All Notes.
The report shows notes written or changed since this convention year started;
dismissing or restoring one doesn't change its year *(3.31.2)*.
Resolved SMS messages appear in the lower section with their AI category badge.

**Creating an action item:**
Open a note from All Notes, then click **Create Action Item**. The action detail
modal opens immediately for you to set the solution state and description.
Multiple action items can exist per volunteer. Use the action detail modal to:
- Set *Solution found* (Yes / No / Not possible / Reset to pending)
- Enter a solution description (shown when Yes is selected)
- Mark the action complete once the solution is implemented
- Delete the action if created in error

**Scheduler integration:**
Volunteer pool pills in the Scheduler show a `NOTE` amber badge when the
volunteer has an active, non-dismissed intake note. Right-click any such pill and
choose **View Note** to open a floating note panel without leaving the Scheduler.
The panel shows the note text, read-by list, action item statuses, a Create Action
button, and a link to the full Notes Report.

---

### Inbound SMS Messages *(Overseer+)*

When a volunteer sends a freeform reply to a Twilio SMS (anything other than
a standard check-in code), the message is automatically analyzed by AI and
routed to the Notes Report for oversight review.

**What happens:**
1. The AI summarizes the message, assigns a category (scheduling concern,
   availability, general inquiry, etc.), extracts action items, and suggests
   scheduling blackouts when relevant.
2. A **volunteer action** is created and appears in the **Actionable** tab.
3. Overseers receive an SMS + email notification.

**Resolving an SMS message:**
- Open the message card from **All Notes** to see the raw text, AI summary,
  category, and action items.
- When a message or note gives a date ("July 2"), AI goes by this year's
  convention days, so enter those in Timelines first *(3.33.0)*. A time ("at 200",
  "leave by 3") is filled in too, and that day's shifts decide between AM and PM.
  If it says **AM or PM?** or the end is blank, fill in the time in the
  Scheduler before you apply the blackout *(3.33.5)*.
- If the AI suggested blackout windows, use the **Scheduling Constraints**
  panel in the Scheduler to review and apply them.
- When all suggested actions are applied the message is **auto-resolved** and
  moves to the Archived tab. You can also manually mark it resolved using the
  **Resolve** button in the detail modal.

> **Note:** SMS replies that match a shift check-in code (≤8 characters)
> continue to be processed by the existing check-in pipeline and are not
> surfaced in the Notes Report.

---

### Edit Volunteer *(Overseer+)*

**Path:** Tools → Volunteers → Edit Volunteer

Search for a volunteer by name. Click their row to open their full profile,
which mirrors the My Account layout. You can edit any section and save
changes on their behalf.

The **Assignment & Positions** section (collapsed at top) lets you set their
crews: one box per active crew of your department (from Scheduler
Categories; Parking's are Lots & Garages, Signs, Security, Mobile Support,
Dropoff & Pickup and Desk). Needs **Assign crews** (`crews.assign`).
The volunteer sees their crews (named and coloured as in crew setup) on their
dashboard, My Account and My Schedule. It also lists their positions, read-only; change those on the
[Positions page](#positions-assistant-admin)'s People tab.

The **Convention Invitations** section (collapsed at bottom) shows all
current-year invitations for this volunteer. Use the Yes / No / Maybe /
Pending buttons to record a verbal RSVP — saves immediately without going
through Finalize. Clicking the active button a second time clears the
response back to Pending. Revoked invitations are shown read-only.

To let someone manage sign locations on the Sign Map without making them an
Overseer, give them the **Sign Placement** position (or the `signs.manage`
permission) on the Positions page. (Before 3.0 this was the "Manage sign
locations" toggle here.)

### Create Volunteer *(Overseer+)*

**Path:** Tools → Volunteers → Create Volunteer

Fill in name, email, phone, and congregation details. The system checks for
potential duplicates (matching email, phone, or name) before creating the
account and will surface any matches for review.

*(3.23.0)* There is no temporary password. Leave **Email them a link to set
their password** ticked and they get a link that works for 7 days. The message
after saving says whether it went out; if it didn't, or you unticked the box,
use [Send Reset Link](#send-reset-link-assistant-admin). They can be scheduled
before they've set a password.

### Positions *(Assistant Admin+)*

**Path:** Tools → Department → Positions

Who can do what in your department. Replaces Role Management and the
old permission matrix (3.0). Three tabs:

- **By position** — each position with every permission it holds, grouped by
  area, and how many people hold it. With `positions.manage` you can edit a
  position (name, description, permissions), add one, or retire one; retired
  positions are listed separately, and **Recent changes** shows the edit log.
- **By permission** — search a permission by name or key and see every
  position that holds it; the lowest of them is highlighted as the minimum.
- **People** (`positions.assign`) — pick a volunteer to see every permission,
  where it comes from (**From position**, or an **individual grant** with who,
  when and until when), and change it:
  - Give or remove positions, or tick a single permission to grant it to that
    person alone (its prerequisites are ticked too). A grant can end early,
    e.g. "Saturday only".
  - Unticking a permission that comes from a position is a **tier-down**: the
    person moves to the highest lower position without it and keeps the rest
    as individual grants. The editor shows what will happen before you save.
  - The summary of your changes and **Save changes** / **Undo all** stay in a
    bar at the bottom of the screen while you scroll the permissions; it turns
    blue when there's something to save. Leaving with unsaved changes asks
    first: links and the volunteer picker open a **Save / Discard / Stay**
    dialog (Stay points you back at the bar), and closing the tab or reloading
    gets the browser's own "Leave site?" prompt.
  - **History** shows every grant, removal and tier-down.

Rules the server enforces:
- Nobody can give a permission they don't hold themselves (convention admins
  can give anything); admin-level and convention-level permissions are marked.
- Changes apply on the person's next page load.
- Individual grants end with the convention year.
- Starting the next convention year resets everyone to the department's
  default position and removes individual grants, except what the convention
  admin ticks to keep; **Copy from last year**
  brings positions back, per person or for the whole department.

Volunteer Services staff and convention admins get a **department** picker to
work in any department.

### People & Departments *(Volunteer Services, convention admins)*

**Path:** Tools → Convention-Wide → People & Departments

A read-only directory of everyone on the site and their memberships: for each
department, their positions, whether they're active this year, and their
Decently status (approved, exported, not approved). Search by name, or filter
to one department or to people in no department. Needs
`departments.viewAllPeople`.

### Volunteer Account Oversight *(Assistant Admin+)*

**Path:** Tools → Volunteers → Edit Volunteer (oversight tab)

Filter the volunteer dropdown by **Active / Inactive**, **Male / Female**, or registration status. Filters combine — e.g. Active + Female shows only active female volunteers.

- **Deactivate** — marks a volunteer as inactive for the current year.
  All saved scheduler slot assignments for that volunteer are automatically
  purged on deactivation so they cannot silently re-occupy filled positions
  if reactivated later
- **Mark not approved for parking** (in the **Status** section) — for someone
  Decently approves who doesn't meet parking's standard. They stay inactive
  for the current convention year even if a later Decently import approves
  them or they reply Yes to a recruitment campaign, and they are left off
  the Decently export. A red notice shows who marked them and when.
  **Clear — leave inactive** removes the mark without activating them.
  Turning **Active** back on asks you to confirm (**Reactivate anyway**) and
  clears the mark. The mark applies to one year only; it does not carry into
  the next convention year
- **Delete** — soft-deletes the account (preserves data, removes from active lists)
- **Reinstate** — restores a deleted volunteer to their previous status

### SMS Management *(Assistant Admin+)*

**Path:** Tools → Messages → SMS Management, or Tools → Volunteers → Edit Volunteer → SMS tab

View and manage volunteer SMS opt-in and opt-out status. The tab loads lazily
when first activated and can also be reached directly via `/editVolunteer?tab=sms`.

#### Status values
- **Opted In** — volunteer has consented to receive SMS (via RSVP, admin toggle, or UNSTOP reply)
- **Opted Out** — volunteer replied STOP to a Twilio message, or was manually opted out
- **Never** — volunteer has never opted in

#### Filters
Use the **All / Opted In / Opted Out / Never** buttons to narrow the list.
The search box filters by name in real time.

#### Manual toggle
- **Opt Out** — immediately stops SMS delivery to this volunteer (mirrors Twilio STOP)
- **Re-opt In** — restores SMS delivery with source recorded as `admin`

> **Note:** The alert scheduler hard-blocks SMS sends to opted-out volunteers
> regardless of this setting — opt-out is always respected at send time.

---

### Contact Directory *(Keyman+)*

**Path:** Tools → Volunteers → Contact Directory, or
`/oversight/tools/contacts`

A simple lookup table of email and phone number for every volunteer with a
completed registration — useful for reaching someone directly without going
through Campaign Center or the Scheduler.

- **Columns:** Name, Email, Phone, Position. Click any column header to sort;
  click again to reverse the direction.
- **Search** filters across name, email, and phone as you type — no server
  round-trip, since the full list is loaded once on page load.
- Email addresses are `mailto:` links and phone numbers are `tel:` links, so
  tapping either opens your device's mail or phone app directly.
- **Print** — Overseer+ only. Keyman can view and search on-screen but not
  print or export the list.

---

## 4. Communications

### Campaign Center *(Overseer+)*

**Path:** Tools → Messages → Campaign Center

The primary tool for sending invitations, reminders and announcements to
volunteers by email and text. A campaign is sent in five steps, top to bottom:

1. **What are you sending?**
   - **New invitation** — asks people to reply.
   - **Add people** — sends an existing campaign to more people.
   - **Reminder** — re-sends a campaign to people who haven't answered.
   - **Follow-up** — a new message linked to a campaign.
   - **Announcement** — no reply needed.

   Add people, Reminder and Follow-up open once a campaign has been sent;
   pick the campaign, and its saved subject and message fill in.

   **Start from a past campaign…** (New invitation and Announcement) copies
   an earlier campaign — this year's or any past year's — into a new draft:
   its name (with the year updated, e.g. "2026 Recruitment" → "2027
   Recruitment"), message, answer settings and **Recruitment campaign** box.
   The respond-by date is left blank, and a campaign from another year
   leaves its event behind (pick this year's in step 2). Nobody is ticked
   and nothing is sent; the note that appears offers **Select the same
   people**, which ticks everyone the old campaign went to who can still be
   messaged. The tracker's copy button opens the same draft.
2. **Which event?** *(optional)* — the convention day and shift the
   campaign is about. Only shifts marked "invitable" in Timelines appear.
3. **Who gets it?** — tick volunteers. Filter by **Active**, **Gender**,
   **Position** and **Crew**, and search by name; filters combine, and
   ticks are kept when filters change. People who haven't agreed to texts
   show **Texts off** and get the email only.

   Once a convention year has been closed, each name also shows that
   year's **recruitment reply** — Yes, Maybe, No, Other, No reply, or
   **New** if they weren't in the department then — and a **"2026 reply"**
   filter (named for the year) narrows the list to one answer. "Everyone
   who said Maybe last year" is that filter plus **Select all visible**.
   The reply comes from the snapshot taken when the year was closed (their
   latest reply to a recruitment campaign, or to any campaign that asked
   for a reply if none was flagged).

   **Paste a list** *(3.35.0)* adds people from a list instead: paste them,
   one on each line, and press **Check names**. It reads the Scheduler's
   **Copy Crew List** and **Copy names**, "Last, First", and lines with a
   phone number or email. Nobody is added until you press **Add**:
   - **Choose one** — more than one person has the name, only a similar name
     was found, or the name and phone belong to different people. Pick the
     person, look for someone else, or skip the line.
   - **Not found** — nobody on this page fits. Look them up by hand, or leave
     them out. They may not have finished registering, or may not be in the
     department.
   - **Found** — certain matches, ticked. Untick anyone who shouldn't get it.

   **Copy the lines left out** copies the rest, to follow up on. The people
   are added to anyone already selected, even if the filters hide them. The
   button isn't shown for a Reminder, which goes to the people who haven't
   answered.

   From the Scheduler there is nothing to copy: **Message these people** or
   **Message this crew** *(3.36.0)* in its right-click menus opens this page
   on Announcement with them selected.
4. **Message** — subject and body with a live preview and the number of
   SMS segments. Merge fields: `{{firstName}}`, `{{lastName}}`, and
   `{{rsvpLink}}` (the person's own answer link; required when a reply is
   needed). **Send by** email, text or both. Set **Respond by** for a
   deadline (see [Answering invitations](#answering-invitations)).
5. **Review and send** — check the summary and send. If someone ticked
   already has an unanswered invitation for this event, a dialog asks
   whether to send again.

After sending, the **Send Results** card lists who got it, who was skipped and
why, and who had email only. Below the counts, **delivery fills in live** for
about two minutes: texts delivered, pending or not delivered (with the
reason), and emails sent or failed. Every send also appears in the
[Invitation Tracker](#invitation-tracker-overseer).

Texts only go to people who have agreed to texts; nobody else is texted,
whatever is ticked.

#### Response Configuration

When **Response needed** is checked, a response config builder appears below it.
Choose one of three types:

- **Standard** — use any combination of Yes, No, and Maybe. All three are
  checked by default. Uncheck any you don't want to offer.
- **Custom** — enter your own response labels, one per line (e.g. "Friday Only",
  "Saturday Only", "All Three Days"). Volunteers see buttons for each option.
- **Poll** — enter a question and options (one per line). The question replaces
  the default "Will you be volunteering..." prompt on the RSVP page.

Any type can also enable **Allow "Other" with free-text input** — adds an
"Other" button that, when clicked, reveals a text field. The volunteer's typed
answer is stored and visible in the Invitation Tracker response column.

If you leave response config at its default (all three standard options, no
Other), no config is stored — existing RSVP links and tracker display are
fully unaffected.

#### Recruitment campaigns

Check **Recruitment campaign** (under **Response needed**) when the campaign
asks volunteers whether they'll serve this year. The box is only available
when **Response needed** is on.

*(3.20.0)* Until the year has a recruitment campaign, pressing **Send** on a
new invitation that asks for a reply without this box ticked asks **Is this
your <year> recruitment?** — **Yes, mark as recruitment** ticks the box and
sends, **No, a regular invitation** sends it as it is (and doesn't ask again
until the page is reloaded), **Cancel** sends nothing. The wording is the
**Is this your recruitment?** message on Department Settings → Messaging.

- A **Yes** or **Maybe** reply puts the volunteer on this year's
  [Decently export](#8-decently-sync). A **No** keeps them off it.
- A **Maybe** is not activated after Decently approves them — they stay off
  scheduling lists until they reply **Yes**.
- A **Yes** from a volunteer Decently has already approved makes them active
  automatically.

Every volunteer goes through Decently again each year, so send a recruitment
campaign to everyone you want back — including those who served last year.
The flag can also be turned on or off later from the Invitation Tracker's
**Edit campaign** modal.

#### Templates

Save and reuse message templates via the Templates panel. Templates can
include merge fields and are available across all campaigns.

---

### Invitation Tracker *(Overseer+)*

**Path:** Tools → Messages → Invitation Tracker

Every campaign this year, one card per message. A campaign and its
follow-ups share one card.

**Filters:** campaign, convention day, response, gender, show revoked, and a
name search. The stat cards (Total Sent, Yes, No, Maybe, Pending, Revoked)
count people, not invitations: someone in both a campaign and its follow-up
counts once, under their most definite answer.

**Each card** shows the response bar and the campaign's actions:
- **Remind pending** — opens the Campaign Center as a Reminder with everyone
  who hasn't answered already ticked. Only for campaigns that need a reply.
- **Add people** — opens the Campaign Center to send the same campaign to
  more people.
- **Use as new draft** (copy icon) — opens the Campaign Center with a new
  campaign filled in from this one (see *Start from a past campaign* above).
- **Edit** — rename the campaign, change its saved message (affects future
  sends only), its Respond-by date, parent campaign, **Response needed** or
  **Recruitment campaign**, or deactivate it.

**Opening a card** shows two lists:
- **Sends** — every time the campaign went out, oldest first: the original,
  people added later, each reminder and each follow-up, with the message
  exactly as sent, who got it, and text and email delivery (Delivered,
  Pending, Not delivered with the reason, or Sent (not tracked) for older
  sends).
- **People** — one row per person with their answer ("Changed from X · date ·
  via link/text/oversight" when they changed it) and:
  - **Remind** (bell) — for someone who hasn't answered: opens the Campaign
    Center as a Reminder with only that person ticked.
  - **Set answer** — record an answer someone gave another way (in person,
    by phone). Nobody is messaged. Revoked invitations must be reinstated
    first.
  - **Revoke** / **Reinstate** — cancel an invitation (their link then says
    it's no longer active) or restore it.

Edit Volunteer's **Convention Invitations** panel offers the same Set answer
for one person across this year's campaigns.

### Answering invitations

How volunteers' answers are taken (3.0):

- **On the answer page** (the `{{rsvpLink}}` link): a first answer is always
  taken; after the Respond-by date it is marked late. They can change their
  answer until the Respond-by date, or with none until the event day, or
  always if the campaign has no event. After a Yes the page shows what
  happens next.
- **By text:** a reply of **1**, **2** or **3** (Yes, No, Maybe) answers the
  **newest** invitation texted to them in the last 7 days, if they haven't
  answered it yet. If it's already answered, the reply says so and gives the
  link; answers are only changed with the link. If another invitation is
  still waiting, it is sent again so the next number answers it.
- *(3.16.4)* **One answer page at a time.** If the answer was changed
  somewhere else (another tab, window or device) after a page was opened,
  answering from the older page doesn't overwrite it: the page shows the
  answer as it is now with a note (custom message **Answer changed in
  another window**, group *Invitation page*), and they can choose again.
  Going **Back** to an answer page loads it fresh.
- STOP, START, UNSTOP and HELP are handled by the site.
- Any change of answer alerts the department's incoming-text recipients by
  text and email.
- *(3.14.0)* **Standard accounts must upgrade.** While Standard accounts are
  off ([System Variables → Accounts](#accounts-3140)), someone with a
  Standard account (no password) who answers **Yes** or **Maybe** is taken
  straight to a **Finish Your Account** page to set a password. Their answer
  is saved first, so nothing is lost if they stop there; the invitation page
  then shows **Set my password** until they do. A **No** asks for nothing.
  2026 volunteers with Standard accounts are invited as usual.
- *(3.14.0)* A **Yes** also sends this year's
  [phone-sharing message](#phone-sharing-message-3140), if they haven't had
  it.

### Shift Alerts *(Overseer+)*

**Path:** Tools → Messages → Shift Alerts

Automatic text reminders to scheduled volunteers. Reminders only go to people
who have agreed to texts and have shift reminders switched on in My Account.

**Schedules tab.** Each schedule has a name and a category:
- **Next Day** — shifts the day after the fire date.
- **Same Day** — shifts on the fire date.
- **All Upcoming** — one message listing every shift from the fire date on.
- **T-15 Rolling** — fires automatically 15 minutes before each shift; no
  fire date or time.

Burst schedules (the first three) fire once at their **fire date and time**,
entered in **convention time**, like shift times. Limit a schedule to some
crews (your department's active crews) or leave all unchecked; **Include volunteers with no
department set** is on by default. Leave the message blank for the
category's default text, or write your own with the placeholders shown (the
preview updates as you type). *(3.4.0)* **{role}** adds "as Keyman" for a
lead or assistant (and for a member where the location has more than one
member role), **{roleName}** is the role's name, **{duty}** adds the duty set
in the Scheduler, and **{leads}** lists the location's lead(s) with phone
(T-15 only). The default texts use {role}; the T-15 default also adds
{duty} and {leads}.

*(3.9.0)* **Shifts that start close together share one T-15 text.** When a
volunteer's shift is 15 minutes away, any of their other shifts starting
within the department's window (Department Settings → **Combine 15-minute
reminders**, 30 minutes unless changed) go in the same text, so they get
one text instead of two a few minutes apart. Each shift is listed with its
time, crew, role, code, duty, leads and meet-up. The volunteer replies each
shift's code when they arrive there — each code checks in only its own
shift. Meetings always get their own text. One shift on its own gets the
usual text.

On each card: **Next Alert Preview** (exactly who and which shifts the next
send reaches), **Send Now** (fires a burst schedule now; nobody already
alerted for that send gets a second text), **Deactivate** / **Reactivate**,
and **Delete** (deactivated schedules only; removes their log too).

*(3.10.0)* A **T-15 Rolling** schedule has no message box: the 15-minute
text's wording is on Department Settings → **Messaging** and per crew on
[Crew Messages](#crew-messages). End-of-shift reminders, meet-up points and
neighbouring shifts' contacts in texts are set per crew on
[Crews](#crews-assistant-admin) → Texts and schedules.

**Send Log tab.** Every text sent, filterable by status and schedule.
End-of-shift texts show as **Shift end** *(3.10.0)*.
**Status** says whether it was sent; **Delivery** is what the carrier
reported: Delivered, Pending, or Not delivered with the reason.

---

### Send Reset Link *(Assistant Admin+)*

**Path:** Tools → Volunteers → Send Reset Link

Send a password reset or account completion link to a volunteer via email
or SMS. Two tabs:

- **Draft** — volunteers who haven't completed registration. Sends a resume link.
- **Registered** — completed volunteers who need a password reset.

Each channel (email/SMS) enforces a 24-hour cooldown per volunteer to prevent
accidental spam. The cooldown countdown is shown on each row.

*(3.23.0)* Links work for 7 days after they were last sent, and stop working
once used. Changing someone's email or phone number cancels the link they were
sent, so send a new one after correcting a wrong address. An old link opens a
page with a button to get a new one.

If someone says their **temporary password** no longer works, that's expected:
signing in with one emails them a link to set their own. If they can't get
that email, check the address on their account and send a link by text.

---

## 5. Scheduling

### Timelines *(Overseer+)*

**Path:** Tools → Scheduling → Timelines

Manage the convention schedule hierarchy: **Days → Sessions → Shifts**.

#### Convention Days

Click **+ Add Day** to create a new convention day. Each day has a label
(e.g. "Day 1"), date, and program start/end times.

Days created when a new convention year starts (see
[Convention Years](#convention-years-convention-admins)) have their dates but
no program times — set the times here. This is also where you correct a date
picked by mistake.

The **Copy Day** button duplicates an entire day including all its sessions,
shifts, and schedule assignments — useful for setting up similar days quickly.
It can copy into a different year: schedule assignments are matched to that
year's locations by type and name, and shift SMS codes are kept.

**Delete** (in a day's edit form) removes the day with all its sessions,
shifts, schedule assignments and seats, alert history, attendance,
invitations, Schedule Analysis findings, volunteers' blackouts for that day
and its publish history. Campaigns sent for the day or its shifts are kept
(no longer linked to it). A day that has **parking counts** can't be
deleted — the form says how many; remove the counts first. Deleting a
session or a shift clears what's under it the same way. *(3.8.2; before,
a day with Schedule Analysis findings couldn't be deleted.)*

Choosing an earlier year in the year picker shows that year read-only — see
[Viewing a past year](#viewing-a-past-year).

#### Sessions

The page opens with just the convention days. **Manage Sessions & Shifts** on
a day jumps down to that day's sessions, shown as collapsed panels; opening
one closes any other that is open. After you save an edit, the session you
were working in reopens. Each session has a label (e.g. "Morning"), order,
and start/end time. Sessions group shifts for display purposes.

#### Shifts

Expand a session to manage its shifts. Each shift has:
- **Parking Meeting toggle** — marks the shift as a crew-agnostic meeting (e.g.
  a 6:15 AM keyman briefing). Meeting shifts have no department, appear in a
  dedicated "Meetings" column in the Scheduler, and use the `MT` SMS code prefix.
  Toggling this on hides the department selector.
- **Label** — display name for the shift
- **Start / End time** — use the native time picker (AM/PM) to avoid ambiguity.
  The end must be after the start *(3.5.0)*; a shift can't run past midnight
  (split it into two).
- **Scheduler Dept** — which crew column the shift occupies in the Scheduler grid.
  Hidden when the Parking Meeting toggle is on.
- **Schedule Assignments** — locations attached to this shift. *(3.4.0)*
  Each location lists its **seats by crew role** (the shift's crew's roles —
  see [Crew roles](#crew-roles-340)) with a **Min**, **Target** and **Max**
  per role, e.g. Keyman 1/1/1, Keyman Asst 1/1/1, Volunteer 2/4/6. The
  Scheduler draws Max seats of each role and colours them (pink = below Min,
  blue = up to Target, grey = up to Max). A new location starts with each
  role's default count. Meeting shifts have no schedule assignments. *(The
  shift's Keyman / KM Asst switches and the location's single Min / Target /
  Max were replaced by these in 3.4.0, and removed from the database in
  3.8.2.)*
  - The shift card sums them up per role, e.g. "K 1 · KA 1 · V 2/4/6".
  - **Lowering a role's Max, or removing a role, can leave people in the
    Scheduler without a seat.** They move to an empty seat of the same role,
    then to an empty member seat that needs nothing; otherwise they go back
    to the Scheduler pool. Before that happens, the form lists who would go
    back to the pool — press **Save** again to go ahead, or **Cancel**.
  - **Copy Day** copies each location's roles and numbers.
- **Invitable toggle** — the envelope button marks a shift as available for
  invitations in the Messaging Center. Yellow = invitable.
- **Allow double booking** — lets people on this shift also be placed in
  overlapping shifts of the crews you tick in the list that appears (your
  department's crews; the shift's own crew is greyed out). It works both
  ways: if either of two overlapping shifts allows the other's crew, the
  Scheduler offers **Place Anyway**. Off by default — no overlaps are
  allowed until you turn it on. If a crew is missing, **Manage crews** opens
  the Crews page in a new tab. Hidden for meetings.
- **Allow overlapping shifts of the same crew** — the same, for two
  overlapping shifts of this shift's own crew (e.g. Security coverage).
- Shift cards show a **May overlap:** line with a coloured chip per crew
  ("Same crew" for the switch above).

All six forms (Event Type, Convention Day, Copy Day, Session, Shift, Assign
Location) open as Bootstrap modals. The Delete button sits on the far left
of the modal footer, separated from Save and Cancel, to prevent accidental
deletion.

---

### Rendezvous Points *(Keyman+)*

**Path:** Tools → Scheduling → Rendezvous Points

A rendezvous point tells volunteers exactly where to meet for a specific shift
at a specific location — description, address, floor number, GPS coordinates,
and an optional photo.

#### Who can do what

| Action | Permission (default positions) |
|---|---|
| View rendezvous details | `schedules.view` (every volunteer) |
| Create, edit, apply to other shifts, delete; upload or clear the photo | `rendezvous.manage` (Keyman+) |

#### Landing page

The landing page shows an accordion of convention days. Expand a day to see
every crew shift + location of that day, whether or not it has a rendezvous
point yet, so points can be set up before anyone is scheduled. Click any card
to open the editor panel. Filter by department, or by **No meet-up point yet**
/ **Has a meet-up point**. Each day shows a badge such as **3/12** (points set
of all shifts), yellow while any are missing.

A green dot means a rendezvous point is set; grey means none exists yet. A
shift with no location can't have a point: give the shift a location in
Timelines first (the page notes which shifts that applies to).

#### Editor panel

The editor panel appears as a floating card and is used on the landing page,
the Scheduler (right-click a placed volunteer, a shift block or its drop zone
→ **Add / View / edit meet-up point**), and the Timelines page
(click the map-pin icon on an assignment badge — blue means a rendezvous
point is set for that shift, grey means none exists yet). It shows:

- **Description** — free text describing the meeting spot
- **Address** — optional street address
- **Floor** — flexible label (e.g. "B1", "G", "2nd")
- **Latitude / Longitude** — enter manually or tap **GPS** to capture your
  phone's current location
- **Photo** — upload an image (camera-capable on mobile). A picked photo is
  previewed before saving, and the saved one is shown whole (click for full
  size). The photo is processed and stored in the site's file storage.

The panel closes after a new point is saved. When a save sends an update
alert (see Time guard), the panel follows delivery for up to two minutes and
shows how many were delivered and who it missed.

#### Apply to Other Shifts *(Keyman+)*

If the same physical meeting spot applies to more than one shift at a
location — a common case, since a location's entrance doesn't usually move
between shifts — open an existing rendezvous point and click **Apply to
Other Shifts**. This shows every other shift assignment at that same
location, across any shift type or day, with a checkbox for each. Rows that
already have their own rendezvous point are flagged **already set**; select
them anyway to overwrite, or leave them unchecked to skip.

Applying copies the description, address, floor, and GPS coordinates to
every shift you selected. **Photos are never copied** — each location's
photo has to be added individually, since clearing a photo on one rendezvous
point would otherwise delete the image out from under every other point
sharing it.

#### Time guard

Editing is unrestricted when a shift starts in more than 15 minutes. Within
the ±15-minute window around shift start, saving prompts a confirmation:

> *"This shift starts in X minutes. Saving will send an update alert to
> all N assigned volunteers. Continue?"*

If confirmed, an ad-hoc SMS is sent to every SMS-eligible volunteer assigned
to that shift + location. After 15 minutes into a shift, editing is locked.

#### SMS integration

Rendezvous details are automatically appended to T-15 shift alert messages,
and every change notice ends with **Details: <link>** to a lightweight page
that shows the full info and photo without requiring login. Phones that
preview links show the photo in the message itself (not guaranteed: some
phones ask before loading previews from unknown senders).

---

### Scheduler *(Overseer+)*

**Path:** Tools → Scheduling → Scheduler

A drag-and-drop interface for assigning volunteers to shift slots across a
convention day.

#### Setup prerequisites

Before the Scheduler can display a grid, each shift in Timelines must have
a **Scheduler Dept** selected from the category dropdown in the shift form.
Shifts without a category (i.e. meeting shifts with **Parking Meeting**
toggled on) are shown in the dedicated Meetings column rather than a crew
column. All other shifts without a category are excluded from the grid.

Schedule assignments on those shifts should also have **Min** and **Max**
set alongside the Target (volunteer need) in Timelines so the slot
color-coding renders correctly.

#### Using the Scheduler

1. Select a **Convention Day** from the sidebar picker. If today falls within the
   convention, the current day is selected automatically when the page loads.
   The schedule grid loads automatically — rows at 15-minute resolution,
   columns organised by department. Departments with multiple locations
   (e.g. Security at MVP Garage and OGS Parking Garage) display one
   sub-column per location under a shared department header.
2. The **Volunteer Pool** in the sidebar lists all active registered volunteers.
   - Filter by **Position** to show the holders of one of your department's
     positions, or people with **No position**.
   - Filter by **Crew** to show only the people on one of your department's
     crews, or **No crew**. Each pill carries a badge per crew the person is
     on, in the crew's colour with its short label.
   - Filter by **Gender** to narrow to Male or Female volunteers.
   - **Sort** by last name, **Responsibility** (highest position first) or
     crew (crew order). Filters and the day are remembered per browser tab.
   - Click **Filters and sort** *(3.36.0)* to hide the filters and leave more
     room for the names, or to bring them back. They keep working while hidden,
     and a badge on the button says how many are on. On a short window the
     whole sidebar scrolls, and the names keep a scroll bar of their own.
   - Pills of people in a position above Volunteer carry a small position badge
     showing their highest operational position (hover it to see every position
     they hold).
   - Admin and Assistant Admin are administrative positions, so the Scheduler
     ignores them for the badge and the **Responsibility** sort: someone who is
     both Overseer and Admin shows and sorts as Overseer. The **Position** filter
     still finds them under every position they hold.
3. **Drag** a name pill from the pool onto any highlighted drop zone in the grid.
   - Seats are grouped by **crew role** *(3.4.0)*, leads first, each marked
     with the role's short label (e.g. **K**, **KA**) and colour. Within a
     role, seats are colour-coded: pink = required (below the role's Min),
     blue = ideal (up to Target), grey = extra (up to Max). The numbers are set
     per location in Timelines.
   - **Role requirements (3.4.0).** Dropping someone on a role they don't
     qualify for (e.g. Keyman, which needs *Lead shifts*) opens a box that
     names the requirement. Choose **Return to Pool**, **Place as** a lower
     role at that location (when it has an empty seat), or — if you hold
     **Assign positions** (`positions.assign`) — **Give *Name* the *Position***
     position, which places them in one step. There is no Place Anyway, and the
     server checks the same thing.
   - **Right-click a placed name** for **Move to** another role at the same
     location and **Set Duty** — a short note for that person (e.g. "East
     gate") shown on their schedule, texts and the Schedule Report. Duties
     stay with the person through moves and undo / redo.
   - Names read **Last, First** and sort by last name.
   - **Crews (3.3.0).** Dropping someone on a shift of a crew they aren't on
     opens the **Not on this crew** box: "*Name* isn't on the *Crew* crew."
     **Return to Pool** takes the drop back. If you hold **Assign crews**
     (`crews.assign`), **Add *Name* to *Crew*** puts them on the crew and
     places them in one step; undoing the placement later removes the seat
     only — they stay on the crew. There is no Place Anyway. The server
     checks the same thing, so a stale page can't place someone off-crew.
     This covers every crew, Desk included (before 3.3.0 the zone simply
     didn't light up, and Desk wasn't checked at all).
   - If the server can't save a placement — the slot no longer exists, someone
     else just took it, or the person is already on that location — the pill
     comes back off the grid and a **Not placed** box says why. Reload the
     Scheduler if someone else is scheduling at the same time.
   - **Aiming (3.5.0):** a seat takes the drop when your **mouse pointer** is
     over it, and the seat that will take it lights up blue and grows a little.
     Over the grid the dragged name shrinks to a round chip with the person's
     initials (full name in a label underneath), so it doesn't cover the seats.
   - **Auto-routing:** dropping a pill on an occupied seat places the person in
     the next empty seat of the same role at that location — that seat lights
     up while you hover. If that role has no empty seat, the drop is rejected.
   - **Short shifts:** shift blocks that are too short to display all their drop
     zones show a gradient fade at the bottom. Hover over the block for about one
     second and it expands to reveal the full set of slots. Moving the mouse away
     collapses it back.
4. **Return** a pill to the pool by dragging it back onto the sidebar pool area.
   The slot assignment is deleted from the database immediately.
5. Assignments **persist across sessions** — selecting a day reloads any
   previously saved work automatically.

#### Undo / Redo

Every assignment and unassignment can be reversed:

- **Undo** button (or Ctrl+Z) — reverses the last action, mirroring the change
  in the database.
- **Redo** button (or Ctrl+Y / Ctrl+Shift+Z) — re-applies the last undone action.
- History clears automatically when a different convention day is selected.

### Schedule Report *(Overseer+)*

**Path:** Tools → Scheduling → Scheduler Report, or the Report icon in the Scheduler's
sidebar header

A printable per-department schedule report for one convention day. The
**Report** icon in the scheduler's sidebar header (next to Conflict Grid and
Crew Assignments) opens the report in a new tab — no day needs to be selected
in the Scheduler first; the report defaults to today's convention day (or the
first schedulable day) and has its own day picker.

**Layout:**
- Departments appear in alphabetical order, each as its own section, with a
  page break between departments when printed.
- Within each department, shifts appear in time order (earliest first). Each
  location is a column card listing its **leaders** first (lead roles in
  blue, assistant roles in teal, with phone numbers), then everyone else by
  role and last name. A badge shows each person's role (members only where
  the location has more than one member role), and a line under the name
  shows any **duty** set in the Scheduler.
- The **Day** picker in the toolbar switches days without leaving the page.

**Overlaps:** a person who is also on an overlapping shift that day gets a
line under their name — "Double booked — also Signs · Morning at Signs
Install/Remove (5:30 AM – 6:30 AM)" when the shifts allow it, or
"Conflict — also …" when they don't — and each shift header shows how many
of its people are double booked. The same report is what Publish uploads,
so the published PDF shows them too. When you publish, each person's text
and email marks the overlapping shifts ("6:45 AM Ingress (overlaps Signs ·
Morning)") and adds: "Please see overseer(s) to coordinate between
conflicting shifts."

**Printing / Downloading:**
Click **Print / Save PDF** to open the browser print dialog. Choose
*Save as PDF* in the destination to download a PDF version. The report
hides all browser chrome and navigation when printed.

**Publishing (Assistant Admin+, `scheduler.publish`):**
Click **Publish** (beside **Report** in the scheduler's day bar, or in the
report toolbar) to open the publish modal; it shows locked without the
permission. The same modal is used in both places and supports publishing
one or more convention days in a single batched operation.

*Step 1 — configure:*
- **Days to publish.** Each schedulable convention day appears as a checkbox
  with its last-publish summary. The current day is pre-checked.
- **Notification mode.** *Alert All* notifies every scheduled volunteer plus
  everyone who receives publish notices (Overseer+ by default).
  *Differential* notifies those plus all keymen/assistant keymen always,
  plus only volunteers whose crew, shift time, or scheduled presence changed
  since the last publish. Volunteers who were removed from the schedule
  receive a "no longer scheduled" notice.
- **Dry run.** Builds the PDF and uploads nothing, so nothing real changes;
  **View PDF** opens it from memory. Use this to check the layout.
- **Only people who can publish.** Notifications go only to people who can
  publish; nothing goes to SharePoint and no publish is recorded. Useful for
  early drafts and dress rehearsals. Mutually exclusive with Dry run.

*Step 2 — confirm recipients:*
Clicking **Preview** does *not* publish or notify anyone. The modal switches
to a scrollable list of every recipient who would receive a message (name +
email/SMS icons), with the total count at the top. **Back** returns to step 1
for adjustments; **Confirm & Send** starts the real publish. This safety net
prevents accidentally paging the entire team.

The publish runs in the background (one at a time per department), so the
modal can be left open while it works. Texts go only to people who have
agreed to texts. The PDF is uploaded to the department's own SharePoint
folder (**Schedules/<department name>** inside the year's folder) under an
unguessable name. When it finishes, the modal shows a **delivery report**
that fills in as texts are delivered.

Across multi-day selections, each volunteer receives exactly **one email and
one SMS** covering all selected days, not one message per day.

Notification links open the PDF directly through the app — no Microsoft
sign-in required — and the published PDF appears automatically on the
**Schedules** resource page for all volunteers.

---

### Right-click context menu

Right-clicking any **volunteer name pill** opens a context-sensitive menu (see
below). Right-clicking a **shift block** (not on a name) opens a shift menu:

- **View / Edit Rendezvous** — if a rendezvous point is already set for this
  shift + location, opens the editor panel with the current data.
- **Set Rendezvous** — if no rendezvous exists yet, opens the editor panel in
  create mode (needs `rendezvous.manage`; Keyman+).
- **Edit Shift in Timelines** / **Edit Seats in Timelines** *(3.6.0; needs
  `shifts.manage`)* — opens Timelines in a new tab at this day, with the
  shift's session open, the shift highlighted and its form (or the
  location's seats form) already open.
- **<Crew> Roles** *(3.6.0; needs `eventTypes.manage`)* — opens the Crews page
  with this crew's Roles box open.
- **Copy Crew List (N)** *(3.6.0)* — copies everyone placed on this location,
  one line per person with their role, name and phone number (e.g.
  "K — Sam Smith — 518-555-0142"), leads first — ready to paste into a
  group text, an email to the lead or a sign-in sheet.
- **Message this crew (N)…** *(3.36.0; needs `campaigns.send`)* — opens
  Campaign Center in a new tab with everyone placed on this location already
  selected. See "Message these people" under picking several people.

The rendezvous data is preloaded when you select a convention day, so the menu
knows instantly whether an RV exists.

Right-clicking a **crew column header** *(3.6.0)* opens a crew menu: **Crew
Roles**, **Who Is on This Crew** (Crew Assignments filtered to the crew;
needs `crews.assign`), **Shift Alerts**, and **Hide This Column** (the same as
clicking its button in the column bar). Links open in a new tab and only show
when you have the permission the page needs.

**Prompts** *(3.6.0)*:
- When the last Schedule Analysis has open findings for the day, the day
  banner says **N findings from the last analysis** — click it to open the
  Conflict Grid, where each finding has a **Fix** button.
- Filtering the pool to a crew nobody is on says so, with a link to add
  people in Crew Assignments.
- A day with no crew shifts links to that day in Timelines.

Right-clicking any volunteer name pill opens a context-sensitive menu.

**When right-clicking a pill inside a shift slot:**
- **Remove from Slot** (red) — immediately unassigns the volunteer and
  records the deletion in the undo stack.
- All pool actions below also appear.

**When right-clicking a pill in the pool (or in a slot):**
- **View / Edit Volunteer** — opens this volunteer's edit page in a new tab
  (3.6.0: it used to open the volunteer search).
- **Open Their Schedule** *(3.6.0)* — their Volunteer Schedule, in a new tab.
- **Text Their Schedule… / Email Their Schedule…** *(3.6.0; needs
  `schedules.sendToVolunteer`)* — sends them their schedule after you confirm;
  shown only when they have a phone number / email address. (Replaces the
  greyed-out "Message Volunteer".)
- **View Note** — appears only when the volunteer has an active intake note
  (amber `NOTE` badge on their pill). Opens a floating note panel showing
  note text, reads, action statuses, a Create Action button, and a link to
  the full Notes Report.
- **Today's Assignments (N)** — opens a floating panel showing every shift
  the volunteer is currently placed in, grouped by department with times.
  The panel stays open until you click × or press Escape.
- **Highlight on Grid** — outlines the volunteer's pills and every shift
  block they occupy, scrolls them into view and spotlights their earliest
  shift *(3.12.1: the same highlight as Schedule Analysis' Fix links)*.
- **Copy Name** — copies the volunteer's display name to the clipboard.
- **Scheduling Constraints (N)** — appears when the volunteer has AI-suggested
  scheduling blackouts pending oversight review (sourced from note analysis or
  an inbound SMS). Opens a floating constraints panel showing each pending
  suggestion with its resolved day, start, and end time. For each suggestion you
  can edit the time fields, click **Apply Blackout** to create the blackout and
  dismiss the suggestion, or click **×** to dismiss it without applying. Applying
  all suggestions for an SMS message automatically marks that message resolved in
  the Notes Report.

  The panel is for reviewing suggestions the AI produced from notes and inbound
  SMS — it is not a place to enter new constraints. To add a blackout you already
  know about, use **Manage Blackouts** below instead.
- **Manage Blackouts** — opens a panel showing this volunteer's unavailable
  time windows for the current day. Requires a convention day to be selected
  (the item is disabled with a tooltip otherwise). The add form offers five
  modes selected via radio pills:
  - **Custom** — enter a free-form start and end time.
  - **Session** — select a program session; the blackout spans the full
    session window.
  - **Shift** — select a session then a specific parking shift; the blackout
    spans that shift's time range.
  - **Pre-session** — select a session; the blackout covers the period from
    the earliest shift start up to the session program start (i.e., the
    ingress/arrival window before the program begins).
  - **Full Day** — blocks midnight to midnight, overlapping every possible
    shift on the selected day(s).
  All modes include a **Days** row of toggle pills so a single Add can create
  matching blackouts across multiple convention days at once. The reason field
  is shared and auto-filled for non-Custom modes (editable before saving).
  Delete any existing blackout with the × button. Blackouts are loaded into
  the conflict tracker when a day is selected — the scheduler will warn before
  placing the volunteer into an overlapping slot.
- **Message Volunteer** — not yet active (shown with a "soon" badge).

#### Quick navigation

The scheduler sidebar header includes three icon buttons for fast navigation
between related pages: **Conflict Grid**, **Crew Assignments**, and
**Positions**. Hover any button to see a tooltip.

---

### Pool pill behaviour

Pool pills **never leave the pool**. Dropping a pill into a shift slot
places a lightweight copy in that slot; the original remains in the pool
and can be dragged to additional non-overlapping shifts. An amber **N×**
badge on a pool pill indicates N active assignments for that volunteer
today.

Pills carry a subtle **gender tint** — a pale blue background for male
volunteers and pale pink for female — for quick visual scanning. The tint
is suppressed by the green **assigned** indicator when both apply. Only
volunteers with `active_current_year = 1` and `registration_status ≠ deleted`
appear in the pool.

*(3.14.0)* When the department's **Scheduling needs an Enhanced account**
(Department Settings → Messaging → Scheduling; on for Parking), people with a
**Standard account** (no password) show greyed out with a **NO PASSWORD**
badge. Dropping them anywhere (alone, in a group, or with **Move to**) is
refused with a note, and the server refuses it too. Anyone placed before the
switch was on is listed by Schedule Analysis as **Standard Account**. Send
them a link from the home page's **Accounts to upgrade** card.

### Several people at once *(3.13.0)*

- **Pick people:** **Ctrl+click** (Cmd on a Mac) names to pick several;
  **Shift+click** picks the range from the last one clicked (in the pool: the
  names shown; on the grid: the names in the same shift block). Or click
  **Select** above the pool, then click names; **Select all shown** picks
  everyone the filters show, **Clear** (or Escape) starts over. Picked names
  have a blue ring. Pool names and placed names are separate selections.
- **Drag any picked name** and the whole group goes ("4 people" on the
  name you're dragging):
  - They fill the **empty seats of that role** at that location first. When
    there are more people than empty **lead or assistant** seats (e.g. two
    Keyman seats for five people), a box asks **who takes each seat**.
  - Everyone else fills the location's other empty **member** seats; anyone
    who doesn't fit stays where they were, and a note at the bottom says so.
  - Placed people dragged as a group **move** (each old seat is freed once the
    new one saves); dropped on the pool, they **all go back to the pool**.
  - Each person still gets the usual checks — crew, role, overlap — one at a
    time. Each box has **Do the same for the next N**, so one answer covers the
    rest of the group (an overlap answer of Place Anyway applies only where the
    next person's overlap is allowed too).
- **Right-click a picked name** for the group's menu: **Return all to pool**
  (placed names), **Highlight on Grid**, **Copy names**, **Message these
  people…** *(3.36.0; needs `campaigns.send`)*, **Text / Email their
  schedules…** (one confirm; people without a phone / email are left out),
  **Add to crew…** (pool names; needs `crews.assign`), **Clear selection**.
  - **Message these people** opens Campaign Center in a new tab, on
    **Announcement**, with them already selected in step 3. Write the message,
    review it and send it there; nothing is sent from the Scheduler. A line
    under the names says how many were added, and how many aren't on Campaign
    Center's list. To ask for an answer, such as for a meeting, switch to
    **New invitation**; the people stay selected. Not offered on a past year.
- **Undo** takes back a whole group action in one step, and **Redo** puts it
  back; several group actions undo one after another.

### Time-conflict guard

If a volunteer already has an assignment or blackout window that overlaps
the target slot's time range, a **conflict box** appears naming each clash:
the crew, shift and location ("Already assigned to Signs · Morning at Signs
Install/Remove (5:30 – 6:30 AM)"), "this shift" when it's the same shift,
or the blackout time and reason.

- **Place Anyway** appears only when every overlap is allowed: either of the
  two shifts allows the other's crew (Timelines → **Allow double booking**).
  Blackouts can always be overridden.
- Otherwise only **Return to Pool** is offered, with a line saying which
  crews don't allow double booking — edit either shift in Timelines to allow
  it.
- A person can never be placed twice on the same location of a shift.

Before 3.1.0, Security and Signs could always overlap and every other crew
never could; that is now set per shift.

**Allowing an overlap doesn't hide it.** The person is split between two
shifts, which affects manpower on both, so an allowed overlap is still
called out:
- The box is titled **Allowed Double Booking** and asks you to confirm.
- The person's pills show a light-blue **double booked** badge (clone icon;
  hover for the other shift). The `⚠` badge is for overlaps the shifts
  don't allow.
- The printed / published Schedule Report, Schedule Analysis and the Master
  Conflict Grid flag it too, and the volunteer is told (see below).

If a conflict is overridden, the DZ pill displays a `⚠` badge. Right-clicking
that pill lists the specific conflicts under the **Remove from Slot** action
so oversight can see exactly what is clashing.

### Back-to-back shifts *(3.12.0)*

Shifts that don't overlap can still be a problem when one ends and the next
starts somewhere else straight away. The Scheduler marks them; it never
blocks a drop.

- **Back-to-back** (purple badge, running figure): another of the person's
  shifts at a **different location or crew** starts within the department's
  **back-to-back gap** of this one's end (or ends within it before this one
  starts). Default 15 minutes; set on
  [Department Settings](#department-settings-departmentmanage). Hover for the other shift,
  its time and the minutes between.
- **Stays on** (faint link badge): the next or previous shift is on the
  **same crew and location** with no gap — the person simply carries on.
- **Long stretch** (orange hourglass): back-to-back shifts (touching,
  within the gap, or overlapping) run longer than the crew's
  **Long-stretch warning** ([Crews](#crews-assistant-admin) → edit →
  Scheduler; default 6 hours, 0 = no limit). A run mixing crews uses the
  highest limit, and any crew with no limit in it means none.
- Dropping someone into a back-to-back shift or a long stretch shows a short
  note at the bottom of the screen.
- The day banner counts the people with back-to-back shifts and long
  stretches. Each click steps to the next person ("Name · 2 of 10"; ‹ › to
  go back and forth) and highlights their shifts, with a spotlight that
  shrinks onto the first one *(3.12.1)*.
- [Schedule Analysis](#schedule-analysis-overseer) reports them as
  **Back-to-Back** and **Long Stretch** findings (stays-on is not a finding).
- The wording of the tooltips and notes is in Department Settings →
  Messaging → **Scheduler callouts**.

### Blackout windows

Blackouts mark a volunteer as unavailable for a specific time range on a
convention day. They are managed via **Manage Blackouts** in the right-click
context menu on any volunteer pill. Unlike shift assignments, blackouts have
no associated slot — they exist only to trigger the conflict guard. Adding
or removing a blackout immediately re-evaluates any existing DZ pills for
that volunteer and updates their `⚠` badges live — deleting a blackout
clears the badge instantly without a page refresh.

Blackouts can span multiple convention days in a single action. Select the
desired days using the Days toggle pills in the add form; each selected day
receives its own blackout record. The conflict detector only updates live for
the currently loaded day — blackouts on other days take effect when those
days are loaded.

---

#### Department column controls

The yellow day banner contains a **Columns:** row with one colored pill per
department:

- **Click** a pill to hide that department's columns. The grid collapses those
  columns immediately. Click the pill again (it shows a ⦸ symbol when hidden)
  to restore them.
- **Drag** a pill onto another to swap their column order. Hold and move more
  than a few pixels to enter drag mode; release over the target pill to confirm
  the swap.
- Both the hide/show state and the column order are remembered across day
  changes, sessions, and machines — they're tied to your account, not the
  browser.

---

### Volunteer Schedule *(Overseer+)*

**Path:** Tools → Scheduling → Volunteer Schedule

Look up any of your department's volunteers' shift assignments across all
convention days.

1. Pick a name from the **volunteer dropdown** (your department's volunteers
   who are active this year, Last, First), or type a name in the **search
   bar** — results appear as you type (minimum 2 characters; same
   department, active volunteers only). Either one loads their schedule.
2. The report shows all days with assignments, each listing the shift name,
   time range, department, location, and **role** ("Your Role" on your own
   schedule, in the role's colour) with any **duty**. The location's leaders
   (everyone in a lead or assistant role but the person themself) are listed
   with their role's short label and phone. *(3.11.0)* For crews with
   **Neighbouring shifts' contacts on schedules** on (Crews), **Before you**,
   **With you** and **After you** list who works the same location on the
   shift before, the same shift and the shift after (same crew, same day,
   times matching exactly), with phones of those who share them and of
   leads; with nobody before or after, the first / last-shift line shows
   instead. The same groups are on the volunteer's dashboard and My Schedule
   and in the schedule text / email (**Send**). The published schedule PDF
   is unchanged (leaders' phones only).
   A shift that overlaps another of the person's shifts that day says so:
   - **Allowed** (the shifts permit double booking) — blue: "Double booked
     with Signs · Morning. Please see overseer(s) to coordinate between
     conflicting shifts."
   - **Not allowed** — amber: "Schedule conflict with Signs · Morning. Your
     overseer(s) will confirm which shift to work…", tagged **Not allowed**
     here so you can spot what needs fixing in the Scheduler.

   Volunteers see the same callouts (without the tag) on their own
   schedule, and the same split in published texts and emails.
   The scheduler's saved "Overlap: …" note isn't repeated under that
   callout; other notes (such as "Unavailable from …") still show.
3. Use the **Day** dropdown to filter to a single convention day.
4. Use the **Crew** filter chips to toggle crews on or off. The chips are
   your department's own crews, in their colors (set on the Crews page);
   crews the person has no shifts in are greyed out.
5. Click **Print** to open the browser print dialog (each day gets a page break).
6. Click **Send** to deliver the schedule to the volunteer via SMS or email.
   The modal shows which channels are available based on the volunteer's
   contact info on file.

> **Volunteer self-service:** Every volunteer can view their
> own schedule at `/my-schedule` (linked from My Account, Resources, and the
> home page "Full Schedule" button). Same layout, same filters, same print —
> but restricted to their own assignments. They can also send it to themselves.

---

### Crew Assignments *(Assign crews)*

**Path:** Tools → Scheduling → Crew Assignments (or the people icon in the Scheduler's
sidebar header) · needs **Assign crews** (`crews.assign`)

One row per volunteer active this year, one column per **active crew** of
your department (3.3.0 — the columns come from
[Crews](#crews-assistant-admin), with each
crew's short label and colour; before, the six Parking crews were fixed).
Flip a switch to put someone on a crew or take them off; it saves at once.
The button under each column header flips the crew for every **visible**
row. Filter by name, position, crew (**None assigned** finds people on no
crew) and gender.

A person's crews decide which crews' shifts they can be placed on in the
Scheduler without the **Not on this crew** box. Volunteers see their crews
on the dashboard, My Account and My Schedule. A person can be on crews in
more than one department; each department sees only its own.

---

### Crews *(Assistant Admin+)*

**Path:** Department Settings → **Crews** (3.16.1; Tools → Department → **Crews** and
Timelines → **Manage Crews** open it) · needs `department.manage`. Was its
own page before 3.16.1; the old address, `/oversight/tools/timelines/event-types`,
now opens this tab. The crew's roles are on the **Roles** tab next to it
(the tag button on a crew's row opens its section).

Set up the crews used to organize shifts in the Scheduler grid and
Timelines views (stored as `scheduler_categories`). The active ones are your
department's **crews** (3.3.0): Crew Assignments, Edit Volunteer, the Scheduler, Campaign Center,
Shift Alerts, the Conflict Grid and the Schedule Report all list them from
here instead of a fixed list. Each category has:

- **Machine key (`dept_key`)** — a stable internal identifier that never
  changes (e.g. `lots_and_garages`). Set once on creation; not editable.
- **Display name** — the label shown in the UI (e.g. "Lots & Garages").
  Editable at any time.
- **Short label** *(3.3.0)* — up to 12 characters (e.g. "L&G", "D/P"), used
  where the name is too long: Scheduler pill badges and column buttons,
  Crew Assignments column headers, Conflict Grid. Blank = the first four
  letters of the name.
- **Icon** *(3.7.0)* — optional. Pick from the list (about 160 icons in
  groups; search by word, e.g. *sign*, *car*, *help*) or **No icon**. Shown
  before the crew's name: Scheduler column headers, column buttons and
  legend, crew chips (My Account, dashboard, My Schedule), Crew Assignments
  headers, the Schedule Report, My Schedule and the dashboard's shifts.
- **Color** — hex color used for shift badges, scheduler column headers and
  everywhere crews are shown (crew badges, chips, Crew Assignments, Conflict
  Grid, Schedule Report).
- **Sort order** — integer controlling the order categories appear in the
  Scheduler grid (lower = further left).
- **Active / Inactive** — inactive categories are hidden from the shift
  creation dropdown.
- **Texts and schedules** *(3.10.0, 3.11.0; when editing a crew)* — what
  the crew's volunteers get in their texts and see on their schedules:
  - **Meet-up point in the 15-minute and end-of-shift texts** (on by
    default). The end-of-shift text gives the *next* shift's meet-up point
    — where to hand off.
  - **Neighbouring shifts' contacts in texts** (off by default). The
    15-minute text lists who they relieve, or the first-shift line when
    nobody works the location before them; the end-of-shift text lists who
    relieves them. Neighbouring = the shift at the same location on this
    crew, the same day, that ends exactly when theirs starts (or starts
    exactly when theirs ends).
  - **End-of-shift reminder** (off by default), **N minutes before the end**
    (default 10, 1–60). Not sent to someone who also works the next shift
    at that location; when nobody works it after them, the text ends with
    the last-shift line.
  - **Neighbouring shifts' contacts on schedules** *(3.11.0; off by default)*.
    The dashboard, My Schedule, Volunteer Schedule and the schedule text /
    email list, under each of this crew's shifts, who works **before**,
    **with** and **after** them at that location, or the first / last-shift
    line. Phones only of people who share theirs (My Account) and of leads.
  - **Edit this crew's messages** opens [Crew Messages](#crew-messages) for
    the wording (radio and hand-off instructions go there).
- **Scheduler** *(3.12.0; when editing a crew)* — **Long-stretch warning**,
  hours (default 6, 0–24; 0 = no limit): the Scheduler and Schedule
  Analysis warn when someone's back-to-back shifts on this crew run longer
  than this without a real break. Set 0 for crews whose shifts run long on
  purpose. See [Back-to-back shifts](#back-to-back-shifts-3120).

The department's own name and header icon are on **Department Settings**
(3.8.0; a link above the crew list goes there).

Eight categories are seeded at setup. The parking crew categories
(Lots & Garages, Signs, Security, Drop-off/Pickup, Mobile Support) default
to **Open** visibility. Information Desk, Count, and Support default to
**Restricted** visibility.

#### Editing a category *(Assistant Admin+)*

Click the pen icon on any row to open the edit modal. You can change the
display name, color, sort order, and active flag. The machine key is not
shown or editable in the edit modal — it is fixed at creation.

#### Adding a category *(Assistant Admin+)*

Click **Add Category**. The modal shows a **Machine Key** field (required,
unique, letters and underscores only), along with the display name, color,
and sort order. The machine key cannot be changed after creation.

#### Crew roles (3.4.0)

Every seat on a shift location belongs to one of the crew's **roles**. Open
them with the **Roles** button on a crew's row (or **Department Roles** above
the table for roles every crew shares). Each role has:

- **Name** and **short label** — e.g. *Keyman* / *K*, *Wand* / *W*. The
  short label marks the seats in the Scheduler and tags the role in texts.
- **Tier** — **Lead** (in charge of the location), **Assistant**, or
  **Member**. Leads and assistants are listed as the location's contacts on
  schedules, always get the publish notice, and are always named in texts;
  a member role is named only where a location has more than one member
  role. A lead role below its Min is reported as **Missing Lead**.
- **Requirement** *(optional)* — a **permission** (e.g. *Lead shifts*,
  `shifts.lead`) **or** a **position**. Only people who meet it can be placed
  in the role; the Scheduler offers alternatives instead (below).
- **Duties** — what the role does; a crew can write its own duties for a
  department role.
- **Default count** and **colour** (blank = the crew's colour).
- **Order** — drag a role by its handle (or use the arrow keys on the
  handle) to move it among the roles of its tier; leads always come first,
  then assistants, then members. A new role goes after the others of its
  tier.
- **Active** — a role that is no longer active shows as *Retired* and is not
  offered for new locations.

The app sets up no roles: each department adds its own, department-wide or
for one crew, and a new crew starts with none. (Parking's Keyman, Keyman Asst
and Volunteer roles came from 3.4.0; the demo uses Lead / Assistant / Volunteer.)
A new role's default count is 1. Seats are entered for each location in
Timelines. A department-wide role applies to every crew. In a crew's section,
**Department-wide roles on this crew** lists them with that crew's own
duties text and a **Not needed** switch: a role switched off isn't offered
for the crew's locations in Timelines and new locations don't get its seats.
Seats it already has stay until you remove them in Timelines (the row says
how many).

#### Schedule visibility *(Overseer+)*

The **Visibility** column shows whether each category's shifts are visible
to all volunteers or restricted to a named list.

- **Open** (grey, unlocked) — all volunteers can see shifts of this category.
- **Restricted** (red, locked) — only Overseer+ and volunteers explicitly
  granted access can see shifts of this category.

Click the lock button to toggle between Open and Restricted. The change
takes effect immediately — volunteers below Overseer who are not on the
access list will not see restricted shifts on their home page, schedule
report, or any invitation-linked shift context.

#### Managing access grants *(Overseer+)*

When a category is Restricted, a **👥 Users** button appears next to the
lock. Click it to open the access management panel for that category:

- **Grant access** — type at least 2 characters in the search field to find
  volunteers by name. Click a name in the dropdown to select them, then
  click **Grant**. The grant takes effect on the volunteer's **next login**.
- **Revoke access** — click the **Revoke** button next to any listed
  volunteer. Revocation takes effect on their next login.

Overseer+ always has full access regardless of grants.

> **Note:** Marking a category Restricted hides its shifts from already
> logged-in volunteers at their next page load, but the session-level
> access list (`sensitiveCategories`) is not refreshed mid-session. For
> changes that need to take effect immediately, ask the volunteer to log out
> and back in.

---

### Locations *(Overseer+)*

**Path:** Tools → Scheduling → Locations

Define parking locations used in shift schedule assignments. Each location
has a name, optional description, capacity, address, and map URL.

Locations are attached to shifts via the **Schedule Assignments** panel on
each shift in Timelines.

Locations belong to a convention year. When a new year starts, the admin can
bring the previous year's locations forward with their sub-locations and
capacity alert rules; inactive locations stay inactive.

#### Classification

Each location can be assigned a **classification** (Parking Garage, Parking Area,
Kingdom Hall, Desk / Station) via the expand chevron (›) on any location row.
The classification controls which sub-location types are offered when adding
entrances or sections.

#### Sub-locations (Entrances & Sections)

Expand a location row to add named sub-locations — e.g. *North Entrance*,
*Floor 2*, *South Exit*. Each sub-location can have a **type** (drawn from
the System Variables vocabulary list) and can be toggled Active/Inactive.

- **Active sub-locations** appear in the Parking Counter picker when that
  location is selected. If at least one active sub-location exists, the counter
  requires the volunteer to select one before counting can begin.
- **Inactive sub-locations** are hidden from the counter but remain in the list
  for management. Historical count data is always preserved.
- **Deleting a sub-location** is permanent. Any count records that referenced
  it retain their data but lose the sub-location label (shown as ‘unassigned’
  in the report).
- **Inline type creation —** if the type you need isn’t in the dropdown, choose
  **+ Add new type…** at the bottom of the list. A small form appears letting
  you name the type and optionally scope it to a classification. The new type
  is immediately available and saved to System Variables.

---

### Capacity Alerts *(Assistant Admin+)*

**Path:** Tools → Messages → Capacity Alerts

Define SMS alert rules that fire automatically as parking counts come in
from the Parking Counter tool. Each rule watches one location (or a single
sub-location within it) and notifies the people in chosen positions when
the count crosses a threshold.

- **Threshold type** — either a **percent of the location's capacity**
  (e.g. 90%) or a **raw vehicle count** (e.g. 500).
- **Direction** — *rising to/above* (typical "nearing full" alert) or
  *dropping to/below* (e.g. "lot is draining").
- **Notify** — one or more of your department's positions. Everyone active
  in those positions who has agreed to texts receives it; under each
  position, the editor lists anyone with **texts off** who won't be texted.
- **Custom message** — optional; leave blank to use the default
  auto-generated wording.

A rule fires once per threshold crossing, then goes into a **Waiting to
re-arm** state until the count returns to the safe side of the threshold —
so a location hovering right at capacity doesn't trigger a text every time
a new count comes in. The rule status badge on the management page shows
**Armed**, **Waiting to re-arm**, or **Inactive** for each rule. As a second,
independent safeguard, a rule also cannot re-fire within 5 minutes of its
last send regardless of its armed state.

The **Recent Sends** panel below the rules table shows the last 100 alert
attempts with recipient counts and a **Delivered** column ("3 of 4
delivered", pending, and who it missed and why), useful for confirming a
rule actually fired during the convention.

**Kill switch.** A red panel at the top of the page pauses every capacity
alert immediately, across every location, regardless of individual rules'
settings. Use this if something is misbehaving and you need to stop all
SMS sends at once rather than editing rules one by one. Toggling it either
way requires confirmation, and the panel shows who paused it and when
while it's active.

**Bulk enable/disable.** Check the box on any rule row (or the header
checkbox to select all) to reveal an Enable Selected / Disable Selected
toolbar above the table, for updating multiple rules at once instead of
opening the edit modal for each.

---

### Schedule Analysis *(Overseer+)*

The **Schedule Analysis** accordion at the top of the Master Conflict Grid page
runs a two-layer detection pipeline: a deterministic rule engine that flags
known conflict types, followed by an AI layer (GPT-4o) that assesses severity,
confidence, and suggests resolutions for each violation.

#### Running an analysis

Click **Run Analysis** in the accordion header. The analysis runs in the
background and the accordion auto-expands when complete. If the schedule hasn't
changed since the last run, the cached result is returned immediately.

#### Violation types

| Type | Description |
|---|---|
| **Time Overlap** | Two assigned shifts overlap on the same day, and the shifts don't allow it |
| **Double Booking** | Two assigned shifts overlap and the shifts allow it (Timelines → Allow double booking). Informational — still listed because it reduces manpower on both shifts |
| **Blackout Violation** | Assigned shift overlaps the volunteer's blackout window |
| **Pre-Session Overload** | 2+ pre-session shifts for one volunteer on one day |
| **Post-Session Overload** | 2+ post-session shifts (Security excluded) |
| **Understaffed Slot** | A crew role at a location has fewer people than its Min (3.4.0: per role, e.g. "short of Wand: 1 of 2") |
| **Missing Lead** | A lead role (e.g. Keyman) at a location is below its Min (3.4.0; high) |
| **Role Requirement** | Someone is seated in a role whose requirement (permission or position) they don't meet — e.g. placed before the requirement was set (3.4.0; medium) |
| **Bad Shift Times** | A shift ends at or before it starts, so the Scheduler draws it collapsed and its seats can't be reached (3.5.0; high; **Fix in Timelines** opens the shift with **Edit shift**) |
| **Duplicate Location** | A location is attached to a shift twice; both copies are drawn on top of each other and one person can be placed in both (3.5.0; high; **Fix in Timelines** highlights the extra copy to remove) |
| **Back-to-Back** | Someone goes straight from one shift to another at a different location or crew, within the department's back-to-back gap (3.12.0; low) |
| **Long Stretch** | Someone's back-to-back shifts run longer than the crew's long-stretch limit (3.12.0; medium) |
| **AI Observation** | Patterns identified by AI not covered by the rules above |

#### Severity and confidence

- **Severity** — `critical`, `high`, `medium`, `low`, or `info`, assessed by AI.
- **Confidence** — 0–100% indicating how certain the AI is the violation is a
  real problem given context. A 5-minute adjacent shift overlap might score 25%;
  a 2-hour double-booking scores 95%.

Rule-engine violations (time overlap, blackout, etc.) have no confidence score —
they are definite facts. AI-generated observations carry a confidence score.

#### Interacting with violations

Violations are grouped by severity with Critical and High expanded by default.
Click any violation header to expand and see:

- **Description** — plain-English explanation of the conflict.
- **AI suggestion** — a specific proposed resolution, citing which rule applied
  if relevant.
- **AI question** — if context is ambiguous the AI asks a clarifying question.
  Type your response and click **Re-analyze** to get an updated suggestion.
- **Remove from Shift** buttons (for time overlap, blackout, overload and role
  requirement violations) —
  removes the volunteer from the named shift directly from the panel and
  refreshes the grid.
- **View Blackouts** — opens the read-only blackout timeline for the volunteer.
- **Fix in Scheduler** *(3.5.0)* — on every rule finding except the set-up
  ones (Bad Shift Times, Duplicate Location), which get **Fix in Timelines**. Opens the Scheduler
  in a new tab at the finding's day, with what it's about highlighted: the
  location's seats of the role for **Missing Lead** and **Understaffed** (the
  empty ones), or the person's name on the finding's shift(s) for overlaps,
  blackouts, overloads and **Role Requirement**. A banner at the top repeats
  the finding and says what to do (and the AI suggestion, if there is one);
  close it with ✕. A shift too short to show all its seats is outlined too —
  hover it to open it. If the person or location has moved since the
  analysis ran, or its crew column is hidden, the banner says so.
- **Change numbers in Timelines** *(3.5.0)* — on **Missing Lead** and
  **Understaffed**, for when the fix is the numbers rather than a person.
  Opens Timelines at the day with the shift's session open, the shift and
  location highlighted, and an **Edit seats** button for that location's
  Min / Target / Max. The Scheduler's banner has the same button, and
  Timelines' has **Open in Scheduler**.
- The finding's text is passed to the new tab privately (not in the page
  address) and deleted once read. Findings from before 3.5.0 highlight the
  whole shift instead of the location's seats.
- **Acknowledge** — marks the violation as reviewed and moves it to the
  collapsed "N acknowledged" section at the bottom.

#### Add as Rule

When you answer an AI question, an **Add as Rule** button appears. Clicking it:
1. Opens an editable text field pre-filled with your response formatted as a rule.
2. On save, creates a new Schedule Analysis Rule.
3. Automatically re-analyzes all other violations in the current run that share
   the same AI question, applying the new rule immediately.

#### Active Rules

The rules the AI used for this analysis are shown in a collapsible
**Active Rules (N)** section at the top of the accordion. Click **Manage**
to open the Schedule Analysis Rules admin page.

---

### Schedule Analysis Rules *(Admin)*

**Path:** Tools → Scheduling → Schedule Analysis Rules, or `/oversight/tools/schedule-rules`

Admin-managed standing policy rules that are injected into the AI system prompt
on every Schedule Analysis run. The AI treats these as authoritative policy when
assessing violations — they directly influence severity ratings and suggestions.

**Example rules:**
- *"A volunteer may only be assigned one pre-session shift per day unless they
  specifically requested otherwise."*
- *"Security volunteers working session-time shifts are exempt from daily
  shift-load concerns."*
- *"Saturday afternoon is highest-priority staffing — understaffed slots here
  should be marked critical."*

#### Managing rules

- **Add** — type a rule in the text box at the bottom and click **Add Rule**.
  Rules take effect on the next analysis run.
- **Edit** — click the pencil icon on any rule to edit it inline. Click **Save**
  to confirm or **Cancel** to discard.
- **Toggle** — click the toggle icon to activate or deactivate a rule without
  deleting it. Inactive rules are shown struck through and are excluded from
  the AI prompt.
- **Reorder** — use the up/down chevron buttons to change the order rules
  appear in the AI prompt. Order matters — earlier rules take precedence when
  the AI weighs conflicting guidance.
- **Delete** — click the trash icon and confirm. Deletion is permanent.

> Rules are also accessible from the Scheduling section of the **Tools**
> header dropdown and from the **Active Rules** section in the analysis accordion.

---

---

## 5b. Parking Counter *(counts.log)*

### Parking Counter *(Parking Counter position, or counts.log)*

**Path:** Resources → Parking Counter, or Tools → Convention Days → Parking Counter

A phone-first tally tool for volunteers counting cars at a garage entrance.
It needs the `counts.log` permission: Overseers and above have it by
default, and the **Parking Counter** position gives it to anyone else. Give
someone that position (or the single permission) on the
[Positions page](#positions-assistant-admin).

A **counting account** is a shared account whose only position is Parking
Counter (it has `counts.log` but no volunteer basics). It is passed between
whichever volunteers are running counts that day and reaches only `/counts`
— no dashboard, no profile edits, no schedules or maps. Signing in redirects
straight to the counter tool, and the top-nav Home link and My Account
dropdown are suppressed. Counting accounts are reset like everyone else when
a new convention year starts.

#### Starting a session

1. The app auto-detects today's convention day. If today is not a convention
   day, a day picker appears — select the correct day.
2. Choose the **Parking Location** from the dropdown (only locations with a
   configured capacity are listed).
3. If the location has active sub-locations (entrances/sections), a required
   **Entrance / Section** picker appears. Select the appropriate one.
4. Choose the **Quarter-Hour Alarm** mode (see below), then tap **Start
   Counting**. If you chose a sound-emitting mode, a volume-check step plays
   the alarm tone first and asks you to confirm you heard it before counting
   begins.

#### Counting

- **Tap the large button** to add one car. A short beep confirms each tap.
- **− 1 bar** at the bottom subtracts one if you over-counted.
- The running tally is a **monotonic running total** for the session — it is
  never reset by Submit or by a heartbeat. Only **Change Setup** resets it
  to zero (when you switch location/entrance).
- **Submit** records the current running total as a confirmed checkpoint and
  updates **Last Confirmed** in the bottom bar. It does *not* reset the tally
  — that keeps the report's per-15-minute-bucket aggregation accurate even
  across multiple submits in the same window.
- The app sends a **15-second heartbeat** to the server with the current
  count so the live count stays current between submits. Heartbeats do
  *not* update **Last Confirmed** — that number reflects only explicit
  Submit or Manual Count actions, so you can tell at a glance whether you've
  actually checked in recently versus just been passively counting.
- **Wake Lock** keeps the screen on while counting (where supported). Toggle
  off if your battery is low.

#### Quarter-Hour Alarm

The alarm fires at a fixed interval — :00, :15, :30, :45 — this can't be
changed. What *is* configurable, from the setup panel, is the notification
style:

- **On** — plays the two-tone alarm sound.
- **Vibration only** — vibrates the device (not supported on iOS Safari).
- **Vibration and sound** — both.
- **Off** — the quarter-hour check is fully disabled.

Use the **Test** button next to the mode picker to preview a mode before
starting. If you've already been actively tapping in the two heartbeats
right before a quarter-hour mark, the alarm dismisses itself silently — no
sound, vibration, or popup — since your activity already confirms you're
present.

When the alarm does fire, a popup asks whether anything happened this
period:

- **No Activity** — dismisses the alarm with no data submitted.
- **Enter Manual Count** — opens a number entry, then a confirmation step
  before it submits (entering exactly 0 shows an extra warning, since 0 is
  usually meant to be "No Activity" instead).

#### Manual count

Use the **Manual Count Submission** panel to enter a number from another
source (e.g. a radio report, a handoff count, or a physical clicker).
Manual entries are stored separately (flagged `is_manual`) and show in the
report alongside tap counts. Negative values are accepted for overcount
corrections.

#### Persistence

Your session state (location, sub-location, count, alarm mode, session
total) is saved to `sessionStorage`. If you accidentally close the tab or
navigate away and come back in the same browser session, returning to
`/counts` restores your session automatically. Closing the tab/browser
entirely clears it — a fresh browsing session (e.g. handing the shared
counting account to the next volunteer) always starts at setup. Your count
is also beaconed to the server the moment you leave the page, so data is
never lost.

#### Changing setup

Tap **Change Setup** to return to the setup screen and pick a different
location or day. This **resets the running tally to zero** (your alarm mode
preference is kept, since it's a device setting, not part of the count
session).

---

## 5c. Lessons Learned *(Keyman+)*

### Submit & Review *(Keyman+)*

**Path:** Tools → Convention Days → Lessons Learned\

A structured space for volunteers to record what worked, what didn’t, and what
should change for next year. Entries move through a three-state workflow:
**Submitted → Approved → Published**.

Lessons from a closed convention year can be read but not changed.

#### From last year

When last year has published lessons, a **From 2026** panel (named for the
year) sits at the top of the page, closed until you open it (it remembers
your choice). It lists each published lesson with its area and overseer
comments, and links last year's PDF report. **Carry forward** opens a new
lesson for this year with the same area and text ("From 2026: …"), so you
can add what to do about it this time; nothing is saved until **Submit**.

#### Who can do what

| Action | Minimum role |
|---|---|
| Submit a lesson | Keyman+ (or any volunteer with access to the page) |
| Edit your own submission | Original submitter or Overseer+ |
| Approve a lesson | Overseer+ |
| Publish a lesson | Overseer+ |
| Publish several at once | Overseer+ |
| Un-accept / un-publish a lesson | Overseer+ |
| Set Internal / Committee audience | Overseer+ |
| Archive a lesson | Overseer+ (published lessons cannot be archived) |
| Delete a lesson permanently | Overseer+ (any stage) |
| Generate / Re-generate PDF | Overseer+ |
| Download the published PDF | Overseer+ |

#### Submitting a lesson

1. Go to **Tools → Convention Days → Lessons Learned**.
2. Click **+ Add Lesson** (top right).
3. Choose a **Department** from the list, or select *Other* and type one.
4. Write the lesson in the text area — be specific about what happened,
   why it mattered, and what the recommendation is.
5. Optionally attach one or more **photos** (JPEG/PNG, up to the file size
   limit). Photos are stored in the site's file storage.
6. Click **Submit**. The lesson appears on the *Submitted* tab.

#### Workflow states

- **Submitted** — visible to Overseer+ for review. Can still be edited by
  the submitter or an overseer.
- **Approved** — Overseer+ has reviewed the lesson and accepted it. Still
  editable; not yet in the published PDF.
- **Published** — Overseer+ has published the lesson. It is now included in
  the consolidated year PDF the next time the report is generated. Published
  lessons cannot be archived or edited.

#### Publishing several lessons at once

On the **Accepted** tab each card carries a checkbox, with a select-all bar above
the list. Tick the lessons you want, then click **Publish selected**. All of them
move to *Published* together and the year's PDF is rebuilt **once**.

Publishing lessons one at a time still works, but rebuilds the entire report on
every publish — use the checkboxes when promoting more than one.

> If an audience filter is active, select-all only covers the lessons currently
> visible.

#### Audience — Internal and Committee

Expand any lesson to find its **Audience** checkboxes:

- **Internal** — the lesson stays within the department.
- **Committee** — the lesson goes to the committee alongside next year's
  operating plan.

A lesson can be both, but never neither. When only one box is ticked it is locked
so it cannot be cleared; tick the other first if you want to switch. Both flags
show as badges on the card summary, and the **All / Internal / Committee** filter
in the toolbar narrows the list. A lesson flagged both appears under either filter.

#### Reversing a decision

- **Un-accept** (Accepted tab) returns a lesson to *Proposed* and clears the
  approval record.
- **Un-publish** (Published tab) returns a lesson to *Accepted*, clears the
  publication record, and regenerates the year's PDF without it — the updated
  report is re-uploaded to Blob Storage and SharePoint.

#### Deleting a lesson

**Delete** is available on every card at any stage and asks for confirmation
first. It permanently removes the lesson and all attached photos — there is no
undo. If the lesson was published, the year's report is regenerated without it.

Prefer **Archive** when you simply want a lesson out of the way: archiving keeps
the record and is reversible.

#### Generating the consolidated PDF

Each time a lesson is published, the system automatically regenerates the
consolidated PDF for that year (all published lessons combined) and uploads
it to the site's file storage and SharePoint.

You can also regenerate the PDF at any time without publishing a new lesson:

- On the **Published** tab, click **Re-generate** (Overseer+).
- On the **Resources page** (`/lessons-learned`), click **Re-generate Report**
  (Assistant Admin+).

---

### Lessons Learned Resources *(Overseer+)*

**Path:** Resources → Lessons Learned (top nav) or\
Resources → Lessons Learned

A read-only page showing the consolidated published PDF for a given convention
year.

- **Download PDF** — opens the Blob Storage–hosted PDF in a new tab. (Fixed in
  2.84.0 — this link previously returned a 404 in production.)
- **Last generated / by** — timestamp and name of the last person who ran a
  publish or re-generate.
- **Lessons included** — count of published lessons in the current PDF.
- **Re-generate Report** (Assistant Admin+) — rebuilds the PDF from the current
  set of published lessons without changing any lesson’s status.
- **Year picker** — shown when multiple years have lessons, allowing historical
  reports to be accessed.

> **Note:** The PDF on this page reflects the set of published lessons at the
> time the report was last generated. If lessons have been published since then,
> click Re-generate to refresh it.

---

## 6. Attendance

### Check-In Tool *(Keyman+)*

**Path:** Tools → Convention Days → Check-In Tool

Used on the day of the convention to record who showed up.

1. Select a **Convention Day** from the dropdown.
2. Select a **Shift** — the volunteer list loads automatically.
3. The table shows all volunteers assigned to that shift (via the
   Scheduler, or invited through a campaign), along with RSVP response
   where one exists.
4. Toggle the **Attended** switch for each volunteer who is present.
5. Optionally add a **note** to any row (saved on blur).
6. Use **Walk-In** to add a volunteer who wasn't on the original invite list.
   Search by name and click their row to add them as attended.

The four stat cards (Invited, RSVP Yes, Attended, No-Show) update live as
you mark attendance. Use the search box to find a specific volunteer quickly.

> **Days with no shifts:** For days that have no shift structure defined,
> the shift picker automatically selects "Full Day" and loads all volunteers
> invited to that day.

---

### Attendance Report *(Keyman+)*

**Path:** Tools → Convention Days → Attendance Report

View a read-only summary of attendance across all shifts for a convention day.

Select a day to load the accordion. Each shift shows headline stats (Invited,
RSVP Yes, Attended, No-Show) in the header. Expand a shift to see the full
volunteer list with their attendance status and notes.

Use the **filter bar** to narrow across all shifts simultaneously by:
- **Type** — Invited or Walk-In
- **RSVP** — Yes, No, Maybe, Pending
- **Attended** — Attended or Not Recorded
- **Gender** — Male or Female
- **Name search** — fuzzy match on last/first name

---

## 7. Reports

### Volunteer Application Status *(Overseer+)*

**Path:** Tools → Reports

A table of all volunteers showing their registration completeness. Volunteers with missing required fields are flagged so oversight can follow up. Filter by **Status** (All / Completed / Draft), **Gender** (All / Male / Female), or search by name or email.

### Garage Capacity *(Overseer+)*

**Path:** Tools → Reports → Garage Capacity tab 

A live dashboard showing how full each garage is, updated every 60 seconds from
the data submitted by counter volunteers.

#### Overview bar chart

At the top of the panel, a grouped bar chart shows every garage side-by-side:
- **Coloured bar** = latest submitted count from all entrances combined
  - Green = below 70% capacity
  - Amber = 70–90% capacity
  - Red = 90%+ capacity
- **Grey bar** = total capacity of the garage
- Hover over a bar for the utilisation percentage

#### Per-garage time-series charts

Below the overview, one chart appears per garage. Each chart shows how counts
have built up over the day in 15-minute buckets:

- **Stacked fills** — each entrance or section is a coloured band. The bands
  stack from the x-axis so you can see each entrance’s contribution to the
  total at a glance.
- **Bold total line** — sits on top of all fills and shows the combined count.
- **Dashed red line** — the garage’s capacity ceiling.
- Garages with no sub-locations (entrances) show a single shaded area.

> **15-minute buckets —** the horizontal axis shows one data point per
> 15-minute window. Within each window the highest count submitted by each
> volunteer is taken, then summed across all volunteers at that entrance.
> Charts therefore show the ‘peak state’ at each quarter hour, not a
> continuous curve.

#### Refreshing

- The chart auto-refreshes every **60 seconds** silently (charts stay visible;
  only the rotate icon on the refresh button spins briefly).
- The refresh pauses automatically when the browser tab is hidden and resumes
  with an immediate catch-up fetch when you switch back.
- Click the **↻ refresh button** next to the day picker at any time for an
  on-demand update.

#### Selecting a day

The day picker defaults to today if today is a convention day. Otherwise,
choose a day from the dropdown to view historical data.

#### Resetting counts *(Assistant Admin+, `counts.manageLocations`)*

The summary table below the charts includes a **Reset** button per garage.
This permanently deletes all `parking_counts` rows for that garage on the
selected day and cannot be undone. A confirmation dialog is shown first.

### Master Conflict Grid *(Overseer+)*

**Path:** Tools → Scheduling → Conflict Grid

A full cross-day view of every volunteer against every shift. Volunteer names
run down the left column (sticky, with a live search filter) and shifts run
across the top, grouped by convention day with color-coded department headers.

Each cell shows a status code:

- **X** — assigned, no conflicts
- **PC** — personal conflict (volunteer has a blackout overlapping this shift)
- **X/PC** — assigned during a blackout window (warning)
- **SC** — shift conflict (volunteer is assigned to overlapping shifts)
- **SC/PC** — both shift and personal conflict
- **DB** — assigned to overlapping shifts the shifts allow (double booking
  by crew, set in Timelines) — not a conflict, and not reported as a Time
  Overlap in Schedule Analysis

Toggle switches above the grid control visibility:

- **Show Personal Conflicts / Shift Conflicts Only** — hides or shows the
  yellow PC cells for unassigned slots
- **Show All Volunteers / Volunteers with Assignments Only** — expands the
  grid to include every active volunteer, making it easy to spot anyone who
  has not been scheduled

Hover over any column to see it highlighted as a translucent band. Day
boundary dividers and pastel background tints help visually separate the
three convention days.

#### Right-click context menu

Right-clicking any actionable cell opens a context menu with targeted actions.
Plain **X** cells (clean assignment, no conflicts) do not show a context menu.

- **SC cells** (shift conflict) — shows a "Remove from" option for each
  conflicting shift by name and day, so you can pick exactly which assignment
  to remove. Example: *Remove Sam Smith from Friday — "Lot A Ingress"*.
- **X/PC cells** (assigned during blackout) — shows "Remove from Shift" and
  "View Volunteer Blackouts".
- **SC/PC cells** — shows both sets of options above.

All removals prompt a confirmation dialog before executing. After confirmation
the grid refreshes automatically to reflect the change.

**View Volunteer Blackouts** opens an interactive read-only availability modal
showing the volunteer's blackout windows for all convention days on the existing
timeline visualization. No navigation away from the page is needed.

#### Schedule Analysis accordion

Above the conflict grid, a collapsible **Schedule Analysis** accordion
summarizes the AI-powered violation analysis for the current schedule.
See [Schedule Analysis](#schedule-analysis-overseer) for full details.

#### Quick navigation

The title bar includes a **→ Scheduler** button for fast navigation between
the conflict grid and the drag-and-drop scheduler.

---

## 8. Decently Sync

### Recruits *(3.15.0)*

**Path:** Tools → Recruiting → Recruits

From the year in the `recruits.first_year` setting (2027), nobody is active
in a department until the department **confirms** them, every year,
returning volunteers included. Each person has one **request** per
department per year. It starts when they answer **Yes** or **Maybe** to a
recruitment campaign, sign up with your department's link or choose your
department on the sign-up page ("Which department invited you?", after
email and password), ask to join while signed in, or you re-invite them.

*(3.16.5)* Each list is a collapsible section with a count. Lists that need
you start open; what you open or close stays that way while you work.
The **step bar** at the top shows every step with its count (hover for the
full name; highlighted where people wait on you); click a step to open its
list. Steps 1–5 always show; the other lists only when someone is in them.
Steps that aren't yours show a 🔒 and say whose they are when you hover:
for a department, steps 2–4 (their lists are view only); for Volunteer
Services, steps 1, 5 and Confirmed, counted across every department.

**Your department** (`department.approveVolunteers`):
- **Step 1 · Asked to serve** — **Approve** or **Decline** (or **Approve
  all**). Approved requests go out on your next **Export for Decently**.
- **Step 2 · With Volunteer Services**, **Step 3 · Waiting on the
  congregation** and **Step 4 · Approved by the volunteer's congregation
  (through the Decently app)** — waiting; nothing to do.
- **Step 5 · Ready to confirm** — after the Decently file comes back
  (**Import Decently file**), **Confirm** makes them active this year
  (**Confirm all** skips anyone whose answer is still Maybe). **Decline**
  takes them off for the year, and they can't ask again until you
  **Re-invite** them.
- **Not approved by the congregation** — shown only; nothing to do.
- **Not approved by Volunteer Services** — **Send again** to ask again.
- **Confirmed** *(3.16.4)* — **Remove for the year** (click twice) takes
  someone off this year's roster: they become inactive and move to
  **Declined by you**, where **Re-invite** brings them back. Shifts they already
  hold stay until you change them in the Scheduler. A confirmed person who
  later changes their answer to No or Maybe is flagged **Now says No** /
  **Now says Maybe**; nothing changes until you act.
- The detail line shows each person's answer **now** *(3.16.4)*, not the
  answer that opened the request.
- **Copy sign-up link** — your `/join/<department>` link.
- Anyone declined for the year is on no schedule and no email or text list.
  Changing their answer on an old invitation doesn't bring them back
  *(3.16.4)*; only **Re-invite** does. (Someone who only said **No** is not
  declined: a later Yes or Maybe opens their request again.)

**Volunteer Services** (`departments.approveVolunteers`) sees every
department's requests waiting on the convention, one row per person. With
several departments, **Approve** and **Decline** open a list of those
departments, none ticked. *(3.16.5)* At step 4, **Approve** on someone who
doesn't meet the requirements or has no standing set needs a second click
("… — approve anyway?"). The **Unassigned** list shows people who signed up
with no department (show only). Until the app replaces Decently, the
Decently files do the same job.

### Role standards *(3.16.0)*

**Path:** Tools → Department → Department Settings → **Roles** (`department.manage`)

3.16.1: the Roles tab is one accordion — **Department standards** at the
top, then **Department-wide roles** and a section for every crew. Open a
section to see its roles; **Add Role** and the pen (**Edit**) open the role
form in place, standards included (**Use department standards**, or the
role's own ways in).

Who may serve in each role. Standards are a list of **ways in**: everything
in a way in must hold, and a person qualifies through any one of them.
Conditions: brother or sister, minimum and maximum age (on the first
convention day), any one of the ticked assignments, minimum stamina, and a
yearly level that only Volunteer Services sees.

- **Department standards** apply to every role except those with their own.
  *(3.24.0)* **Who may serve**, under the ways in, says the result in words.
  **Save department standards** works once something has changed; until you
  save, the section header shows **Unsaved changes**.
- **A role's own standards:** open the role (the pen), turn **Use department
  standards** off and change its ways in, which start as a copy of the
  department's. They **replace** the department's for that role; they don't
  add to them. **Save role and its standards** keeps both. The roles list
  marks such a role **Own — replaces the department's**. Turning the switch
  back on and saving returns the role to the department's. A local
  arrangement is best set up as a role of its own.
- *(3.24.0)* A yellow mark shows a way in that leaves out the yearly level.
  Saving changed standards with one, or with no ways in (anyone may serve),
  asks you to confirm.
- Retired roles are hidden; **Show retired roles** (in a crew's section)
  lists them, and **Delete checked** removes the ticked ones that aren't
  used this year (past years keep the roles they used).
- **Recruits** flags each request: **meets requirements** (and which roles)
  or **fits no role** with what they miss, and **Under 18 — your call**.
  The app never tells the person; the department does.
- **Scheduler:** a seat whose role standards someone doesn't meet can't take
  them — the box offers a seat here of a role they fit, **Add a role**, or
  Return to Pool. Schedule Analysis lists anyone already seated in such a role.

**Decently history** lists every export and import (who, when, the file and
the counts). Open one to search it or download it as CSV, or **Compare** an
export with an import: sent and approved, sent but not returned, returned
but never sent, and not in the app. *(3.17.0)* **Download original** gives
the file exactly as it was exported or imported; the app keeps it in its own
private storage. When the next year is started, the closed year's files and
the names in its runs are removed; the runs and their counts stay.

Every volunteer — new or returning — must be sent to Decently and approved
there each convention year before they can be scheduled. When a new year
starts, everyone's export and approval flags are reset.

The usual paths into a year:

1. A volunteer gets a [recruitment campaign](#recruitment-campaigns) and
   replies **Yes** or **Maybe**, **or** registers on their own (walk-up),
   **or** is entered by oversight.
2. They go out on the next **Export to Decently**.
3. Decently approves them, and the next **Import from Decently** makes them
   active and available for scheduling.

Someone can also join through Decently first: their row shows up in the
import with no match, and you can create their account from there.

**Per department (3.0).** Decently is run by **Volunteer Services** for
every department. Volunteer Services staff pick the department at the top of
the export and import pages; the export file is named
`DecentlyExport_<department>_<date>.csv`. An import matches against every
volunteer on the site: matched people who aren't yet in that department are
shown **New to <department>** and become members when you apply it, and
accounts created from an import join that department. A department's own
admins can still run Decently for their own department.

### Export to Decently *(Admin)*

**Path:** Tools → Recruiting → Export to Decently

Downloads a CSV (the same 8 columns as before) of volunteers to send to
Decently, then marks them as exported. A volunteer with a completed
registration who hasn't been exported this year is included when:

- their most recent reply to one of this year's recruitment campaigns is
  **Yes** or **Maybe**, or
- they have no reply to one and joined this year (walk-up registration or
  entered by oversight).

A **No**, or [Not approved for parking](#volunteer-account-oversight-assistant-admin),
leaves them out. If nobody qualifies, the page says why — for example, that
no campaign this year is flagged as recruitment.

*(3.15.0; page and tour wording 3.21.0)* In years with **Recruits**, the
export holds the requests you approved there that haven't been sent yet, and
downloading moves them to step 3 (waiting on the congregation).

### Import from Decently *(Admin)*

**Path:** Tools → Recruiting → Import from Decently

Upload an approved volunteer CSV from Decently. The system matches records
by name, email and phone, and nothing changes until you click
**Apply Import**. Then:

- **Matched** volunteers are marked approved and made active — except:
  - a volunteer whose latest recruitment reply is **Maybe** is approved but
    stays inactive until they reply **Yes** (held);
  - a volunteer marked **Not approved for parking** stays inactive.
  The result lists how many were held.
- **Volunteers not in the file** — Decently dropped them — are made inactive
  and lose their Decently approval, so a later **Yes** can't reactivate them.
  Decently can drop someone mid-year when their standing changes.
- **Rows with no match** can be turned into new accounts. These are marked
  approved and active straight away, and you can send each one a welcome
  link to finish their profile.

*(3.15.0; page and tour wording 3.21.0)* In years with **Recruits**, the
import answers the requests instead: people in the file move to step 5,
people you sent who aren't in it are marked not approved by the congregation,
and nobody is made active — you confirm people on Recruits.

---

## 9. Administration

### Department Settings *(department.manage)*

**Path:** Tools → Department → **Department Settings**
(`/oversight/tools/department`) · needs `department.manage` *(3.8.0;
given to every position that could manage crews)*.

The page has five tabs *(3.12.1; Crews and Roles 3.16.1)*; the open one is
in the address (`#department`, `#setup`, `#crews`, `#roles`, `#messaging`),
so a reload or a link opens the same tab.

**Department**

- **Name** — shown in the department switcher. Must differ from every other
  department's name.
- **Icon** — shown in the site header for everyone signed in to the
  department (signed-out pages keep the car). Same picker as crew icons;
  **No icon** shows the car. A preview beside Save shows the header.
- **Description** — up to 255 characters.

**Save department** applies at once for you; everyone else sees a new name
or icon within five minutes.

**Setup** — a card per setup page you can open, with a count: Crews &
Roles (crews, department roles), Positions (positions, people holding
one), Layers of Oversight, Locations & Tasks and Shift Alerts (this
convention year), Schedule Rules (rules on) and Capacity Alerts (rules on).
A card with nothing set up is yellow and says **Not set up yet**. Venue,
time zone and the site's lists are convention-wide and stay on System
Variables.

**Messaging** — the department's **defaults**. A note at the top says so:
crews can override the wording of their own texts and schedule lines on
[Crew Messages](#crew-messages), and anything a crew leaves blank uses the
wording here. Everything is in accordions, closed at first:

- **Scheduling** *(Department only)*:
  - **Combine 15-minute reminders** *(3.9.0)* — 0 to 60 minutes (default
    30). A volunteer whose shifts start within this many minutes of each
    other gets one 15-minute reminder listing them all, sent 15 minutes
    before the first. 0 combines only shifts that start at the same time.
    Meetings always get their own text. See
    [Shift Alerts](#shift-alerts-overseer).
  - **Back-to-back gap** *(3.12.0)* — 0 to 60 minutes (default 15). The
    Scheduler marks a person's shifts as back-to-back when the next one
    starts this many minutes or less after the last one ends; see
    [Back-to-back shifts](#back-to-back-shifts-3120). Each crew's
    long-stretch limit is on the Crews form.
  - **Scheduling needs an Enhanced account** *(3.14.0; on for Parking)* — the
    Scheduler won't place anyone with a Standard account (no password); see
    [Pool pill behaviour](#pool-pill-behaviour).
  - **Save scheduling** saves these; a new reminder window applies from the
    next minute, and the Scheduler picks up the rest on its next load.
- One accordion per message group *(3.10.0; needs
  `departments_own.messages.manage`, given to everyone with
  `department.manage`)*: **15-minute reminder** (the 15-minute text, the
  combined reminder's opening and per-shift block, the "who you relieve" and
  first-shift lines), **End-of-shift reminder** (the end-of-shift text, the
  "who relieves you" and last-shift lines), **Schedule pages** *(3.11.0)*
  (the With you / Before you / After you headings and the first / last-shift
  lines on schedules), **Scheduler callouts** *(3.12.0)* (the
  back-to-back, stays-on and long-stretch tooltips and drop notes; *3.14.0*
  the needs-an-Enhanced-account note), **Account messages** *(3.14.0)*
  (the [phone-sharing message](#phone-sharing-message-3140), the finish
  your account link from the home page and, *3.23.0*, the welcome and
  set-your-password messages, each with an email subject) and **Account
  pages** *(3.23.0)* (what people read when a link was sent, couldn't be sent
  or has expired, or a temporary password no longer works). *3.25.0* adds the
  Google sign-in emails and page to both. Each
  heading says **Crews can override** or **Department only**, and how many
  of its messages have been reworded.

  Each box shows the text in use and where it comes from (department wording
  or built-in), the placeholders it may use (click one to insert it), a
  preview with sample details, and a warning for a `{name}` the message
  doesn't know (it would be sent as typed). **Save**, or **Clear** to go
  back to the built-in text. A line left blank is left out of the text.

### Crew Messages

**Path:** Tools → Messages → **Crew Messages**
(`/oversight/tools/crew-messages`) · needs `crews_all.messages.manage`
(every crew; given to everyone with `eventTypes.manage`) or
`crews_own.messages.manage` (the crews you **own**: those you hold a
lead-tier seat on this convention year, or every crew if you hold a
department admin position) *(3.10.0)*.

Pick a crew, then give it its own wording of the 15-minute and end-of-shift
texts — e.g. Security's end-of-shift text: "Hand your radio to the next
volunteer at the meet-up point." Same editor as Department Settings →
Messaging; each box says whether the text in use is **This crew's wording**,
the **Department wording** or **Built-in**, and **Clear** goes back to the
department's wording (or the built-in). The combined reminder's opening is
department-wide only. Which texts the crew gets is set on
[Crews](#crews-assistant-admin) → Texts and schedules. *(3.11.0)* The
**Schedule pages** group words the with / before / after-you headings and
the first / last-shift lines on schedules.

### Convention Years *(convention admins)*

The app works in one active convention year at a time. Earlier years are
kept for reference.

#### Starting the next year

From **September 1**, convention admins are asked **"Has the next convention
year begun?"** when they open a page (`convention.startYear`; grant it with
`node scripts/grantConventionAdmin.js <email>`).

1. Click the convention dates on the calendar — setup days and program days.
   They show under **Selected dates**.
2. Under **Bring forward**, choose what to copy from this year (all on by
   default):
   - **Locations & Tasks**, with sub-locations and capacity alert rules
   - **Session & shift structure**, matched to the new dates
   - **Reset sign attachments to "planned"**
3. Click **Continue** and check the summary. Each new date is matched to this
   year's day the same number of days before the last convention day, so
   setup days line up with setup days. A date with no match gets an empty day
   labelled with its weekday.
4. Click **Start <year>**.

Starting a year:

- closes the current year — it becomes read-only;
- marks every volunteer inactive for the new year (their status, crews and
  recruitment replies for the closed year are kept);
- creates a convention day for each date, without program times — set those
  in [Timelines](#timelines-overseer), where you can also fix a date;
- copies what you chose, moving shift alert schedules by the same number of
  days the convention moved, and keeping the venue and time zone;
- snapshots everyone's positions and the oversight structure, then resets
  every member to their department's default position, removes individual
  permissions and clears the people from the oversight structure. Nobody keeps
  access unless you tick them (convention admins stay convention admins). Use
  **Copy from last year** on the Positions and Oversight Structure pages to
  bring people back;
- clears the congregation list, so a new one has to be put in;
- asks everyone to check their details at their next sign-in.

Click **Not yet** to hide the prompt until you next sign in. Everyone else
sees a banner that the site may not be on the current year yet and to
contact an admin. Neither appears on the demo site.

#### Viewing a past year

*(3.18.0)* Timelines, Locations & Tasks, Rendezvous Points, Shift Alerts,
Reports, Attendance Report, the Scheduler and the Invitation Tracker have a
**Year** picker. It lists only the convention years that exist and shows up
once there is more than one. Choosing an earlier year shows a banner —
**Viewing <year>** — with a link back to the current year. Nothing can be
saved while viewing a past year: buttons that would change data are blocked,
and the server refuses changes to records that belong to a closed year.
Lessons Learned from closed years are locked the same way.

What each page shows for a past year:

- **Scheduler** — that year's days and schedule. The pool lists everyone who
  was active in your department that year, with the crews and positions they
  had then. Nothing can be dragged or published, and Undo / Redo don't show.
- **Timelines** — that year's days, shifts and seats; seats of roles that
  were retired since still show the role's name.
- **Reports** — every chart is for the year picked. A past year counts the
  people active that year and their crews that year. Ages are counted as of
  each year's first convention day, for the current year too.
- **Invitation Tracker** — only that year's campaigns and invitations.
- **Attendance Report, Shift Alerts, Rendezvous Points, Locations & Tasks** —
  that year's days, schedules, meet-up points and locations.

#### SharePoint folder per year

Published files (schedules, sign maps, Lessons Learned) go to a folder named
for the active year — **<year> Convention Parking/Documents for
Distribution**. The Maps page reads from the same folder. Until the new
year's folder has files, Maps keeps showing the last maps it synced.

### To-Do List *(Overseer+, 3.34.0)*

**Path:** Tools → Department → To-Do List

What your department's oversight has to do this year. Everyone in oversight
sees the same list. The dashboard shows how many items are open, overdue and
yours, with the next three.

- **Add something:** type it under **What needs to be done?** and press **Add**.
  **Details…** also lets you set a due date, choose who is on it, and tick
  **Do this every year**.
- **Open an item** by clicking its title. There you can read its details, **Add
  note** ("called, waiting to hear back"), **Edit** or **Delete** it.
- **Done:** tick the box. Untick it on the **Done** tab to open it again.
- **Mine** shows the open items you are on. What is due soonest comes first.
- **To Lessons Learned** starts a new lesson with the item's text and notes
  filled in. Nothing is saved until you press **Submit** there. It makes a copy:
  the item stays on the To-Do List until you mark it done.

Overseers and up can add items and notes, mark things done, and edit, assign or
delete anyone's items (`todos.manage`). Someone given only `todos.view` can
edit and delete just their own. Deleting takes the item's notes with it and
can't be undone, so mark finished items done instead.

**At the start of a new year** the list is empty. A **From 2026** panel (named
for the year) shows what was left open last year and what is done every year.
**Bring into** adds one to this year's list as a new open item, without its old
due date or person. Nothing comes over by itself. Past years can be read with
the year picker but not changed.

The site doesn't text or email anyone about the list. It is separate from the
action items on the Notes Report, which belong to one volunteer's note.

### Oversight Structure *(Admin)*

**Path:** Tools → Department → Layers of Oversight

Define the reporting structure shown on every volunteer's home page dashboard.

#### Building the tree

- Click **Add root node** to create a top-level position (e.g. Head Overseer).
- Use the **+** button on any row to add a child node beneath it.
- Enter a **role title** (e.g. "Area Overseer") in the text field and select
  the volunteer who holds that position from the dropdown. Leave the volunteer
  unassigned to show the title as a placeholder.
- Use **↑ / ↓** to reorder a node among its siblings.
- Use **→ (Indent)** to make a node a child of the previous sibling.
- Use **← (Outdent)** to promote a node up one level (makes it a sibling
  of its current parent).
- Use the red **✕** button to delete a node. Its children are automatically
  promoted to the deleted node's level.
- Click **Save order** when finished. All changes (new nodes, reorders,
  edits, deletions) are persisted in one save operation.

> New nodes are assigned temporary IDs until Save is clicked. If you delete
> an unsaved new node before saving, it is removed without any DB write.

#### What volunteers see

The oversight structure appears as a read-only indented tree in the **Oversight Structure**
card on the home page dashboard. Phone numbers render as tap-to-call links on
mobile. The tree is visible to all authenticated users regardless of role.

---

### System Variables *(Assistant Admin+)*

**Path:** Tools → Convention-Wide → System Variables

Manage the dynamic vocabulary lists used across the application. Changes
take effect immediately for all users.

#### Convention venue & time zone

The card at the top sets the **convention time zone** for the active
convention year. Every time on the site follows it: when shift reminders go
out, what counts as "today", and times in texts, emails and PDFs (see
[Access](#access-departments-positions-and-permissions) for how times are
shown). Convention admins edit it (`convention.manageDays`); others see it.

- **Set to convention city** — enter the venue's city, state and ZIP and
  click **Look up**; the app finds the time zone (Google) and shows it for
  confirmation, e.g. "Eastern Standard Time (EST, UTC−5)".
- Or **choose manually** from the US zones (Eastern, Central, Mountain,
  Arizona — no daylight saving, Pacific, Alaska, Hawaii).

Each convention year has its own venue and zone; starting the next year
copies them. Until one is set, the zone is Eastern.

The venue's city also sets the **dashboard weather** (3.3.2): the server
finds the city (Open-Meteo, matched by ZIP, then state) and shows its
forecast, refreshed every 30 minutes. With no city set it shows Albany, NY;
if the city can't be found, the widget says "Weather unavailable". During a
weather-service outage the last forecast stays up for up to 6 hours, marked
"Updated *time*".

#### Accounts *(3.14.0)*

**Allow Standard accounts (no password)** — for every department. Convention
admins change it (`convention.manageDays`); it saves when you flip it and
applies within 30 seconds. It starts **off**:

- Create Profile shows one plain **Create account** card, with no Standard /
  Enhanced wording; the Standard sign-up pages send people to it.
- Someone who signs in with an email that has no password is offered only
  **Upgrade Account**.
- Someone with a Standard account who answers **Yes** or **Maybe** to an
  invitation is asked to set a password (see
  [Answering invitations](#answering-invitations)).

Turning it on brings the Standard account back everywhere. Whether a
department's Scheduler needs an Enhanced account is the department's own
switch on Department Settings.

#### Phone-sharing message *(3.14.0)*

Once each convention year, everyone gets a text (if they can be texted) and
an email saying that the people working next to them see their phone number,
with a link to the switch on My Account. It goes out the first time one of
these happens: they finish registering or set their first password, answer
**Yes** to an invitation, or are on a published schedule. It's skipped for
anyone who already answered the sharing question this year (on registration
or by saving My Account). The wording is the department's **Account
messages** on Department Settings.

#### Location Classifications

Labels used to categorise parking locations on the Locations page:
- **Parking Garage** — multi-storey structure with named floors/entrances
- **Parking Area** — surface lot
- **Kingdom Hall** — Kingdom Hall with desk positions
- **Desk / Station** — operations desk or volunteer station

Classifications control which **sub-location types** appear in the type
dropdown when you add entrances or sections to a location (e.g. Floor and
Column are only offered for Parking Garage locations).

#### Sub-location Types

Labels for named positions within a location (e.g. Entrance, Exit, Floor,
Column, Aisle, Desk). Each type can optionally be restricted to a specific
classification via the **Applies to** column:
- Blank *(All classifications)* — appears for every location regardless of type
- Set to a classification — only appears for locations of that type

#### Managing entries

- **Add** — type a name in the bottom row and press Enter or click Add.
- **Edit** — click the pencil icon to edit a name inline. Press Enter or click
  Save to confirm, Escape to cancel.
- **Active / Inactive** — click the status badge to toggle. Inactive entries
  are hidden from pickers but their data is preserved.
- **Delete** — permanently removes the entry. Blocked with an explanation if
  the entry is still referenced by locations or sub-locations — deactivate
  it instead.

> **Tip:** Adding a new sub-location type from the Locations page (via
> **+ Add new type…** in the type dropdown) is equivalent to adding it here.
> Both update the same vocabulary list.

---

### What's New *(everyone, 3.28.0)*

**Path:** the link next to the version number at the bottom of every page

What changed on the site, newest first, showing each person only what concerns
them. After an update, the dashboard shows a notice until they open the page or
click **Dismiss**.

### Yearly Details Check *(3.27.0)*

At their first sign-in of the convention
year, everyone is asked to confirm their details before using the site: one
click if nothing changed, or **Change Something** to correct them. They choose
their congregation again if it isn't on the new list. Recruits and Edit
Volunteer show who hasn't checked, each with a filter. When someone tells you
their details are right, use **They told me it's right** on Edit Volunteer.

### Congregations *(Convention admin, 3.26.0)*

**Path:** Tools → Convention-Wide → Congregations

The congregations attending, which volunteers choose from when they sign up or
edit their account.

- **Add One:** name and state.
- **Upload a CSV:** with the columns **Congregation** and **State**, in any order
  (without headings, name first and state second). A preview shows what is new,
  what is already there, rows with a problem, and new names that look like one
  already listed. Nothing is saved until **Save These Changes**. An upload never
  renames or deletes. From an Excel workbook, use Save As → CSV first.
- **Mark the ones that aren't in this file as not attending** is off unless you
  tick it.
- **Attending** off stops offering a congregation. Volunteers who have it keep it.
- **Edit** corrects a name or state here and on the records of the volunteers who
  have it.
- **Delete** works only when no volunteer has it.
- **Volunteer counts:** this year's people (they confirmed their details, asked to
  serve or are active) beside everyone on file. After a rollover this year's count
  starts at zero.
- **Download CSV** gives the whole list in a layout you can change and upload.
- **A new list every year (3.27.0):** starting a convention year marks every
  congregation not attending, and **Start a New List** does it by hand. Until
  the new list is ready, volunteers choose from every congregation the site
  knows, or type one under **Congregation not listed?** (known names that look or
  sound alike are offered), and convention admins see a banner. Uploading a CSV makes it ready, and so do
  **Use Last Year's List** and **The List Is Ready**.
- **Volunteers Not Matched** lists people whose congregation isn't attending.
  **Change** moves everyone with that text to the right one. The dashboard shows
  how many there are. Decently uses the same list, so the export leaves them out
  and names them, and Recruits marks them. They choose again at their next
  sign-in, or correct them on Edit Volunteer (3.29.0).

### Magic Links *(Admin)*

**Path:** Tools → Volunteers → Magic Links

Manage passwordless login tokens for shared operational accounts, such as
the counting account used at parking-lot count stations. A magic link lets
someone scan a printed QR code and land in a signed-in session without
typing a password — useful for a shared station where re-entering the
count account's credentials on every shift handoff is impractical.

#### How it works

- Each token is a long random string. Only its SHA-256 hash is stored in
  the database — the raw token is shown once, at generation time, and
  cannot be recovered afterward. If it's lost, revoke it and generate a
  new one.
- Tokens never expire on their own. They stay valid until someone revokes
  them from this page.
- Scanning a valid token's link signs the person in exactly as if they'd
  typed that account's password — same positions, same permissions, same
  session behavior (including the counting-account prompt that forces the
  count-station setup panel on first use after login).

#### Generating a new link

Click **New link**, pick the account and give it a label (e.g. "Lot A Count
Station"). The link and a scannable QR code are shown **once**: print or save
them then, because the same link can't be shown again. The page refuses to
create a link for:
- someone who isn't a member of your department;
- a convention admin (unless you are one);
- anyone holding a permission you don't hold yourself.

Revoking the link that's on screen clears it. Links can also still be made
from the server with `node scripts/generateMagicLink.js <email> [label]`.

#### Managing existing links

The Magic Links page lists every token that's been generated, across all
volunteers, most recent first: who it belongs to, its label, when it was
created, when it was last used, and its current status (**Active**,
**Expired**, or **Revoked**).

- **Revoke** — immediately invalidates a token. Anyone who scans that QR
  code afterward sees an "invalid or has been revoked" message instead of
  being signed in. This cannot be undone — generate a new link if the
  station needs one again.

> **Tip:** If a printed QR code is ever lost, damaged, or you're not sure
> who's had access to it, revoke it here and print a fresh one. Because
> each token is independent, revoking one doesn't affect any other links
> generated for the same account.

---

## 10. Positions Reference

The positions each department starts with, and what they hold by default.
A department can change any of them, add its own, or give single
permissions to individuals; the [Positions page](#positions-assistant-admin)
always shows the real picture.

| Position | Tier | Holds by default |
|---|---|---|
| **Volunteer** | 1 Basic | Own schedule and account, schedules, maps, the Sign Library and Sign Map (view), blackouts. Everyone who finishes registering gets it |
| **Desk** | 2 Lead | Volunteer, plus attendance check-in and creating volunteer accounts |
| **Keyman** | 2 Lead | Volunteer, plus leading a shift (crew roles that need *Lead shifts*), volunteer info, attendance, contact directory, meet-up points, submitting lessons |
| **Overseer** | 3 Oversight | Keyman, plus editing volunteers, notes, Timelines, the Scheduler, locations, signs and the Sign Map, campaigns, shift and capacity alerts, the To-Do List |
| **Assistant Admin** | 4 Admin | Overseer, plus publishing schedules, positions for people, archiving volunteers, Decently, System Variables |
| **Admin** | 4 Admin | Assistant Admin, plus editing positions themselves and Schedule Analysis Rules; the department's admin |
| **Sign Placement** | 2 Lead | Managing signs and publishing the sign map (`signs.manage`, `signs.publishMap`) |
| **Parking Counter** | 2 Lead | Recording vehicle counts (`counts.log`); a counting account's only position |

Above the departments:
- **Convention admins** can do everything in every department, and alone
  manage convention days and sessions and start the next convention year.
  Granted with `node scripts/grantConventionAdmin.js <email>`.
- **Volunteer Services** staff (its Assistant Admins and Admins, while
  working in Volunteer Services) run Decently for every department and see
  everyone on People & Departments.

The fifth tier, **Convention**, is for convention admins only and can never
be granted by a department.

---

## Tips and Gotchas

**Starting a convention year can't be undone from the app.** Check the date
summary before clicking **Start <year>**. Dates can be fixed afterward in
Timelines, but the old year is closed and every volunteer is set inactive.

**RSVP links are unique to each volunteer.** Don't forward someone else's
invite link — the response will be recorded against the wrong person.

**Revoked invitations can be reinstated** as long as the volunteer hasn't
already responded. If they have responded, the response is preserved even
after reinstatement.

**The 24-hour cooldown on Send Reset Link** is per-channel. Email and SMS
have independent cooldowns, so you can send an email and an SMS within the
same day without hitting the limit.

**Walk-ins in the Check-In Tool** are recorded against the shift even if the
volunteer wasn't originally invited. They appear with a "Walk-In" badge in
the Attendance Report.

**Position and permission changes apply on the next page load.** If you
change someone's positions or individual permissions, they see the change the
next time they open or refresh a page; no need to log out.

**Soft-deleted volunteers are not gone.** Deleting a volunteer via the oversight
panel sets their status to "deleted" — all their data is preserved and they
can be reinstated at any time.

**Blackouts do not remove existing assignments.** Adding a blackout window for
a volunteer who is already scheduled does not un-assign them — it only prevents
future drops into overlapping slots. Existing assignments will gain a `⚠`
conflict badge so you can review them.

**Re-running analysis after schedule changes:** the analysis caches results by
schedule hash. If you add or remove assignments or blackouts, the next Run
Analysis call detects the change and runs fresh. The "unchanged" indicator in
the accordion header means the grid is identical to the last run — no need to
re-run.

**Conflict overrides are not saved as a flag.** Choosing "Place Anyway" places
the volunteer normally. The `⚠` badge persists as long as the conflict exists
in the tracker, but there is no separate "conflict acknowledged" record in the
database.

**Meeting shift T-15 alerts use a day-broadcast model.** When a meeting shift
fires a T-15 alert, it goes to every volunteer with a crew assignment on that
convention day — *except* those whose crew shift overlaps the meeting window.
Those volunteers are "scheduled elsewhere" and receive their normal crew alert
instead. No individual assignment to the meeting shift is needed; attendance
at the meeting is implied unless the crew shift takes precedence.

**SMS check-in requires a T-15 alert to have fired first.** Volunteers can only
check themselves in via SMS (`CHECK` or their shift code) after the T-15 reminder
has been sent for their shift. If they text in before that, they receive a message
telling them they will be checked in automatically when the T-15 goes out. This
prevents advance check-ins from being recorded hours before the shift.

**Deleting a shift, session, or convention day is permanent and cascades completely.** The confirmation dialog describes everything that will be removed. For a shift this includes: all location assignments, scheduler slot assignments, SMS alert history, attendance records, and invitations. A session additionally removes all shifts under it and their child data. A convention day removes everything under all its sessions. There is no undo — if you need to temporarily hide a shift, consider leaving it in place rather than deleting it.

**Shift alert fire time accepts both 24-hour and 12-hour format.** When creating or editing a shift alert schedule, you can enter the fire time as `19:30` or as `7:30 PM` — both are accepted. The stored value is always converted to UTC automatically. If you see an unexpected time on a schedule card after saving, check that you entered AM or PM correctly when using the 12-hour format.

**The All Upcoming category sends one message per volunteer, not one per shift.** When you fire an `all_upcoming` schedule, each volunteer receives a single SMS summarising every upcoming shift they're assigned to. Custom override templates for this category should include the `{shifts}` placeholder — it expands to a bullet list of shifts (`- Fri Aug 7, 7:00 AM - Ingress`). Without `{shifts}`, the message will send but contain no shift details; the editor warns when this is the case. `next_day` and `same_day` still send one message per shift.

**Replies with shift codes only register attendance after a T-15 alert.** The volunteer's reply with their shift code (e.g. `FRIN`) only registers as an attendance check-in if the T-15 reminder has already been sent for that shift. Replies after `next_day` or `same_day` alerts fall through to the freeform inbound pipeline and surface as notes — they don't record attendance. The default templates have been updated to reflect this; if you write a custom override for `next_day` or `same_day`, avoid implying the code-reply will confirm attendance.

**Twilio inbound webhook must be set on the Messaging Service, not the phone number.**
If SMS replies stop reaching the server, check the Albany Parking Messaging Service
settings in the Twilio console (Messaging → Messaging Services → Albany Parking →
Settings → Inbound messages → Request URL). The number-level webhook is overridden
by the service and has no effect.

**Inbound SMS from unknown numbers** prompt the system to reply asking for the sender's name and alert overseers automatically. The message is still logged and surfaces in the Notes Report once a volunteer match is established.

**Editing a shift alert schedule's fire date clears its send history.** If you change `fire_date` on an existing schedule, its `shift_alert_log` entries are cleared automatically so the corrected date fires cleanly to everyone. Without this, a schedule that fired once under a wrong date would treat everyone as "already sent" and silently skip them when it re-fires on the corrected date — changing only the name, category, or other fields does not clear history, only a change to the date itself does.
