/**
 * @file alertScheduler.js
 * @description Automated shift alert scheduler and SMS sender.
 *
 * Responsibilities:
 *  - Poll every 60 seconds for burst schedules whose fire time is now.
 *  - Poll every 60 seconds for T-15 rolling alerts (shifts starting in ~15 min).
 *  - Build and send SMS alerts via Twilio for each eligible volunteer+shift pair.
 *  - Combine T-15 alerts (3.9.0, TODO #23): a volunteer whose crew shifts
 *    start within the department's t15_combine_minutes of each other gets
 *    one text listing them all, 15 minutes before the first. Each shift is
 *    logged with that text's Twilio SID, so replying any listed code checks
 *    in to that shift. Meetings always get their own text.
 *  - End-of-shift texts (3.10.0, TODO #3): crews with end reminders on get a
 *    text end_reminder_minutes before each shift ends, with the next shift's
 *    meet-up point and who relieves them (or the last-shift line). Logged as
 *    'shift_end'.
 *  - T-15 and end-of-shift wording comes from lib/customMessages.js (3.10.0,
 *    TODO #29): the crew's, the department's, or the built-in text.
 *  - Log all send attempts (sent and failed) to shift_alert_log.
 *  - Record each text in message_deliveries (source 'shift_reminder') with a
 *    Twilio status callback, so the Send Log shows whether it was delivered.
 *
 * Message design:
 *  - Volunteers reply with their shift code (e.g. FRIN) to confirm attendance.
 *  - QUIT or STOP opts them out — Twilio handles these keywords automatically.
 *  - If they can't make it, the message directs them to contact oversight.
 *  - Admins can override the default template per schedule via message_override.
 *
 * Timezone note:
 *  Burst fire times are stored as convention clock times
 *  (shift_alert_schedules.fire_time_local) on fire_date, like shift times,
 *  and become real moments through scheduleFireAt(). Shift start times are
 *  convention clock times (HH:MM:SS) on a convention date; they become real
 *  moments through lib/conventionTime.js in the convention's time zone (set
 *  per year on System Variables), so daylight saving time and venues in
 *  other zones are handled. "Today" is the convention's today.
 */

import {
  getAlertSchedules,
  getShiftsForAlertBurst,
  getT15CandidateShifts,
  getMeetingT15Candidates,
  logShiftAlerts,
  recordMessageDelivery,
  getT15CombineMinutes,
  getShiftEndCandidates,
  getCustomMessages,
} from "./dbSync.js";
import { sendTrackedSms, backgroundSmsStatusCallbackUrl, rendezvousDetailsUrl } from "./messaging.js";
import {
  getConventionTimeZone,
  conventionToday,
  conventionLocalToUtc,
} from "./conventionTime.js";

import { demoStorage, forEachActiveDepartment } from "./sql.js";
import { getActiveYear } from "./conventionYear.js";
import { getBrand } from "./branding.js";
import { smsRoleTag, smsRolePhrase } from "./crewRoleText.js";
import {
  getMessageDef,
  resolveTemplate,
  fillTemplate,
  fillLine,
} from "./customMessages.js";

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Burst schedules fire if their fire time falls within the past
 * BURST_WINDOW_MINUTES. Wide enough to survive a slow tick or brief restart.
 */
const BURST_WINDOW_MINUTES = 5;

/** T-15 window: fire for shifts starting between MIN and MAX minutes from now. */
const T15_MIN_MINUTES = 14;
const T15_MAX_MINUTES = 16;

// ─── Concurrency / re-entry guards ────────────────────────────────────────────

/**
 * Mutex flag preventing concurrent tick() invocations.
 *
 * `setInterval` does not wait for the previous callback to complete. When a
 * batch of Twilio sends takes longer than the 60s tick interval, the next
 * tick fires while the first is still in flight. Without this guard, both
 * ticks query getShiftsForAlertBurst, both see the same un-logged rows
 * (because shift_alert_log is only written after the whole batch completes),
 * and both queue duplicate sends — multiplying the SMS spam by however many
 * ticks pile up inside the 5-minute burst window.
 *
 * @type {boolean}
 */
let tickInProgress = false;

/**
 * Set of burst schedule instances already fired in this Node process.
 * Key format: `${scheduleId}|${fireDateStr}`. shift_alert_log handles
 * dedupe across restarts; this set handles dedupe within the process when
 * a tick takes longer than the 60s interval. Belt-and-suspenders with the
 * tickInProgress mutex.
 *
 * @type {Set<string>}
 */
const burstFired = new Set();

// ─── Default message templates ────────────────────────────────────────────────
//
// Available placeholders (defaults use a subset; overrides may use any):
//   {firstName}   Volunteer's first name
//   {shiftType}   Event type name  (e.g. "Ingress", "Security")
//   {shiftLabel}  Shift label      (e.g. "Shift A", "Morning")
//   {time}        Shift start time (e.g. "6:00 AM")
//   {date}        Convention date  (e.g. "Friday, August 7")
//   {code}        SMS reply code   (e.g. "FRIN") — only triggers attendance
//                 check-in when sent in reply to a T-15 alert; in earlier
//                 alerts the reply falls through to the freeform pipeline.
//   {shifts}      Aggregated bullet list of upcoming shifts — only meaningful
//                 in the all_upcoming category. Expanded by buildAggregateMessage.
//   {rendezvous}  Meet-up details + link — only meaningful in t15min.
//   {role}        " as <role>" for the volunteer's crew role, or "" (3.4.0;
//                 lib/crewRoleText.js tag rule: leaders always, members only
//                 when the location has more than one member role)
//   {roleName}    The crew role's name, always (e.g. "Keyman", "Volunteer")
//   {duty}        "\nDuty: <duty>" when the Scheduler gave one, else ""
//   {leads}       "\n<Lead role>: <name> (<phone>)" for the location's lead(s)
//                 other than the volunteer, else "" — only meaningful in t15min
//
// Admins set a custom template via schedule.message_override in the UI.
//
// 3.10.0 (TODO #29): the T-15 texts (single, combined, "who you relieve" /
// first-shift lines) and the end-of-shift texts are customizable messages
// (lib/customMessages.js): the crew's wording, else the department's, else
// the built-in text. They may also use {siteName}, {location}, {before}
// (T-15), {endTime}, {minutes}, {meetup} and {after} (end of shift). The
// next-day / same-day / all-upcoming defaults below follow in a later
// release; until then schedule.message_override customizes them.

