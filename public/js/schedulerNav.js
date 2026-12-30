/**
 * @file schedulerNav.js
 * @description Links and prompts that send the Scheduler user where a
 * problem is fixed (3.6.0, TODO #22 Scheduler navigation):
 *   - links to other pages, opened in a new tab so the Scheduler stays put:
 *     Timelines at a shift (Edit shift / Edit seats), a crew's roles, Crew
 *     Assignments for a crew, a volunteer's schedule and edit page;
 *   - the "No scheduler data" empty state links to the selected day in
 *     Timelines;
 *   - when the pool is filtered to a crew nobody is on, a prompt links to
 *     Crew Assignments for that crew;
 *   - the day banner shows how many open findings the last Schedule Analysis
 *     has for the day, linked to the Conflict Grid;
 *   - a small toast for results (e.g. "Schedule sent").
 *
 * Permissions come from window.AppPermissions (public/js/permissions.js);
 * links the person can't use aren't shown. The server checks every page
 * anyway.
 */

/**
 * Whether the person holds a permission.
 *
 * @param {string} key
 * @returns {boolean}
 */
export function can(key) {
  return !!window.AppPermissions?.can?.(key);
}

/**
 * Open a page in a new tab.
 *
 * @param {string} href
 * @returns {void}
 */
export function openInNewTab(href) {
  window.open(href, "_blank", "noopener");
}

/**
 * Timelines at a shift (3.6.0, timelinesFix.js "goto"): opens the shift's
 * session, highlights it, and opens the shift form ("shift") or the
 * location's seats form ("seats").
 *
 * @param {{ dayId: number, shiftId: number, assignmentId?: number|null,
 *           open: 'shift'|'seats' }} p
 * @returns {string}
 */
export function timelinesShiftHref({ dayId, shiftId, assignmentId = null, open }) {
  const params = new URLSearchParams({ dayId: String(dayId), goto: open, shiftId: String(shiftId) });
  if (assignmentId) params.set("saId", String(assignmentId));
  return `/oversight/tools/timelines?${params.toString()}#day-sessions`;
}

/**
 * Department Settings → Roles with a crew's section open (crewRoles.js
 * ?roles=; 3.16.1, was the Crews page's Roles box).
 *
 * @param {number} crewId
 * @returns {string}
 */
export function crewRolesHref(crewId) {
  return `/oversight/tools/department?roles=${encodeURIComponent(String(crewId))}#roles`;
}

/**
 * Crew Assignments filtered to one crew (crewMatrix.js ?crew=).
 *
 * @param {number} crewId
 * @returns {string}
 */
export function crewAssignmentsHref(crewId) {
  return `/oversight/tools/crew-assignments?crew=${encodeURIComponent(String(crewId))}`;
}

/**
 * Whether to offer "Message these people" (3.36.0): someone who can send
 * campaigns, and not on a closed year, since campaigns belong to this one.
 *
 * @returns {boolean}
 */
export function canMessagePeople() {
  return can("campaigns.send") && document.body.dataset.readOnly !== "true";
}

/**
 * Campaign Center with these people selected (3.36.0, campaignCenter.js
 * "#people="). They are after the #, so they aren't sent to the server or
 * logged; the page takes them out of the address once it has read them.
 *
 * @param {number[]} volunteerIds
 * @returns {string}
 */
export function messagePeopleHref(volunteerIds) {
  return `/oversight/tools/campaigns#people=${volunteerIds.join(",")}`;
}

/**
 * Show a short message at the bottom of the screen for a few seconds.
 *
 * @param {string} text
 * @param {'success'|'danger'|'info'} [kind]
 * @returns {void}
 */
