# Database Reference

Schema reference for the SQL Server 2025 database behind Albany JW Parking
(self-hosted since 3.22; it was Azure SQL before).
Migrations live in `scripts/migrations/` — one file per change, targeting both
the production and demo schemas, with `GO` between batches.

---

## Database

SQL Server. Connection pool managed in `lib/sql.js` with:
- Stale-pool detection (error handler nulls `_pool` to force reconnect)
- Keep-alive ping every 3 minutes (from when Azure dropped idle connections after ~4 min)
- Retry with exponential backoff on transient errors
- **Demo pool** — lazily initialized on first demo request using SQL auth
  (`<demo-db-user>` user). `AsyncLocalStorage` routes all queries automatically;
  `dbo.` prefixes in SQL strings are rewritten to `demo.` at runtime.

Schema highlights:
- `volunteer_in` — core volunteer table (registration, contact)
  - The six `crew_*` BIT columns were dropped in 3.8.2
    (`drop_legacy_seat_columns.sql`); crew membership is `volunteer_crews`.
- `volunteer_crews` *(3.3.0)* — who is on which crew: `volunteer_id` FK →
  `volunteer_in`, `category_id` FK → `scheduler_categories` (both ON DELETE
  CASCADE), `department_id` (the crew's department; `rls_department`),
  `added_by` (volunteer id, nullable), `added_at`. PK
  `(volunteer_id, category_id)`. A person may be on crews in several
  departments; each department sees its own rows.
- `scheduler_categories.short_label NVARCHAR(12) NULL` *(3.3.0)* — a crew's
  abbreviation (e.g. `L&G`); blank = first four letters of the name.
- `scheduler_categories.icon` and `departments.icon NVARCHAR(60) NULL`
  *(3.7.0, `crew_icons.sql`)* — a Font Awesome solid icon name such as
  `fa-sign-hanging` (the page adds `fa-solid`); NULL = none. A department's
  icon is shown in the site header (NULL = the car). The app keeps only
  values shaped like an icon name (`normalizeIconName()` in `lib/dbSync.js`).
- `departments.t15_combine_minutes INT NOT NULL DEFAULT 30` *(3.9.0,
  `t15_combine_minutes.sql`)* — a volunteer's crew shifts starting within
  this many minutes of each other share one 15-minute reminder text; 0 =
  only shifts starting at the same time. Check
  `CK_<schema>_departments_t15_combine`: 0–60. Set on Department Settings.
- `departments.back_to_back_gap_minutes INT NOT NULL DEFAULT 15` *(3.12.0,
  `back_to_back_shifts.sql`)* — two of a person's shifts on one day are
  back-to-back when the second starts this many minutes or less after the
  first ends (Scheduler badges, Schedule Analysis). Check
  `CK_<schema>_departments_b2b_gap`: 0–60. Set on Department Settings.
- `departments.schedule_requires_account BIT NOT NULL DEFAULT 0` *(3.14.0,
  `account_switches.sql`; on for department 1, Parking)* — the Scheduler
  places only people with a password (`saveSlotAssignment()` refuses
  `no_account`). Set on Department Settings → Messaging → Scheduling.
  - Access comes from positions (`positions`, `member_positions`,
    `position_permissions`), not from this table. The old role and the
    `extra_signs_placement` / `extra_parking_count` flags were dropped by
    `drop_roles.sql` (3.0, phase 3d-8f); those flags are now the Sign
    Placement and Parking Counter positions.
- `invitations` — per-volunteer invite records with token, RSVP, batch link,
  and `response_other` (free-text "Other" input for dynamic RSVP)
- `invitation_batches` — campaign metadata; `response_config` (JSON, nullable)
  stores dynamic RSVP configuration (type, options, allowOther, question)
  - `is_recruitment BIT DEFAULT 0` — Yes / Maybe replies put the volunteer on
    that year's Decently export
- `convention_years` — one row per year: `year` PK, `status`
  (`active` | `closed`), `first_date`, `last_date`, `started_by`,
  `started_at`, `closed_by`, `closed_at`, and the venue and time zone
  (`venue_city`, `venue_state`, `venue_zip`, `time_zone` IANA name,
  `time_zone_source`, `time_zone_set_by`, `time_zone_set_at`; set on System
  Variables, read by `lib/conventionTime.js`). A filtered unique index on
  `status = 'active'` allows one active year. Read through
  `lib/conventionYear.js` (`getActiveYear()`); written by
  `startConventionYear()` in one transaction.
- `shift_alert_schedules` fire time — `fire_time_local TIME(0)` is the
  burst alert's fire time as a convention clock time on `fire_date` (like
  shift times); `alertScheduler.scheduleFireAt()` turns it into a moment in
  the convention's time zone. The old `fire_time_utc` is left NULL on save
  and goes once 3.0 has shipped.