const DEFAULT_ADVANCE_TEMPLATE =
  `Albany JW Parking: Hi {firstName}, reminder: your {shiftType} shift{role} is {date} ` +
  `at {time}. We'll text you 15 minutes before it starts. Can't make it? ` +
  `Contact your overseer. Reply STOP to opt out.`;

const DEFAULT_AGGREGATE_TEMPLATE =
  `Albany JW Parking: Hi {firstName}, here are your upcoming shifts:\n` +
  `{shifts}\n` +
  `We'll send a reminder 15 minutes before each. Can't make one? ` +
  `Contact your overseer. Reply STOP to opt out.`;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Swap the production site name in a default SMS template for the current
 * brand's (demo requests get the neutral name). Custom message_override
 * templates are left exactly as the admin wrote them.
 *
 * @param {string} template - One of the DEFAULT_*_TEMPLATE constants.
 * @returns {string}
 */
function brandTemplate(template) {
  return template.replaceAll("Albany JW Parking", getBrand().siteName);
}

/**
 * Format a shift start_time value as "h:MM AM/PM".
 * Handles both mssql TIME (epoch-anchored Date) and NVarChar "HH:MM:SS" strings.
 *
 * @param {Date|string|null} val
 * @returns {string}
 */
function fmtTime(val) {
  if (!val) return "";
  let h, m;
  if (val instanceof Date) {
    h = val.getUTCHours();
    m = val.getUTCMinutes();
  } else {
    [h, m] = String(val).split(":").map(Number);
  }
  const ap = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`;
}

/**
 * Format a convention_date (Date or ISO string) as "Friday, August 7".
 *
 * @param {Date|string} d
 * @returns {string}
 */
function fmtDate(d) {
  return new Date(d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Format a convention_date (Date or ISO string) as "Fri Aug 7".
 * Used by formatShiftLine to keep aggregate-alert bullets compact and
 * within the GSM-7 char budget for SMS segmentation.
 *
 * @param {Date|string} d
 * @returns {string}
 */
function fmtDateShort(d) {
  return new Date(d).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The real moment a shift starts: its convention date and convention clock
 * start time, in the convention's time zone (daylight saving included).
 *
 * @param {Date|string} conventionDate  Convention date (DATE value or "YYYY-MM-DD")
 * @param {Date|string} startTime       Convention clock time (TIME value or "HH:MM[:SS]")
 * @param {string} tz                   Convention time zone
 * @returns {Date|null}                 null when either value can't be read
 */
function shiftToUtc(conventionDate, startTime, tz) {
  return conventionLocalToUtc(conventionDate, startTime, tz);
}

/**
 * Today's date in the convention's time zone, "YYYY-MM-DD".
 *
 * @returns {string}
 */
function todayEastern() {
  return conventionToday();
}

/**
 * Normalize a time value to an "HH:MM:SS" string suitable for splicing
 * into an ISO 8601 datetime template.
 *
 * Accepts:
 *   - Plain "HH:MM" or "HH:MM:SS" strings
 *   - Date objects (epoch-anchored, from mssql TIME columns)
 *   - ISO datetime strings from JSON-serialized mssql TIME values
 *     (e.g. "1970-01-01T23:30:00.000Z")
 *
 * Returns null when the input is unparseable so the caller can skip the
 * tick rather than feeding NaN into the comparison window.
 *
 * @param {string|Date|null} val
 * @returns {string|null}
 */
function normalizeTimePart(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (isNaN(val.valueOf())) return null;
    return (
      String(val.getUTCHours()).padStart(2, "0") + ":" +
      String(val.getUTCMinutes()).padStart(2, "0") + ":" +
      String(val.getUTCSeconds()).padStart(2, "0")
    );
  }
  const s = String(val).trim();
  const match = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (match) {
    const hh = String(parseInt(match[1], 10)).padStart(2, "0");
    return `${hh}:${match[2]}:${match[3] || "00"}`;
  }
  const d = new Date(s);
  if (isNaN(d.valueOf())) return null;
  return (
    String(d.getUTCHours()).padStart(2, "0") + ":" +
    String(d.getUTCMinutes()).padStart(2, "0") + ":" +
    String(d.getUTCSeconds()).padStart(2, "0")
  );
}

/**
 * The real moment a burst schedule fires.
 *
 * fire_time_local is a convention clock time on fire_date, so it becomes a
 * moment in the convention's time zone (daylight saving included). Rows
 * saved before fire_time_local existed fall back to the old fire_time_utc,
 * read as a UTC time on fire_date (the migration fills fire_time_local for
 * those, so this only matters until it has run).
 *
 * @param {{ fire_date: Date|string|null,
 *           fire_time_local?: Date|string|null,
 *           fire_time_utc?: Date|string|null }} schedule
 * @param {string} tz  Convention time zone (IANA name)
 * @returns {Date|null}  null when there is no fire date or time, or it can't be read
 */
export function scheduleFireAt(schedule, tz) {
  if (!schedule?.fire_date) return null;
  if (schedule.fire_time_local) {
    return conventionLocalToUtc(schedule.fire_date, schedule.fire_time_local, tz);
  }
  const timePart = normalizeTimePart(schedule.fire_time_utc);
  if (!timePart) return null;
  const dateStr = new Date(schedule.fire_date).toISOString().slice(0, 10);
  const at = new Date(`${dateStr}T${timePart}Z`);
  return Number.isNaN(at.getTime()) ? null : at;
}

// ─── Message builder ──────────────────────────────────────────────────────────

/**
 * Build the SMS body for a shift alert.
 *
 * Uses schedule.message_override if set, otherwise falls back to the
 * appropriate default template based on alert_category.
 *
 * @param {{ alert_category: string, message_override?: string|null }} schedule
 * @param {{
 *   firstName:       string,
 *   event_type_name: string,
 *   shift_label:     string,
 *   start_time:      Date|string,
 *   convention_date: Date|string,
 *   sms_code:        string,
 * }} row
 * @returns {string}
 */
export function buildAlertMessage(schedule, row) {
  const template =
    schedule.message_override ||
    (schedule.alert_category === "t15min"
      ? getMessageDef("t15.single").builtin
      : brandTemplate(DEFAULT_ADVANCE_TEMPLATE));

  const filled = template
    .replace(/\{siteName\}/g, getBrand().siteName)
    .replace(/\{before\}/g, "")
    .replace(/\{firstName\}/g, row.firstName || "there")
    .replace(/\{shiftType\}/g, row.event_type_name || "shift")
    .replace(/\{shiftLabel\}/g, row.shift_label || "")
    .replace(/\{time\}/g, fmtTime(row.start_time))
    .replace(/\{date\}/g, fmtDate(row.convention_date))
    .replace(/\{code\}/g, row.sms_code || "—")
    .replace(/\{rendezvous\}/g, rendezvousText(row));
  return fillRolePlaceholders(filled, row);
}

/**
 * The {rendezvous} text for a seat: "\nMeet-up: <location>. <description>.
 * Floor: <n>. <address>." plus "\nDetails: <link>" when the meet-up point
 * has a photo, or "" when the seat's location has no meet-up details.
 *
 * @param {{ rv_location_name?: string|null, rv_description?: string|null,
 *           rv_floor?: string|null, rv_address?: string|null,
 *           rv_photo?: string|null, rv_sa_id?: number|null }} row
 * @returns {string}
 */
function rendezvousText(row) {
  if (!row.rv_description && !row.rv_address && !row.rv_floor) return "";
  const parts = [];
  if (row.rv_location_name) parts.push(row.rv_location_name);
  if (row.rv_description) parts.push(row.rv_description);
  if (row.rv_floor) parts.push(`Floor: ${row.rv_floor}`);
  if (row.rv_address) parts.push(row.rv_address);
  let text = `\nMeet-up: ${parts.join(". ")}.`;

  // Append link when a photo exists (the page shows it full size)
  if (row.rv_photo && row.rv_sa_id) {
    const url = rendezvousDetailsUrl(row.rv_sa_id);
    if (url) text += `\nDetails: ${url}`;
  }
  return text;
}

/**
 * The placeholder values every shift text shares (3.10.0): name, crew,
 * times, date, location, code, role, duty and leads. {role}, {duty} and
 * {leads} are already formatted (" as Keyman", "\nDuty: …", "\n…").
 *
 * @param {object} row  A T-15 or end-of-shift candidate row
 * @returns {Record<string, string>}
 */
function shiftTextValues(row) {
  const duty = String(row.duty || "").trim();
  const leads = String(row.leads_text || "").trim();
  return {
    siteName: getBrand().siteName,
    firstName: row.firstName || "there",
    shiftType: row.event_type_name || "shift",
    crew: row.event_type_name || "shift",
    shiftLabel: row.shift_label || "",
    time: fmtTime(row.start_time),
    endTime: fmtTime(row.end_time),
    date: fmtDate(row.convention_date),
    location: row.location_name || row.rv_location_name || "your location",
    code: row.sms_code || "\u2014",
    role: smsRolePhrase(row),
    roleName: row.role_name || "",
    duty: duty ? `\nDuty: ${duty}` : "",
    leads: leads ? `\n${leads}` : "",
  };
}

/**
 * The {before} text of a T-15 text (3.10.0): only for crews with
 * neighbouring contacts in texts on. The "who you relieve" line when the
 * previous shift at this location has people (other than the volunteer),
 * the first-shift line when there is no previous shift, else "".
 *
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {object} row               T-15 candidate row
 * @returns {string}  "\n…" or ""
 */
function beforeText(templates, row) {
  if (!row.sms_neighbour_contacts) return "";
  const values = {
    location: row.location_name || "your location",
    shiftType: row.event_type_name || "shift",
    time: fmtTime(row.start_time),
    people: String(row.before_text || "").trim(),
  };
  if (!row.has_prev) {
    return fillLine(resolveTemplate(templates, "t15.first_shift", row.category_id).body, values);
  }
  if (!values.people) return "";
  return fillLine(resolveTemplate(templates, "t15.before", row.category_id).body, values);
}

/**
 * The {rendezvous} text of a T-15 text: the location's meet-up point, unless
 * the crew turned meet-up details off (3.10.0, scheduler_categories.sms_meetup;
 * meetings have no crew and keep it).
 *
 * @param {object} row
 * @returns {string}
 */
function t15RendezvousText(row) {
  return row.sms_meetup === false || row.sms_meetup === 0 ? "" : rendezvousText(row);
}

/**
 * Build the 15-minute text for one shift (3.10.0: the "t15.single" custom
 * message).
 *
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {object} row               T-15 candidate row (crew or meeting)
 * @returns {string}
 */
export function buildT15Message(templates, row) {
  const body = resolveTemplate(templates, "t15.single", row.category_id ?? null).body;
  return fillTemplate(body, {
    ...shiftTextValues(row),
    before: beforeText(templates, row),
    rendezvous: t15RendezvousText(row),
  });
}

/**
 * Build one combined T-15 text (3.9.0; 3.10.0 custom messages) for a
 * volunteer whose shifts start close together: the "t15.combined" opening
 * (department wording), then a "t15.combined_shift" block per seat in start
 * order (each crew's wording), each after a blank line. A seat whose
 * location has no meet-up details shown names its location in brackets.
 *
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {Array<object>} rows  Two or more T-15 candidate rows
 *                               (getT15CandidateShifts) for one volunteer,
 *                               sorted by start
 * @returns {string}
 */
export function buildCombinedT15Message(templates, rows) {
  const first = rows[0];
  const opening = fillTemplate(resolveTemplate(templates, "t15.combined").body, {
    siteName: getBrand().siteName,
    firstName: first.firstName || "there",
  });

  const blocks = rows.map((row) => {
    const rvText = t15RendezvousText(row);
    const placeName = row.location_name || row.rv_location_name;
    const place = !rvText && placeName ? ` (${placeName})` : "";
    const body = resolveTemplate(templates, "t15.combined_shift", row.category_id ?? null).body;
    return fillTemplate(body, {
      ...shiftTextValues(row),
      place,
      before: beforeText(templates, row),
      rendezvous: rvText,
    }).trim();
  });

  return [opening.trim(), ...blocks].join("\n\n");
}

/**
 * The {meetup} text of an end-of-shift text (3.10.0): the NEXT shift's
 * meet-up point at this location (where the hand-off happens), unless the
 * crew turned meet-up details off; "" when there is none, or no next shift.
 *
 * @param {object} row  End-of-shift candidate row (next_rv_* fields)
 * @returns {string}
 */
function endMeetupText(row) {
  if (!row.has_next) return "";
  if (row.sms_meetup === false || row.sms_meetup === 0) return "";
  return rendezvousText({
    rv_location_name: row.next_rv_location_name,
    rv_description: row.next_rv_description,
    rv_floor: row.next_rv_floor,
    rv_address: row.next_rv_address,
    rv_photo: row.next_rv_photo,
    rv_sa_id: row.next_rv_sa_id,
  });
}

/**
 * The {after} text of an end-of-shift text (3.10.0): the last-shift line
 * when nobody works this location after this shift (always); otherwise,
 * for crews with neighbouring contacts in texts on, the "who relieves you"
 * line with the next shift's people; else "".
 *
 * @param {Array<object>} templates
 * @param {object} row  End-of-shift candidate row
 * @returns {string}  "\n…" or ""
 */
function afterText(templates, row) {
  const values = {
    location: row.location_name || "your location",
    shiftType: row.event_type_name || "shift",
    endTime: fmtTime(row.end_time),
    people: String(row.after_text || "").trim(),
  };
  if (!row.has_next) {
    return fillLine(resolveTemplate(templates, "shift_end.last_shift", row.category_id).body, values);
  }
  if (!row.sms_neighbour_contacts || !values.people) return "";
  return fillLine(resolveTemplate(templates, "shift_end.after", row.category_id).body, values);
}

/**
 * Build the end-of-shift text for one seat (3.10.0: the "shift_end" custom
 * message).
 *
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {object} row               getShiftEndCandidates row
 * @returns {string}
 */
export function buildShiftEndMessage(templates, row) {
  const body = resolveTemplate(templates, "shift_end", row.category_id).body;
  return fillTemplate(body, {
    ...shiftTextValues(row),
    minutes: String(row.end_reminder_minutes ?? ""),
    meetup: endMeetupText(row),
    after: afterText(templates, row),
  });
}

/**
 * Fill the crew-role placeholders (3.4.0): {role}, {roleName}, {duty},
 * {leads}. Rows without role fields (meeting alerts, rows from before the
 * migration) leave them empty.
 *
 * @param {string} text
 * @param {{ role_name?: string|null, role_short?: string|null,
 *           role_tier?: string|null, member_roles?: number|null,
 *           duty?: string|null, leads_text?: string|null }} row
 * @returns {string}
 */
function fillRolePlaceholders(text, row) {
  const duty = String(row.duty || "").trim();
  const leads = String(row.leads_text || "").trim();
  return text
    .replace(/\{role\}/g, smsRolePhrase(row))
    .replace(/\{roleName\}/g, row.role_name || "")
    .replace(/\{duty\}/g, duty ? `\nDuty: ${duty}` : "")
    .replace(/\{leads\}/g, leads ? `\n${leads}` : "");
}

/**
 * Group a flat array of (volunteer, shift) rows into per-volunteer arrays.
 *
 * Preserves source ordering, so if the upstream query returned rows sorted
 * by convention_date/start_time, each volunteer's shift list will also be
 * in that order.
 *
 * @param {Array<{volunteer_id:number}>} rows
 * @returns {Map<number, Array<object>>}  volunteer_id -> rows for that volunteer
 */
function groupRowsByVolunteer(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.volunteer_id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

/**
 * Render a single shift as a compact bullet line for the aggregate template.
 * Uses ASCII characters only ("- " prefix, " - " separator) so the resulting
 * SMS stays in GSM-7 encoding for cost-efficient segmentation.
 *
 * Example output: "- Fri Aug 7, 7:00 AM - Ingress [K]" (the crew role tag,
 * 3.4.0, follows lib/crewRoleText.js's tag rule).
 *
 * @param {{
 *   convention_date: Date|string,
 *   start_time:      Date|string,
 *   event_type_name: string|null,
 * }} row
 * @returns {string}
 */
function formatShiftLine(row) {
  const date = fmtDateShort(row.convention_date);
  const time = fmtTime(row.start_time);
  const type = row.event_type_name || "shift";
  return `- ${date}, ${time} - ${type}${smsRoleTag(row)}`;
}

/**
 * Build the SMS body for an aggregated all_upcoming alert covering every
 * shift one volunteer has on or after the fire_date.
 *
 * Uses schedule.message_override if set, otherwise DEFAULT_AGGREGATE_TEMPLATE.
 * The {shifts} placeholder is expanded to a newline-joined list of bullets
 * rendered by formatShiftLine. Other placeholders ({firstName}, {shiftType},
 * {time}, etc.) — if present in a custom override — are resolved from the
 * FIRST shift in volunteerRows, so an override that uses {shiftType} still
 * produces a sensible (if imprecise) result.
 *
 * @param {{ alert_category: string, message_override?: string|null }} schedule
 * @param {Array<object>} volunteerRows  Non-empty array of shift rows for one volunteer
 * @returns {string}
 */
export function buildAggregateMessage(schedule, volunteerRows) {
  const template =
    schedule.message_override || brandTemplate(DEFAULT_AGGREGATE_TEMPLATE);
  const first = volunteerRows[0];
  const shiftsBlock = volunteerRows.map(formatShiftLine).join("\n");

  const filled = template
    .replace(/\{firstName\}/g, first.firstName || "there")
    .replace(/\{shiftType\}/g, first.event_type_name || "shift")
    .replace(/\{shiftLabel\}/g, first.shift_label || "")
    .replace(/\{time\}/g, fmtTime(first.start_time))
    .replace(/\{date\}/g, fmtDate(first.convention_date))
    .replace(/\{code\}/g, first.sms_code || "—")
    .replace(/\{shifts\}/g, shiftsBlock)
    .replace(/\{rendezvous\}/g, "");
  // {role}/{roleName}/{duty} come from the first shift, like {shiftType};
  // {leads} is per location, so it stays empty here.
  return fillRolePlaceholders(filled, { ...first, leads_text: null });
}

// ─── Twilio sender ────────────────────────────────────────────────────────────

/**
 * Twilio statuses a just-sent text can be recorded with; anything else
 * Twilio reports at send time is recorded as 'queued'.
 *
 * @type {ReadonlySet<string>}
 */
const EARLY_SMS_STATUSES = new Set(["queued", "accepted", "sending", "sent", "delivered"]);

/**
 * Record one alert text in dbo.message_deliveries (current department).
 * Never throws: a failure to record must not stop or repeat a send.
 *
 * @param {{ source: string, runId?: string|null, volunteerId?: number|null,
 *           recipientName?: string|null }} track
 * @param {string} phone
 * @param {{ ok: boolean, sid: string|null, status: string|null,
 *           errorCode: number|null, errorMessage: string|null }} result
 * @param {string|null} statusCallback
 * @returns {Promise<void>}
 */
async function recordAlertDelivery(track, phone, result, statusCallback) {
  try {
    await recordMessageDelivery({
      source: track.source,
      runId: track.runId || null,
      volunteerId: track.volunteerId ?? null,
      recipientName: track.recipientName || null,
      channel: "sms",
      address: phone,
      providerSid: result.sid,
      status: !result.ok
        ? "failed"
        : statusCallback
          ? EARLY_SMS_STATUSES.has(result.status) ? result.status : "queued"
          : "not_tracked",
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
    });
  } catch (err) {
    console.error("alertScheduler: failed to record message delivery:", err);
  }
}

/**
 * Send a single SMS via Twilio messaging service.
 *
 * Normalizes the phone number to E.164 (+1XXXXXXXXXX) using the last 10 digits.
 *
 * With `track`, the text is sent with a Twilio status callback (when the
 * app has a public address, see backgroundSmsStatusCallbackUrl) and recorded
 * in dbo.message_deliveries, failed sends included, so the Shift Alerts and
 * Capacity Alerts logs can show whether it was delivered. Recording needs a
 * department in the session context (the alert tick runs per department;
 * web requests have one).
 *
 * @param {string} phone         Recipient phone (any format, 10 significant digits)
 * @param {string} body          Message text
 * @param {string} accountSid    Twilio account SID
 * @param {string} authToken     Twilio auth token
 * @param {string} messagingSid  Twilio messaging service SID
 * @param {{
 *   source:          string,          'shift_reminder', 'capacity_alert', 'rendezvous_alert'
 *   runId?:          string|null,     groups the texts of one send
 *   volunteerId?:    number|null,
 *   recipientName?:  string|null,
 * }|null} [track]                    Record delivery; omit for an untracked text
 * @returns {Promise<string|null>}    Twilio message SID (null on demo)
 * @throws if Twilio rejects the send (the error carries Twilio's `code`)
 */
export async function sendAlertSms(
  phone,
  body,
  accountSid,
  authToken,
  messagingSid,
  track = null,
) {
  // Demo requests never send real texts (mirrors lib/messaging.js).
  if (demoStorage.getStore()?.isDemo) {
    console.log("[DEMO] sendAlertSms suppressed.");
    return null;
  }

  const to = `+1${String(phone || "").replace(/\D/g, "").slice(-10)}`;
  const statusCallback = track ? backgroundSmsStatusCallbackUrl() : null;
  const result = await sendTrackedSms({
    to,
    body,
    accountSid,
    authToken,
    messagingServiceSid: messagingSid,
    statusCallback,
  });
  if (track) await recordAlertDelivery(track, to, result, statusCallback);

  if (!result.ok) {
    const err = new Error(result.errorMessage || "SMS send failed");
    if (result.errorCode != null) err.code = result.errorCode;
    throw err;
  }
  return result.sid;
}

/**
 * The run id that groups one send of shift reminders in
 * dbo.message_deliveries: one per schedule per Eastern day
 * (`reminder:<scheduleId>:<YYYY-MM-DD>`), or `t15:<YYYY-MM-DD>` for the
 * rolling 15-minute reminders.
 *
 * @param {object|null} schedule
 * @returns {string}
 */
function reminderRunId(schedule) {
  const day = todayEastern();
  return schedule?.id ? `reminder:${schedule.id}:${day}` : `t15:${day}`;
}

/**
 * Display name for a volunteer row ("First Last"), or null.
 *
 * @param {{ firstName?: string, lastName?: string }} row
 * @returns {string|null}
 */
function rowName(row) {
  const name = `${row.firstName || ""} ${row.lastName || ""}`.trim();
  return name || null;
}

// ─── Core send loop ───────────────────────────────────────────────────────────

/**
 * Send alerts for a resolved set of volunteer+shift rows and log all results.
 *
 * For next_day and same_day one SMS is sent per row. (T-15 rolling texts
 * go through sendT15Groups since 3.9.0; a t15min call here still sends
 * per row.)
 *
 * For the all_upcoming category, rows are grouped by volunteer_id and a
 * single aggregated SMS is sent per volunteer (rendered by
 * buildAggregateMessage). On success, one shift_alert_log row is written
 * per shift in the group — all sharing the same twilio_sid — so the
 * per-(schedule, shift, volunteer) dedupe in getShiftsForAlertBurst still
 * works correctly. On failure, every shift in the group is logged as
 * "failed" with the same error_msg.
 *
 * @param {Array}       rows
 * @param {object|null} schedule  Full schedule record, or null for t15min rolling
 * @param {string}      category  alert_category string
 * @param {string}      accountSid
 * @param {string}      authToken
 * @param {string}      messagingSid
 * @param {Function}    logError
 * @returns {Promise<{
 *   sent:           number,   shifts logged 'sent'
 *   failed:         number,   shifts logged 'failed'
 *   messagesSent:   number,   distinct SMS sends that succeeded
 *   messagesFailed: number,   distinct SMS sends that failed
 * }>}
 */
export async function sendRows(
  rows,
  schedule,
  category,
  accountSid,
  authToken,
  messagingSid,
  logError,
) {
  let sent = 0,
    failed = 0,
    messagesSent = 0,
    messagesFailed = 0;
  const logRows = [];
  const effectiveSchedule =
    schedule ?? { alert_category: category, message_override: null };
  const runId = reminderRunId(schedule);

  if (category === "all_upcoming") {
    // ── Aggregated path: one message per volunteer covering all their shifts
    const groups = groupRowsByVolunteer(rows);

    for (const [volunteerId, volRows] of groups) {
      const body = buildAggregateMessage(effectiveSchedule, volRows);
      const phone = volRows[0].phone;

      try {
        const sid = await sendAlertSms(
          phone,
          body,
          accountSid,
          authToken,
          messagingSid,
          {
            source: "shift_reminder",
            runId,
            volunteerId,
            recipientName: rowName(volRows[0]),
          },
        );
        for (const r of volRows) {
          logRows.push({
            schedule_id: schedule?.id || null,
            shift_id: r.shift_id,
            volunteer_id: volunteerId,
            alert_category: category,
            phone,
            twilio_sid: sid,
            status: "sent",
          });
          sent++;
        }
        messagesSent++;
      } catch (err) {
        (logError || console.error)(
          `alertScheduler aggregate send error vol ${volunteerId} (${volRows.length} shifts):`,
          err,
        );
        const errMsg = err.message?.slice(0, 500) || "Unknown error";
        for (const r of volRows) {
          logRows.push({
            schedule_id: schedule?.id || null,
            shift_id: r.shift_id,
            volunteer_id: volunteerId,
            alert_category: category,
            phone,
            twilio_sid: null,
            status: "failed",
            error_msg: errMsg,
          });
          failed++;
        }
        messagesFailed++;
      }
    }
  } else {
    // ── Per-row path: one message per (volunteer, shift) pair
    for (const row of rows) {
      const body = buildAlertMessage(effectiveSchedule, row);
      try {
        const sid = await sendAlertSms(
          row.phone,
          body,
          accountSid,
          authToken,
          messagingSid,
          {
            source: "shift_reminder",
            runId,
            volunteerId: row.volunteer_id,
            recipientName: rowName(row),
          },
        );
        logRows.push({
          schedule_id: schedule?.id || null,
          shift_id: row.shift_id,
          volunteer_id: row.volunteer_id,
          alert_category: category,
          phone: row.phone,
          twilio_sid: sid,
          status: "sent",
        });
        sent++;
        messagesSent++;
      } catch (err) {
        (logError || console.error)(
          `alertScheduler send error vol ${row.volunteer_id} shift ${row.shift_id}:`,
          err,
        );
        logRows.push({
          schedule_id: schedule?.id || null,
          shift_id: row.shift_id,
          volunteer_id: row.volunteer_id,
          alert_category: category,
          phone: row.phone,
          twilio_sid: null,
          status: "failed",
          error_msg: err.message?.slice(0, 500) || "Unknown error",
        });
        failed++;
        messagesFailed++;
      }
    }
  }

  if (logRows.length) await logShiftAlerts(logRows);
  return { sent, failed, messagesSent, messagesFailed };
}

// ─── T-15: combining shifts that start close together (3.9.0) ────────────────

/**
 * Sort the T-15 candidates into the texts to send now, one array of rows
 * per text.
 *
 * Crew rows: for each volunteer, a row is due when its shift starts
 * T15_MIN_MINUTES–T15_MAX_MINUTES from now. Starting from their earliest
 * due row, the text also takes every other crew row of theirs (due or not,
 * not yet alerted — the candidates are) that starts from then until
 * `combineMinutes` later. A later due row not taken starts its own text.
 * With combineMinutes 0 only seats starting at the same time share a text.
 *
 * Meeting rows: one text each, when due (Jake, 12/2: meetings stay
 * separate).
 *
 * @param {Array<object>} crewRows     getT15CandidateShifts rows
 * @param {Array<object>} meetingRows  getMeetingT15Candidates rows
 * @param {Date}          now
 * @param {string}        tz           Convention time zone
 * @param {number}        combineMinutes  The department's t15_combine_minutes
 * @returns {Array<Array<object>>}  Each inner array is sorted by start time
 */
export function groupT15Rows(crewRows, meetingRows, now, tz, combineMinutes) {
  const nowMs = now.getTime();
  const windowMs = Math.max(0, Number(combineMinutes) || 0) * 60 * 1000;

  /**
   * Whether a shift starting at `startMs` is due for its T-15 now.
   *
   * @param {number} startMs
   * @returns {boolean}
   */
  const isDue = (startMs) => {
    const minutesUntil = (startMs - nowMs) / (60 * 1000);
    return minutesUntil >= T15_MIN_MINUTES && minutesUntil <= T15_MAX_MINUTES;
  };

  /**
   * Pair each row with its start in ms; rows whose start can't be read are
   * dropped (as before 3.9.0).
   *
   * @param {Array<object>} rows
   * @returns {Array<{ row: object, startMs: number }>}
   */
  const timed = (rows) =>
    rows
      .map((row) => ({
        row,
        startMs: shiftToUtc(row.convention_date, row.start_time, tz)?.getTime(),
      }))
      .filter((item) => Number.isFinite(item.startMs));

  const groups = [];

  // Crew rows, per volunteer, in start order.
  const byVolunteer = new Map();
  for (const item of timed(crewRows)) {
    const key = item.row.volunteer_id;
    if (!byVolunteer.has(key)) byVolunteer.set(key, []);
    byVolunteer.get(key).push(item);
  }
  for (const items of byVolunteer.values()) {
    items.sort((a, b) => a.startMs - b.startMs);
    const taken = new Set();
    for (const anchor of items) {
      if (taken.has(anchor) || !isDue(anchor.startMs)) continue;
      const limitMs = anchor.startMs + windowMs;
      const group = items.filter(
        (item) =>
          !taken.has(item) &&
          item.startMs >= anchor.startMs &&
          item.startMs <= limitMs,
      );
      for (const item of group) taken.add(item);
      groups.push(group.map((item) => item.row));
    }
  }

  // Meetings: their own text each.
  for (const item of timed(meetingRows)) {
    if (isDue(item.startMs)) groups.push([item.row]);
  }

  return groups;
}

/**
 * Send the T-15 texts sorted by groupT15Rows and log them.
 *
 * A group of one row gets the usual T-15 text (buildT15Message). A larger
 * group gets one combined text (buildCombinedT15Message); every shift in it
 * is logged in shift_alert_log ('t15min', no schedule) with that text's
 * Twilio SID — once per shift, even if the volunteer holds two seats on it.
 * The log stops each shift's own T-15 later, and lets a reply with any
 * listed code check in to that shift (routes/smsWebhookRoute.js). On
 * failure every shift in the group is logged 'failed' with the same error
 * (a failed shift is tried again while still due, as before).
 *
 * @param {Array<Array<object>>} groups  From groupT15Rows
 * @param {Array<object>} templates  The department's custom_messages rows (3.10.0)
 * @param {string}   accountSid
 * @param {string}   authToken
 * @param {string}   messagingSid
 * @param {Function} logError
 * @returns {Promise<{
 *   sent:           number,   shifts logged 'sent'
 *   failed:         number,   shifts logged 'failed'
 *   messagesSent:   number,   texts that went out
 *   messagesFailed: number,   texts that failed
 * }>}
 */
export async function sendT15Groups(
  groups,
  templates,
  accountSid,
  authToken,
  messagingSid,
  logError,
) {
  let sent = 0,
    failed = 0,
    messagesSent = 0,
    messagesFailed = 0;
  const logRows = [];
  const runId = reminderRunId(null);

  for (const group of groups) {
    if (!group.length) continue;
    const first = group[0];
    const body =
      group.length === 1
        ? buildT15Message(templates, first)
        : buildCombinedT15Message(templates, group);
    const shiftIds = [...new Set(group.map((r) => r.shift_id))];

    let sid = null;
    let errMsg = null;
    try {
      sid = await sendAlertSms(
        first.phone,
        body,
        accountSid,
        authToken,
        messagingSid,
        {
          source: "shift_reminder",
          runId,
          volunteerId: first.volunteer_id,
          recipientName: rowName(first),
        },
      );
      messagesSent++;
    } catch (err) {
      (logError || console.error)(
        `alertScheduler T-15 send error vol ${first.volunteer_id} ` +
          `shift${shiftIds.length === 1 ? "" : "s"} ${shiftIds.join(", ")}:`,
        err,
      );
      errMsg = err.message?.slice(0, 500) || "Unknown error";
      messagesFailed++;
    }

    for (const shiftId of shiftIds) {
      logRows.push({
        schedule_id: null,
        shift_id: shiftId,
        volunteer_id: first.volunteer_id,
        alert_category: "t15min",
        phone: first.phone,
        twilio_sid: sid,
        status: errMsg ? "failed" : "sent",
        error_msg: errMsg,
      });
      if (errMsg) failed++;
      else sent++;
    }
  }

  if (logRows.length) await logShiftAlerts(logRows);
  return { sent, failed, messagesSent, messagesFailed };
}

// ─── End-of-shift texts (3.10.0, TODO #3) ─────────────────────────────────────

/**
 * The end-of-shift candidates due now (3.10.0): the shift ends in its
 * crew's end_reminder_minutes, give or take a minute, and the volunteer is
 * not also on the next shift at the same location (stays_on). One row per
 * (volunteer, shift): a second seat on the same shift is dropped.
 *
 * @param {Array<object>} rows  getShiftEndCandidates rows
 * @param {Date}   now
 * @param {string} tz  Convention time zone
 * @returns {Array<object>}
 */
export function dueShiftEndRows(rows, now, tz) {
  const seen = new Set();
  return rows.filter((row) => {
    if (row.stays_on) return false;
    const endUtc = shiftToUtc(row.convention_date, row.end_time, tz);
    if (!endUtc) return false;
    const minutesUntil = (endUtc - now) / (60 * 1000);
    const target = Number(row.end_reminder_minutes) || 10;
    if (minutesUntil < target - 1 || minutesUntil > target + 1) return false;
    const key = `${row.volunteer_id}|${row.shift_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Send the end-of-shift texts (3.10.0) and log them in shift_alert_log as
 * 'shift_end' (no schedule), which stops a second one.
 *
 * @param {Array<object>} rows  From dueShiftEndRows
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {string}   accountSid
 * @param {string}   authToken
 * @param {string}   messagingSid
 * @param {Function} logError
 * @returns {Promise<{ sent: number, failed: number }>}
 */
export async function sendShiftEndRows(
  rows,
  templates,
  accountSid,
  authToken,
  messagingSid,
  logError,
) {
  let sent = 0,
    failed = 0;
  const logRows = [];
  const runId = `shift_end:${todayEastern()}`;

  for (const row of rows) {
    const body = buildShiftEndMessage(templates, row);
    try {
      const sid = await sendAlertSms(
        row.phone,
        body,
        accountSid,
        authToken,
        messagingSid,
        {
          source: "shift_reminder",
          runId,
          volunteerId: row.volunteer_id,
          recipientName: rowName(row),
        },
      );
      logRows.push({
        schedule_id: null,
        shift_id: row.shift_id,
        volunteer_id: row.volunteer_id,
        alert_category: "shift_end",
        phone: row.phone,
        twilio_sid: sid,
        status: "sent",
      });
      sent++;
    } catch (err) {
      (logError || console.error)(
        `alertScheduler end-of-shift send error vol ${row.volunteer_id} shift ${row.shift_id}:`,
        err,
      );
      logRows.push({
        schedule_id: null,
        shift_id: row.shift_id,
        volunteer_id: row.volunteer_id,
        alert_category: "shift_end",
        phone: row.phone,
        twilio_sid: null,
        status: "failed",
        error_msg: err.message?.slice(0, 500) || "Unknown error",
      });
      failed++;
    }
  }

  if (logRows.length) await logShiftAlerts(logRows);
  return { sent, failed };
}

// ─── Scheduler tick ───────────────────────────────────────────────────────────

/**
 * Single scheduler tick — runs every 60 seconds.
 * Checks burst schedules, T-15 rolling alerts and (3.10.0) end-of-shift
 * texts.
 *
 * The convention year is resolved on every tick via getActiveYear(), so a
 * rollover takes effect without restarting the app.
 *
 * @param {{
 *   accountSid:   string,
 *   authToken:    string,
 *   messagingSid: string,
 *   logError:     Function,
 * }} deps
 * @param {number} departmentId  The department this tick runs for (its
 *                               t15_combine_minutes decides how T-15 texts
 *                               are combined)
 * @returns {Promise<void>}
 */
async function tick(deps, departmentId) {
  const { accountSid, authToken, messagingSid, logError } = deps;


  // Mutex: skip this tick entirely if the previous one is still running.
  // This is the primary defence against concurrent sends — without it, a
  // single slow Twilio batch can cause every subsequent tick to also fire
  // (because shift_alert_log hasn't been written yet), multiplying sends.
  if (tickInProgress) {
    (logError || console.warn)(
      "alertScheduler: previous tick still in flight, skipping this run.",
    );
    return;
  }
  tickInProgress = true;

  try {
    const year = await getActiveYear();
    const tz = await getConventionTimeZone();
    const now = new Date();
    const today = conventionToday(now, tz);

    // ── 1. Burst schedules ───────────────────────────────────────────────────
    let schedules;
    try {
      schedules = await getAlertSchedules(year);
    } catch (err) {
      (logError || console.error)(
        "alertScheduler: failed to load schedules:",
        err,
      );
      return;
    }

    const burstWindowMs = BURST_WINDOW_MINUTES * 60 * 1000;

    for (const schedule of schedules) {
      if (!schedule.active) continue;
      if (schedule.alert_category === "t15min") continue;
      if (!schedule.fire_date) continue;
      if (!schedule.fire_time_local && !schedule.fire_time_utc) continue;

      const fireDateStr = new Date(schedule.fire_date)
        .toISOString()
        .slice(0, 10);
      const fireUtc = scheduleFireAt(schedule, tz);
      if (!fireUtc) {
        (logError || console.error)(
          `alertScheduler: schedule ${schedule.id} has an unreadable fire time, skipping:`,
          schedule.fire_time_local ?? schedule.fire_time_utc,
        );
        continue;
      }
      const msAgo = now - fireUtc;

      // Only fire if scheduled time is within the past BURST_WINDOW_MINUTES.
      // Guard against NaN: a malformed/invalid fire instant produces NaN
      // comparisons which are always false, which would otherwise let the
      // burst fire on every 60-second tick indefinitely.
      if (!Number.isFinite(msAgo) || msAgo < 0 || msAgo > burstWindowMs) {
        continue;
      }

      // Within-process idempotency: skip burst instances we've already
      // dispatched. shift_alert_log handles dedupe across restarts; this
      // Set handles dedupe within a single process even if the log INSERT
      // is delayed. With the tickInProgress mutex above, overlap is no
      // longer possible — this is a second layer of defence.
      const burstKey = `${schedule.id}|${fireDateStr}`;
      if (burstFired.has(burstKey)) continue;

      try {
        const rows = await getShiftsForAlertBurst({
          scheduleId: schedule.id,
          alertCategory: schedule.alert_category,
          fireDate: fireDateStr,
          departments: schedule.departments || null,
          includeNullDept: !!schedule.include_null_dept,
          year,
        });

        // Even when there are no eligible rows (all already logged), mark
        // the burst as fired so subsequent ticks within the window skip
        // the DB roundtrip entirely.
        if (!rows.length) {
          burstFired.add(burstKey);
          continue;
        }

        // Mark fired BEFORE the send. If sendRows throws partway, the
        // partial state is in shift_alert_log and we deliberately do NOT
        // auto-retry within this process — manual investigation is safer
        // than risking another round of duplicate spam.
        burstFired.add(burstKey);

        const { sent, failed, messagesSent, messagesFailed } = await sendRows(
          rows,
          schedule,
          schedule.alert_category,
          accountSid,
          authToken,
          messagingSid,
          logError,
        );
        const sentDetail =
          messagesSent === sent
            ? `sent ${sent}`
            : `sent ${messagesSent} messages (${sent} shifts)`;
        const failedDetail =
          messagesFailed === failed
            ? `failed ${failed}`
            : `failed ${messagesFailed} messages (${failed} shifts)`;
        (logError || console.info)(
          `alertScheduler: schedule ${schedule.id} "${schedule.name}" ` +
            `→ ${sentDetail}, ${failedDetail}`,
        );
      } catch (err) {
        (logError || console.error)(
          `alertScheduler: error processing schedule ${schedule.id}:`,
          err,
        );
      }
    }

    // ── 2. T-15 rolling ─────────────────────────────────────────────────────
    // Crew shifts and meeting shifts are queried separately. Meeting alerts
    // go to all day volunteers not scheduled during the meeting.
    // groupT15Rows (3.9.0) folds a volunteer's crew shifts that start within
    // the department's t15_combine_minutes into one text.
    // The tickInProgress mutex above is the dedupe story for T-15 — each
    // (shift, volunteer) pair is gated by shift_alert_log on the SQL side,
    // and ticks can no longer overlap, so the log always wins the race.
    try {
      const [crewCandidates, meetingCandidates] = await Promise.all([
        getT15CandidateShifts(year, today),
        getMeetingT15Candidates(year, today),
      ]);

      // Read the setting only when some crew shift is due (one query).
      const anyCrewDue = crewCandidates.some((row) => {
        const shiftUtc = shiftToUtc(row.convention_date, row.start_time, tz);
        if (!shiftUtc) return false;
        const minutesUntil = (shiftUtc - now) / (60 * 1000);
        return (
          minutesUntil >= T15_MIN_MINUTES && minutesUntil <= T15_MAX_MINUTES
        );
      });
      const combineMinutes = anyCrewDue
        ? await getT15CombineMinutes(departmentId)
        : 0;

      const groups = groupT15Rows(
        crewCandidates,
        meetingCandidates,
        now,
        tz,
        combineMinutes,
      );

      if (groups.length) {
        const templates = await getCustomMessages();
        const { sent, failed, messagesSent, messagesFailed } =
          await sendT15Groups(
            groups,
            templates,
            accountSid,
            authToken,
            messagingSid,
            logError,
          );
        const sentDetail =
          messagesSent === sent
            ? `sent ${sent}`
            : `sent ${messagesSent} messages (${sent} shifts)`;
        const failedDetail =
          messagesFailed === failed
            ? `failed ${failed}`
            : `failed ${messagesFailed} messages (${failed} shifts)`;
        (logError || console.info)(
          `alertScheduler: T-15 → ${sentDetail}, ${failedDetail}`,
        );
      }
    } catch (err) {
      (logError || console.error)("alertScheduler: T-15 check error:", err);
    }

    // ── 3. End of shift (3.10.0) ────────────────────────────────────────────
    // Crews with end-of-shift reminders on; gated by shift_alert_log
    // ('shift_end') like T-15, and by the tickInProgress mutex.
    try {
      const endRows = dueShiftEndRows(
        await getShiftEndCandidates(year, today),
        now,
        tz,
      );
      if (endRows.length) {
        const templates = await getCustomMessages();
        const { sent, failed } = await sendShiftEndRows(
          endRows,
          templates,
          accountSid,
          authToken,
          messagingSid,
          logError,
        );
        (logError || console.info)(
          `alertScheduler: end of shift → sent ${sent}, failed ${failed}`,
        );
      }
    } catch (err) {
      (logError || console.error)("alertScheduler: end-of-shift check error:", err);
    }
  } finally {
    // Always release the mutex, even if an error was thrown above.
    tickInProgress = false;
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Start the alert scheduler. Call once at app startup after Twilio is ready.
 *
 * Fires an immediate first tick, then every 60 seconds thereafter. Each
 * tick runs once per active department (forEachActiveDepartment).
 * Uses interval.unref() so the scheduler does not prevent graceful shutdown.
 *
 * @param {{
 *   accountSid:    string,
 *   authToken:     string,
 *   messagingSid:  string,
 *   logError?:     Function,
 * }} deps
 * @returns {{ stop: () => void }}  Call stop() to cancel (useful in tests)
 */
export function startAlertScheduler(deps) {
  // One tick per active department, one after another: with row-level
  // security on, each tick only sees that department's shifts and alerts.
  const runAll = () =>
    forEachActiveDepartment((departmentId) => tick(deps, departmentId));

  const interval = setInterval(() => {
    runAll().catch((err) => {
      (deps.logError || console.error)(
        "alertScheduler: unhandled tick error:",
        err,
      );
    });
  }, 60 * 1000);

  interval.unref();

  // Immediate first tick — catches anything that fired while the server was down
  runAll().catch((err) => {
    (deps.logError || console.error)(
      "alertScheduler: initial tick error:",
      err,
    );
  });

  return { stop: () => clearInterval(interval) };
}