export function showToast(text, kind = "success") {
  document.querySelector(".sched-toast")?.remove();
  const toast = document.createElement("div");
  toast.className = `sched-toast sched-toast--${kind}`;
  toast.setAttribute("role", "status");
  toast.textContent = text;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

/**
 * Send a volunteer their schedule by text or email (POST
 * /api/volunteer-schedule/:id/send, schedules.sendToVolunteer).
 *
 * @param {number} volunteerId
 * @param {'sms'|'email'} channel
 * @param {string} name  For the messages.
 * @returns {Promise<void>}
 */
export async function sendSchedule(volunteerId, channel, name) {
  const how = channel === "sms" ? "text" : "email";
  if (!window.confirm(`Send ${name} their schedule by ${how}?`)) return;
  try {
    const res = await fetch(`/api/volunteer-schedule/${volunteerId}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CSRF-Token": document.querySelector('meta[name="csrf-token"]')?.content || "",
      },
      body: JSON.stringify({ channel }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success !== false) {
      showToast(`Schedule sent to ${name} by ${how}.`);
    } else {
      showToast(`Couldn't send the schedule: ${data?.error || `server error ${res.status}`}`, "danger");
    }
  } catch {
    showToast("Couldn't send the schedule: the server couldn't be reached.", "danger");
  }
}

// ── Prompts ──────────────────────────────────────────────────────────────

/** Rule-engine finding types the day badge counts (not AI observations). */
const COUNTED_TYPES = new Set([
  "time_overlap", "double_booking", "blackout_violation", "pre_session_overload",
  "post_session_overload", "understaffed", "missing_lead", "role_requirement",
  "bad_shift_times", "duplicate_location",
  "back_to_back", "long_stretch", // 3.12.0
]);

/** Findings of the last analysis run, fetched once per page. @type {Promise<object[]>|null} */
let _findings = null;

/**
 * The last analysis run's findings (empty when the person can't run the
 * analysis or there is no run).
 *
 * @returns {Promise<object[]>}
 */
function _loadFindings() {
  if (!can("scheduler.analyze")) return Promise.resolve([]);
  if (!_findings) {
    _findings = fetch("/api/schedule/violations")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (Array.isArray(d?.violations) ? d.violations : []))
      .catch(() => []);
  }
  return _findings;
}

/**
 * Add "N findings from the last analysis" to the day banner when the last
 * run has open findings for the day.
 *
 * @param {number} dayId
 * @returns {Promise<void>}
 */
async function _showDayFindings(dayId) {
  const findings = await _loadFindings();
  const open = findings.filter(
    (v) => Number(v.convention_day_id) === dayId && !v.acknowledged && COUNTED_TYPES.has(v.violation_type),
  );
  const banner = document.querySelector("#schedulerBannerSlot .scheduler-day-banner");
  if (!banner) return;
  banner.querySelector(".sched-findings-link")?.remove();
  if (!open.length) return;
  const link = document.createElement("a");
  link.className = "sched-findings-link";
  link.href = "/oversight/tools/conflict-grid";
  link.target = "_blank";
  link.rel = "noopener";
  link.title = "Open Schedule Analysis on the Conflict Grid (each finding has a Fix button)";
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-triangle-exclamation me-1";
  icon.setAttribute("aria-hidden", "true");
  link.append(icon, `${open.length} finding${open.length === 1 ? "" : "s"} from the last analysis`);
  banner.appendChild(link);
}

/**
 * Point the "No scheduler data" link at the selected day in Timelines.
 *
 * @param {number|null} dayId
 * @returns {void}
 */
function _updateEmptyStateLink(dayId) {
  const link = /** @type {HTMLAnchorElement|null} */ (document.getElementById("schedulerNoDataLink"));
  if (!link) return;
  link.href = dayId ? `/oversight/tools/timelines?dayId=${dayId}#day-sessions` : "/oversight/tools/timelines";
}

/**
 * When the pool is filtered to a crew nobody is on, say so above the pool
 * and link to Crew Assignments for that crew.
 *
 * @param {{ crewId: number|null, crewName: string, crewMembers: number }} detail
 * @returns {void}
 */
function _showCrewPrompt({ crewId, crewName, crewMembers }) {
  document.getElementById("schedulerCrewPrompt")?.remove();
  if (!crewId || crewMembers > 0) return;
  const pool = document.getElementById("name-pool");
  if (!pool) return;
  const box = document.createElement("div");
  box.id = "schedulerCrewPrompt";
  box.className = "sched-crew-prompt small";
  box.append(`Nobody is on the ${crewName || "selected"} crew yet.`);
  if (can("crews.assign")) {
    const link = document.createElement("a");
    link.href = crewAssignmentsHref(crewId);
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Add people in Crew Assignments";
    box.append(" ", link);
  }
  pool.before(box);
}

/**
 * Wire the prompts to the Scheduler's events.
 *
 * @returns {void}
 */
export function initSchedulerNav() {
  document.addEventListener("scheduler:dayChange", (e) => {
    _updateEmptyStateLink(Number(/** @type {CustomEvent} */ (e).detail?.dayId) || null);
  });
  document.addEventListener("scheduler:dayReady", (e) => {
    const { dayId, hasGrid } = /** @type {CustomEvent} */ (e).detail || {};
    if (hasGrid && dayId) _showDayFindings(Number(dayId));
  });
  document.addEventListener("scheduler:poolFiltered", (e) => {
    _showCrewPrompt(/** @type {CustomEvent} */ (e).detail || {});
  });
}