- `volunteer_year_status` — per-volunteer snapshot taken when a year closes.
  PK `(volunteer_id, year)`; `was_active`, `recruitment_response`,
  `response_other`, `response_batch_id`, `responded_at`,
  `decently_exported_at`, `decently_imported_at`, `was_disapproved`,
  `snapshot_at`.
- `volunteer_in` year columns
  - `registration_completed_at DATETIME2(0)` — first time registration was
    completed; decides whether a volunteer with no recruitment reply joined
    during the year (Decently export)
  - `disapproved_year INT`, `disapproved_by`, `disapproved_at` — "not
    approved for parking" for that year; keeps the volunteer inactive
    whatever Decently imports or recruitment replies say. Cleared when the
    volunteer is reactivated.
- `convention_days → sessions → shifts` — scheduling hierarchy
  - `convention_days.program_start / program_end` are nullable: days created
    by the year rollover have no times until they are set in Timelines.
  - `shifts.is_meeting BIT` — crew-agnostic meeting shift; no category,
    no schedule assignments. Appears in a dedicated Meetings column in the
    Scheduler and uses `MT` SMS code prefix. T-15 alerts broadcast to all
    day volunteers not scheduled elsewhere during the meeting window.
  - `shifts.has_keyman / has_keyman_asst` and `shifts.volunteer_need` were
    dropped in 3.8.2; seats come from `shift_role_slots`.
  - `shifts.category_id INT FK → scheduler_categories` — links each crew
    shift to a scheduler category (NULL for meeting shifts). Replaced the
    former `department` (NVARCHAR) and `event_type_id` (INT FK) columns.
  - `schedule_assignments.vol_min / volunteer_need / vol_max` were dropped
    in 3.8.2 — a location's numbers are its `shift_role_slots` rows (reports
    sum `target_count`)
  - `crew_roles` (3.4.0) — a crew's roles (`category_id`) or the
    department's (`category_id` NULL): `name`, `short_label`, `tier`
    (`lead` / `assistant` / `member`), `duties`, `required_permission` **or**
    `required_position_id` (at most one), `default_count`, `color`, `icon`,
    `sort_order`, `active`, `department_id`. A new location gets each active
    role's `default_count` seats.
  - `crew_role_overrides` (3.4.0) — a crew's own `duties` for a
    department-wide role; PK `(role_id, category_id)`
  - `shift_role_slots` (3.4.0) — per location (`schedule_assignment_id`)
    and role: `min_count` / `target_count` / `max_count`. The Scheduler
    draws `max_count` seats of the role (indexes 0..max−1); Min and Target
    colour them required / ideal. Cascades on location delete. Schedule
    Analysis reports a role below its Min (`missing_lead` for the lead tier,
    else `understaffed`).
  - `shift_double_booking` — which crews (`scheduler_categories`) a shift may
    overlap with in the Scheduler (3.1.0): `shift_id`, `category_id`,
    `department_id` (row-level security); PK `(shift_id, category_id)`,
    cascades on shift or crew delete. Two overlapping placements are allowed
    when either shift lists the other's crew
  - `shift_slot_assignments` — live scheduler assignments (volunteer →
    seat); one row per seat, cascades on schedule_assignment delete.
    3.4.0: `role_id` (the seat's crew role; NOT NULL since 3.8.2) and
    `duty` (per-person duty, NVARCHAR(200)); the old `slot_type` was dropped
    in 3.8.2. Unique keys: `uq_ssa_role_slot` (schedule_assignment_id,
    role_id, slot_index) — unfiltered since 3.8.2 — and
    `uq_ssa_assignment_volunteer` (one place per person per location,
    3.1.0). When a location's roles change, `reconcileSlotsSql()` moves
    people out of seats the grid no longer draws (same role → open member
    seat with no requirement → back to the pool).
  - `schedule_publish_snapshots.role_id` (3.4.0) — so a role change counts
    as a change for differential publish (filled for older rows and
    `slot_type` dropped in 3.8.2)
- `scheduler_categories` — shift categories replacing `dbo.event_types`.
  Fields: `dept_key` (stable machine key, unique), `name` (editable display
  label), `color` (hex), `is_sensitive BIT` (controls schedule visibility),
  `active BIT`, `sort_order INT`. Eight rows seeded at setup.
  - Reminder texts *(3.10.0, `crew_shift_texts.sql`)*: `sms_meetup BIT
    NOT NULL DEFAULT 1` (meet-up point in the 15-minute and end-of-shift
    texts), `end_reminder_on BIT NOT NULL DEFAULT 0`, `end_reminder_minutes
    INT NOT NULL DEFAULT 10` (check `CK_<schema>_sc_end_reminder_minutes`
    1–60), `sms_neighbour_contacts BIT NOT NULL DEFAULT 0` (who you relieve /
    who relieves you in those texts). Set on Crews (Texts and schedules).
  - `page_neighbour_contacts BIT NOT NULL DEFAULT 0` *(3.11.0,
    `schedule_neighbour_contacts.sql`)* — with / before / after you on the
    dashboard, My Schedule / Volunteer Schedule and the schedule text / email.
  - `long_stretch_hours INT NOT NULL DEFAULT 6` *(3.12.0,
    `back_to_back_shifts.sql`)* — the Scheduler's long-stretch limit for the
    crew: a run of back-to-back shifts longer than this is flagged; 0 = no
    limit. Check `CK_<schema>_sc_long_stretch` 0–24. Set on Crews (Scheduler).
- `volunteer_in.share_phone_answered_at DATETIME2(0) NULL` *(3.14.0,
  `account_switches.sql`)* — when the person last answered the phone-sharing
  question (registration contact step or saving My Account). Someone who
  answered since the convention year opened doesn't get that year's consent
  message.
- `phone_consent_messages` *(3.14.0, `account_switches.sql`)* — one row per
  person per convention year once the phone-sharing consent message has gone
  out: `volunteer_id`, `year` (primary key together), `department_id` (whose
  wording), `trigger_source` (`registration` / `upgrade` / `invite` /
  `publish`), `channels` (`email,sms`; empty when nothing could be sent),
  `sent_at`. No department column for row-level security; read in system
  scope.
- `volunteer_in.details_checked_year INT` / `details_checked_at` /
  `details_checked_by` *(3.27.0, `details_check.sql`)* — the convention year this
  person last confirmed their details for, when, and who confirmed. A sign-up
  counts as confirmed.
- `volunteer_in.last_seen_version NVARCHAR(20) NULL` *(3.28.0, `whats_new.sql`)* —
  the newest What's New update this person has seen.
- `volunteer_google_accounts` *(3.25.0, `google_accounts.sql`)* — the Google
  account someone signs in with; one per person.
- `congregations` — what people choose from: `Congregation`, `State` (unique
  together), `attending`, `updated_at`, `updated_by` *(3.26.0,
  `congregations_manage.sql`)* and `last_attending` *(3.27.0,
  `details_check.sql`)*, which were attending before the list was started over.
  `convention_settings` key `congregations.list_pending` is `1` until the year's
  list is ready.
- `convention_settings` *(3.14.0, `account_switches.sql`)* — convention-wide
  settings as `setting_key` (primary key) / `setting_value` / `updated_at` /
  `updated_by`. `accounts.basic_enabled`: `'1'` allows Standard accounts (no
  password), `'0'` (seeded) doesn't. Set on System Variables → Accounts.
- `volunteer_in.share_phone_with_neighbours BIT NOT NULL DEFAULT 1` *(3.11.0,
  `schedule_neighbour_contacts.sql`)* — My Account "Share my phone number with
  the volunteers on the shifts next to mine". Off: neighbours see the name
  only (schedules and the 3.10.0 text lines); lead / assistant seats always
  show their phone.
- `volunteer_requests` *(3.15.0, `volunteer_requests.sql`)* — one row per
  person, department and convention year (unique): `source`, `status` (the
  step of the yearly review; `confirmed` makes the membership active for the
  year), `answer` (their recruitment answer), `status_at` / `status_by` /
  `note`. Row-level security (`rls_department`). Used from the year in
  convention setting `recruits.first_year`.
- `departments.standards_json`, `crew_roles.use_department_standards` /
  `crew_roles.standards_json` *(3.16.0, `role_standards.sql`)* — role
  standards as a JSON list of ways in (`public/js/roleStandardsCore.js`);
  a role uses the department's while its switch is on (default). NULL =
  anyone. `ISJSON` checks.
- `crew_roles.deleted_at` / `deleted_by` *(3.16.0, `role_standards.sql`)* —
  set when a retired role used only in past years is deleted from the roles
  box: it leaves every list but stays for those years. A never-used role is
  removed outright.
- `volunteer_standing` *(3.16.0, `role_standards.sql`)* — one row per person
  and convention year (`standing`, `source` `decently` / `manual`, `set_by`,
  `set_at`). Convention-wide, no row-level security; read and written only
  for Volunteer Services. A new year starts empty.
- `decently_runs` / `decently_run_people` *(3.15.0, `volunteer_requests.sql`)*
  — a permanent log of each Decently export and import: department, year,
  kind, who, file name and counts; and each person (details as sent or as
  read from the file) with `outcome` `sent` / `approved` / `not_approved` /
  `not_in_app`. Row-level security. *(3.17.0, `decently_run_files.sql`)*
  `decently_runs.blob_name` / `file_bytes` point at the run's own file in the
  private blob container `decently-files`; when a rollover closes a year its
  files are deleted (`file_removed_at` set, `blob_name` cleared) and its
  `decently_run_people` rows removed — the runs and counts stay.
- `custom_messages` *(3.10.0, `crew_shift_texts.sql`; TODO #29)* — the
  department's and crews' own wording of the app's messages (the keys,
  built-in texts and placeholders are in `lib/customMessages.js`):
  `department_id` (session default; `rls_department`), `category_id` NULL
  (the department's wording) or FK → `scheduler_categories` ON DELETE
  CASCADE (a crew's), `template_key NVARCHAR(60)`, `body NVARCHAR(1600)`,
  `updated_by`, `updated_at`. Unique `(department_id, category_id,
  template_key)`. No row = the next level (crew → department → built-in).
  Not Campaign Center's `message_templates`.
- `shift_alert_log.alert_category` *(3.10.0)* — also `shift_end` for
  end-of-shift texts (no schedule; `crew_shift_texts.sql` widens a check
  constraint if one exists).
- `scheduler_category_access` — per-volunteer access grants for restricted
  (`is_sensitive = 1`) categories. Fields: `volunteer_id FK`, `category_id FK`,
  `granted_by FK`, `granted_at`. Composite PK `(volunteer_id, category_id)`.
  Loaded into `req.session.sensitiveCategories` at login; null for OVERSEER+
  (no filter), array of permitted category IDs for lower roles.
- `campaign_meetings` — standalone meeting events not tied to a Timelines
  session (e.g. pre-event all-hands). Fields: `year`, `label`, `meeting_date`,
  `start_time`, `end_time`, `description`. Foundation for the planned
  landing-page calendar view.
- `oversight_structure` — oversight structure tree (`volunteer_id`, `parent_id`,
  `role_title`, `sort_order`)
- `attendance` — check-in records (walk-ins + invited volunteers)
- `volunteer_blackouts` — per-volunteer unavailable time windows for scheduler
  conflict detection
- `sms_opt_out_log` — Twilio webhook opt-out events
- `departments` — lookup table for future multi-department support (id=1 seeded as Albany Parking)
- `bug_reports` — full lifecycle bug tracking with resolution fields
- `schedule_publishes` — audit log for schedule PDF publish events
- `published_files` — generic published file tracking (sign map PDFs, etc.); stores blob name, SharePoint URL, publisher, and timestamp
- `map_files` — synced copy of each Maps resources file, keyed by Graph `source_item_id` (`folder_name`, `file_name`, `blob_name`, `mime_type`, `size`, `scribble_url`, `embed_url`, `last_modified`, `synced_at`); kept current by `lib/mapsSync.js`
- `magic_login_tokens` — passwordless login tokens for shared operational accounts
  (e.g. COUNTER stations), accessed via printed QR code. Fields: `volunteer_id FK`,
  `token_hash CHAR(64)` (SHA-256; raw token is never stored, shown once at
  generation time), `label`, `expires_at` (nullable — null means never expires
  until manually revoked), `revoked_at`, `last_used_at`. Managed via
  `/oversight/tools/magic-links` (ADMIN only); tokens generated via
  `scripts/generateMagicLink.js`.
- `volunteer_note_reads` — per-overseer read records for intake notes. Fields: `volunteer_id FK`, `read_by FK`, `read_at DATETIME`. Unique on `(volunteer_id, read_by)`; MERGE upsert on re-read updates `read_at`.
- `volunteer_actions` — actionable items from intake notes and inbound SMS. Fields: `volunteer_id FK`, `source_type NVARCHAR(50)` (`intake_note` | `inbound_sms`), `source_id` (nullable), `solution_found BIT`, `solution NVARCHAR(MAX)`, solution stamp columns, `completed BIT`, completion stamp columns, `created_by FK`, `created_at`. Three columns on `volunteer_in`: `note_dismissed BIT`, `note_dismissed_at DATETIME`, `note_dismissed_by INT FK`.
- `inbound_sms_messages` — every freeform inbound Twilio SMS: `volunteer_id FK` (nullable), `from_phone`, `raw_body`, `received_at`, AI result columns (`ai_summary`, `ai_category`, `ai_action_items`, `ai_raw_response`, `ai_error`, token counts), `resolved BIT`. Unresolved messages surface in the Notes Report; auto-resolved when all linked AI suggestions are applied.
- `ai_blackout_suggestions` — AI-suggested scheduling blackouts pending overseer approval. `source_type` ∈ {intake_note, inbound_sms, overseer}, `source_id` links to the originating record, `volunteer_id FK`, resolved `convention_day_id + start_mins + end_mins`, `blackout_type`, `applied BIT` + stamp columns. When all suggestions for an SMS message are applied the parent `inbound_sms_messages` row is auto-resolved.
- `volunteer_note_analyses` — AI analysis snapshots for intake notes. Fields: SHA-256 `note_hash` for staleness detection, structured JSON result, token usage, raw response, `volunteer_id FK`.
- `schedule_violation_runs` — one row per schedule analysis pass. `schedule_hash NVARCHAR(64)` (SHA-256 of all assignments + blackouts) enables cache comparison to skip re-analysis when nothing has changed. `triggered_by FK`, `violation_count INT`.
- `schedule_violations` — per-violation rows. `violation_type` ∈ {time_overlap, blackout_violation, pre_session_overload, post_session_overload, understaffed, daily_load, coverage_gap, ai_observation}. `severity` ∈ {critical, high, medium, low, info} (null for rule-engine violations before AI enhancement). `confidence DECIMAL(3,2)` (null for deterministic facts). `ai_question` / `overseer_response` support the targeted Q&A re-analysis loop. `acknowledged BIT`. 3.4.0 adds types `missing_lead` and `role_requirement` (and `double_booking` since 3.1.0); 3.5.0 adds `bad_shift_times` and `duplicate_location`; 3.12.0 adds `back_to_back` and `long_stretch`; 3.14.0 adds `no_account`. 3.5.0: `schedule_assignment_id INT NULL` and `role_id INT NULL` — the location and crew role a staffing or role finding is about, for its "Go fix it" link (no foreign keys; NULL on findings saved earlier).
- `schedule_analysis_rules` — admin-managed scheduling policy rules injected as mandatory context into the AI system prompt on every analysis run. `rule_text NVARCHAR(MAX)`, `sort_order INT`, `active BIT`. Managed via `/oversight/tools/schedule-rules` (ADMIN only).
- `lessons_learned` — submitted lessons from convention operations. Fields: `year`,
  `department_id FK → system_variable_lists`, `department_other`, `notes NVARCHAR(MAX)`,
  `status` (‘submitted’ | ‘approved’ | ‘published’), `archived BIT`, `submitted_by FK`,
  `approved_by FK`, `published_by FK` with timestamp columns. `is_internal BIT` /
  `is_committee BIT` classify the audience — internal to the department, and/or submitted
  to the committee alongside the following year's operating plan. `CK_ll_audience`
  guarantees at least one is set.
- `lessons_learned_photos` — photo attachments per lesson. Fields: `lesson_id FK
  (ON DELETE CASCADE)`, `blob_name`, `original_filename`, `uploaded_by FK`.
- `lessons_learned_reports` — one row per convention year tracking the consolidated
  published PDF. Fields: `year PK`, `blob_name`, `share_url`, `published_by FK`,
  `published_at`. Upserted on each individual lesson publish and on batch-publish.
- `oversight_todos` *(3.34.0, `oversight_todos.sql`)* — the To-Do List. Fields: `department_id FK`
  (row-level security), `year`, `title`, `details`, `due_date DATE`, `repeat_yearly BIT`,
  `assigned_to FK` (set null) and `assigned_name`, `done_at` / `done_by_name`, `lesson_id`
  (the lesson it became), `carried_from` (last year's item, once each), `created_by` /
  `created_by_name`. Names are stored because a convention admin outside the department
  can't be looked up from inside it.
- `oversight_todo_notes` *(3.34.0)* — running notes per item. Fields: `todo_id FK (ON DELETE CASCADE)`,
  `department_id FK`, `note`, `created_by_name`, `created_at`.
- `parking_counts` — volunteer tally records. Fields: `volunteer_id FK`, `location_task_id FK`,
  `convention_day_id FK`, `count INT`, `is_final BIT`, `is_manual BIT`, `sub_location_id INT
  NULL FK → location_sub_locations (ON DELETE SET NULL)`, `recorded_at DATETIME2 DEFAULT
  GETUTCDATE()`. Heartbeats insert `is_final = 0`; taps/manual submits insert `is_final = 1`.
  Report query uses `MAX(count)` per volunteer per 15-minute bucket, then sums across
  volunteers per sub-location.
- `system_variable_lists` — central vocabulary store for dynamic lists. Fields: `category
  NVARCHAR(50)`, `display_name`, `parent_id INT NULL FK → self` (scopes sub-type labels to a
  specific classification), `display_order`, `active BIT`. Seeded categories:
  `location_classification` (Parking Garage, Parking Area, Kingdom Hall, Desk/Station) and
  `location_sub_type` (Entrance, Exit, Aisle universal; Floor/Column → Garage; Desk → KH).
- `location_sub_locations` — named positions within a location. Fields: `location_task_id FK
  (ON DELETE CASCADE)`, `name`, `sub_type_id FK → system_variable_lists`, `display_order`,
  `active BIT`. Deleting a location cascades to its sub-locations; counts that referenced a
  deleted sub-location have `sub_location_id` set to NULL (data preserved).
- `capacity_alert_rules` — dynamic threshold definitions for the Capacity Alerts feature.
  Fields: `location_task_id FK`, `sub_location_id INT NULL FK` (NULL = whole location),
  `threshold_type` (`percent` | `count`), `threshold_value INT`, `direction` (`above` |
  `below`), who is notified in `capacity_alert_positions` (positions; the old
  `recipient_role` column was dropped by `drop_roles.sql`), `message_override NVARCHAR(500)
  NULL`, `is_armed BIT` (edge-trigger state — set to 0 on fire, back to 1 once the count
  returns to the safe side), `last_sent_at DATETIME2 NULL` (last fire; a rule cannot
  fire again within 5 minutes of it, added by `capacity_alert_last_sent.sql` in 2.89.2),
  `active BIT`, `created_by FK`. Editing a rule always resets `is_armed` to 1.
- `capacity_alert_log` — send-attempt audit log for Capacity Alerts. Fields: `rule_id FK`,
  `location_task_id`, `triggered_count`, `recipient_count`, `status` (`sent` | `failed`),
  `error_msg NVARCHAR(500) NULL`, `sent_at`.
- `capacity_alert_settings` — single-row (`id = 1`) global settings for Capacity Alerts.
  Fields: `kill_switch_enabled BIT`, `kill_switch_enabled_by INT NULL FK`,
  `kill_switch_enabled_at DATETIME2 NULL`. When the kill switch is on, no capacity
  alert is sent regardless of rule state.
- `volunteer_tour_dismissals` — tracks which guided tour prompts a volunteer has permanently dismissed; composite PK `(volunteer_id, tour_id)`, FK to `volunteer_in(id)`. Special `tour_id = '_all'` disables all first-visit prompts site-wide.
- `shift_rendezvous_points` — one optional meeting point per schedule assignment
  (shift + location pair). Fields: `description`, `address`, `latitude`/`longitude`
  (GPS), `floor_number`, `photo_blob_name` (Azure Blob, `rv-` prefix in `sign-photos`
  container). `UNIQUE` on `schedule_assignment_id`; `ON DELETE CASCADE` from
  `schedule_assignments`. KEYMAN+ can edit fields and upload photos; OVERSEER+ can
  create and delete records (`editRendezvous` permission). Rendezvous details are
  appended to T-15 shift alert SMS messages; a public HMAC-gated detail page
  (`/rv/:id?t=<token>`) is linked when a photo exists.
- `signs` — reusable sign templates (text + optional abbreviation); soft-deleted via `is_archived`
  - `abbreviation` `NVARCHAR(6)` — optional compact label for map markers (auto-generated from sign text when NULL)
- `sign_locations` — physical mounting points (the pin on the map). Multiple signs
  can be attached to one location (stacked signs on a pole, double-sided a-frames, etc.)
  - `latitude`/`longitude` `DECIMAL(10,7)` (≈1cm precision)
  - `mount_type` (`pole` / `cone` / `a-frame` / `existing-structure`, nullable)
  - `front_bearing` `DECIMAL(5,1)` — a-frame only: compass bearing the front face points toward (back = front + 180°)
  - `marker_color` — optional palette key (red, orange, yellow, green, teal, blue, purple, pink) for visual grouping
  - `photo_url` — blob name in Azure Storage `sign-photos` container; served via `GET /signs/locations/:id/photo`
  - `sv_pano_id`, `sv_heading`, `sv_pitch`, `sv_fov` — persisted Street View camera state; restored when the panorama is reopened
  - No status column — effective status is derived from attachments (any installed → installed, otherwise planned/removed)
  - `placement_number` — not a stored column; computed as `DENSE_RANK() OVER (ORDER BY location_id)` in `getSignLocations()`. Gapless sequential IDs (`P1`, `P2`, …) for field cross-referencing
- `sign_attachments` — a sign template mounted on a location, with its own status
  - `location_id` FK → `sign_locations` (ON DELETE CASCADE)
  - `sign_id` FK → `signs`; survives template archival
  - `face` — `NULL` (non-a-frame), `'front'`, or `'back'`
  - `sort_order` — stacking priority (lower = higher on the post); drag-to-reorder in the editor
  - `arrow_direction` — the arrow printed on the physical sign (per-attachment override)
  - `status` (`planned` / `installed` / `removed`) with install/remove audit trail per attachment
- `sign_traffic_arrows` — road-surface directional indicators pointing drivers toward sign locations
  - `bearing` `DECIMAL(5,1)` — compass bearing the arrow points toward
  - `sv_pano_id`, `sv_heading`, `sv_pitch`, `sv_fov` — persisted Street View camera state for arrow-specific approach views
  - `sign_traffic_arrow_links` junction table links arrows to `sign_attachments`
  - Separate from sign markers; placed on the road near intersections
- `traffic_arrow_signs` — links traffic arrows to specific attachments
  - `(arrow_id, attachment_id)` composite PK, both FK with ON DELETE CASCADE
