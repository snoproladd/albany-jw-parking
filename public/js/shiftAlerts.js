/**
 * @file shiftAlerts.js
 * @description Client-side controller for the Shift Alerts management page.
 *
 * Responsibilities:
 *  - Render alert schedule cards from server-seeded JSON data.
 *  - Drive the create/edit offcanvas form with live SMS preview.
 *  - Handle create (POST), update (PUT), and deactivate (DELETE) operations.
 *  - Trigger manual burst sends (POST /:id/send) with result toasts.
 *  - Load and display the send log with optional status/schedule filters.
 */

"use strict";

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Human-readable labels for each alert category slug.
 * @type {Record<string, string>}
 */
const CAT_LABELS = {
  next_day: "Next Day",
  same_day: "Same Day",
  all_upcoming: "All Upcoming",
  t15min: "T\u201115 Rolling",
  // 3.10.0: end-of-shift texts (Send Log only; set per crew on Department Settings → Crews)
  shift_end: "Shift end",
};

/**
 * CSS class suffix for each category badge.
 * @type {Record<string, string>}
 */
const CAT_BADGE_CLASS = {
  next_day: "sa-badge-next-day",
  same_day: "sa-badge-same-day",
  all_upcoming: "sa-badge-all-upcoming",
  t15min: "sa-badge-t15min",
  shift_end: "sa-badge-shift-end",
};

/**
 * Crew names by crew key, read from the form's crew checkboxes, which the
 * page draws from the department's crews (3.3.0; was a fixed list).
 * @type {Record<string, string>}
 */
const DEPT_LABELS = Object.fromEntries(
  Array.from(document.querySelectorAll(".sa-dept-check")).map((input) => [
    input.value,
    document.querySelector(`label[for="${input.id}"]`)?.textContent?.trim() || input.value,
  ]),
);

/**
 * Default template for advance (burst) alerts (next_day / same_day).
 * Mirrors DEFAULT_ADVANCE_TEMPLATE in lib/alertScheduler.js so the live
 * preview matches what volunteers actually receive. Keep these two
 * constants in sync when changing wording.
 */
const DEFAULT_ADVANCE_TPL =
  `Albany JW Parking: Hi {firstName}, reminder: your {shiftType} shift{role} is {date} ` +
  `at {time}. We'll text you 15 minutes before it starts. Can't make it? ` +
  `Contact your overseer. Reply STOP to opt out.`;

/**
 * Default template for all_upcoming aggregate alerts.
 * Mirrors DEFAULT_AGGREGATE_TEMPLATE in lib/alertScheduler.js so the live
 * preview here matches what volunteers actually receive. Keep these two
 * constants in sync when changing wording.
 */
const DEFAULT_AGGREGATE_TPL =
  `Albany JW Parking: Hi {firstName}, here are your upcoming shifts:\n` +
  `{shifts}\n` +
  `We'll send a reminder 15 minutes before each. Can't make one? ` +
  `Contact your overseer. Reply STOP to opt out.`;

/**
 * Sample {shifts} expansion used by updatePreview() to render a realistic
 * aggregate-alert preview. Uses the same compact bullet format as
 * formatShiftLine() server-side: "- Fri Aug 7, 7:00 AM - Ingress", with the
 * crew role tag when the seat is tagged (3.4.0).
 */
const SAMPLE_SHIFTS_BLOCK =
  `- Fri Aug 7, 7:00 AM - Ingress [L]\n` +
  `- Sat Aug 8, 8:00 AM - Security\n` +
  `- Sun Aug 9, 2:00 PM - Egress`;

// ─── Module state ─────────────────────────────────────────────────────────────

/** @type {Array<object>} Current in-memory schedule list. */
let schedules = [];

/** @type {number} Convention year for all API calls. */
let saYear = new Date().getFullYear();

/** @type {import('bootstrap').Offcanvas | null} */
let offcanvas = null;

/** @type {boolean} Whether the log tab has been loaded at least once. */
let logLoaded = false;

// ─── Utility helpers ──────────────────────────────────────────────────────────

/**
 * Return the CSRF token from the page's <meta name="csrf-token"> tag.
 *
 * @returns {string}
 */
function getCsrf() {
  return document.querySelector('meta[name="csrf-token"]')?.content ?? "";
}

/**
 * Show a transient Bootstrap toast notification.
 *
 * @param {string} message   HTML-safe message text.
 * @param {'success'|'danger'|'warning'|'info'} [type]  Bootstrap color variant.
 */
function showToast(message, type = "success") {
  const container = document.getElementById("saToastContainer");
  if (!container) return;

  const el = document.createElement("div");
  el.className = `toast align-items-center text-bg-${type} border-0`;
  el.setAttribute("role", "alert");
  el.setAttribute("aria-live", "assertive");
  el.setAttribute("aria-atomic", "true");
  el.innerHTML = `
        <div class="d-flex">
            <div class="toast-body">${message}</div>
            <button type="button" class="btn-close btn-close-white me-2 m-auto"
                    data-bs-dismiss="toast" aria-label="Close"></button>
        </div>`;

  container.appendChild(el);
  const bsToast = new bootstrap.Toast(el, { delay: 4500 });
  bsToast.show();
  el.addEventListener("hidden.bs.toast", () => el.remove());
}

/**
 * Escape a string for safe insertion into HTML.
 *
 * @param {string} str
 * @returns {string}
 */
function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Format an ISO date string as a short readable date in UTC.
 * Example: "2026-08-07" → "Fri, Aug 7, 2026"
 *
 * @param {string | null | undefined} iso
 * @returns {string}
 */
function fmtDate(iso) {
  if (!iso) return "\u2014";
  return new Date(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

import {
  fmtTimeInput,
  bindTimeInput,
  validateTimeInput,
} from './timeUtils.js';

/**
 * Format a schedule's fire time for its card: the convention clock time
 * with the convention zone's abbreviation, e.g. "7:00 PM EDT". Fire times
 * are convention times (fire_time_local on fire_date), the same as shifts.
 *
 * @param {object} s  Schedule row (fire_date, fire_time_local)
 * @returns {string}  e.g. "7:00 PM EDT", or "\u2014" when there is no time
 */
function fmtFireTime(s) {
  const hhmm = fmtTimeInput(s.fire_time_local);
  if (!hhmm || !s.fire_date) return "\u2014";
  const dateStr = new Date(s.fire_date).toISOString().slice(0, 10);
  const at = window.ConventionTime?.localToUtc(dateStr, hhmm);
  if (!at || Number.isNaN(at.getTime())) return hhmm;
  return at.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: window.ConventionTime.timeZone,
    timeZoneName: "short",
  });
}

/**
 * Parse a JSON-encoded departments string into an array of keys.
 *
 * @param {string | null | undefined} raw
 * @returns {string[]}
 */
function parseDepts(raw) {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

// ─── Schedule card rendering ──────────────────────────────────────────────────

/**
 * Build the HTML string for a single schedule card.
 *
 * @param {object} s  Schedule row object from the server.
 * @returns {string}  HTML to inject into the card list container.
 */
function buildScheduleCard(s) {
  const catClass = CAT_BADGE_CLASS[s.alert_category] ?? "";
  const catLabel = CAT_LABELS[s.alert_category] ?? s.alert_category;
  const isT15 = s.alert_category === "t15min";

  const fireDisplay = isT15
    ? '<span class="text-muted fst-italic">auto-rolling</span>'
    : `${fmtDate(s.fire_date)} at ${fmtFireTime(s)}`;

  const depts = parseDepts(s.departments);
  const deptHtml = depts.length
    ? depts
        .map(
          (d) =>
            `<span class="sa-dept-chip">${escHtml(DEPT_LABELS[d] ?? d)}</span>`,
        )
        .join(" ")
    : '<span class="text-muted sa-text-sm">All crews</span>';

  const activeBadge = s.active
    ? '<span class="badge text-bg-success">Active</span>'
    : '<span class="badge text-bg-secondary">Inactive</span>';

  const sendBtn =
    s.active && !isT15
      ? `<button class="btn btn-outline-primary btn-sm"
                   data-action="send" data-id="${s.id}">
               <i class="fa-solid fa-paper-plane me-1"></i>Send Now
           </button>`
      : "";

  const toggleLabel = s.active ? "Deactivate" : "Reactivate";
  const toggleIcon = s.active ? "fa-ban" : "fa-circle-check";
  const toggleClass = s.active ? "btn-outline-danger" : "btn-outline-success";

  const deleteBtn = !s.active
    ? `<button class="btn btn-outline-danger btn-sm"
                   data-action="delete" data-id="${s.id}">
               <i class="fa-solid fa-trash me-1"></i>Delete
           </button>`
    : "";

  const previewId = `saPreview-${s.id}`;

  return `
        <div class="sa-schedule-card mb-3${s.active ? "" : " sa-schedule-card--inactive"}"
             data-id="${s.id}">
            <div class="d-flex align-items-start justify-content-between gap-2 flex-wrap">
                <div class="flex-grow-1 min-w-0">
                    <div class="sa-schedule-title">${escHtml(s.name)}</div>
                    <div class="sa-schedule-meta d-flex flex-wrap align-items-center gap-2 mt-1">
                        <span class="sa-cat-badge ${catClass}">${catLabel}</span>
                        ${activeBadge}
                        <span>${fireDisplay}</span>
                    </div>
                    <div class="d-flex flex-wrap gap-1 mt-2">${deptHtml}</div>
                    ${
                      s.include_null_dept
                        ? '<div class="form-text mt-1"><i class="fa-solid fa-circle-info fa-xs me-1"></i>Includes volunteers with no dept.</div>'
                        : ""
                    }
                    ${
                      s.message_override
                        ? '<div class="form-text mt-1"><i class="fa-solid fa-pen fa-xs me-1"></i>Custom message override active.</div>'
                        : ""
                    }
                </div>
                <div class="d-flex flex-column gap-1 flex-shrink-0 sa-card-actions">
                    ${sendBtn}
                    <button class="btn btn-outline-secondary btn-sm"
                            data-action="edit" data-id="${s.id}">
                        <i class="fa-solid fa-pencil me-1"></i>Edit
                    </button>
                    <button class="btn ${toggleClass} btn-sm"
                            data-action="toggle"
                            data-id="${s.id}"
                            data-active="${s.active ? "1" : "0"}">
                        <i class="fa-solid ${toggleIcon} me-1"></i>${toggleLabel}
                    </button>
                    ${deleteBtn}
                </div>
            </div>
            <div class="sa-preview-toggle mt-2">
                <button class="btn btn-link btn-sm p-0 text-decoration-none"
                        data-action="preview" data-id="${s.id}"
                        data-bs-toggle="collapse"
                        data-bs-target="#${previewId}"
                        aria-expanded="false">
                    <i class="fa-solid fa-chevron-down fa-xs me-1"></i>Next Alert Preview
                </button>
            </div>
            <div class="collapse" id="${previewId}" data-preview-loaded="false">
                <div class="sa-preview-body mt-2">
                    <div class="sa-preview-loading text-muted sa-text-sm">
                        <i class="fa-solid fa-spinner fa-spin me-1"></i>Loading…
                    </div>
                </div>
            </div>
        </div>`;
}

/**
 * Re-render the full schedule card list from the in-memory `schedules` array.
 */
function renderSchedules() {
  const container = document.getElementById("saScheduleList");
  if (!container) return;

  if (!schedules.length) {
    container.innerHTML = `
            <div class="sa-empty">
                <div class="sa-empty-icon"><i class="fa-solid fa-bell-slash"></i></div>
                <div>No alert schedules yet for ${saYear}.</div>
                <div class="mt-2 text-muted sa-text-md">
                    Click <strong>New Schedule</strong> to create one.
                </div>
            </div>`;
    return;
  }

  container.innerHTML = schedules.map(buildScheduleCard).join("");
}

// ─── Offcanvas form ───────────────────────────────────────────────────────────

/**
 * Reset the offcanvas form and optionally populate it from an existing schedule.
 * Opens the offcanvas after populating.
 *
 * @param {object | null} schedule  Existing schedule to edit, or null for new.
 */
function openForm(schedule) {
  const titleEl = document.getElementById("saOffcanvasLabel");
  const idEl = document.getElementById("saFormId");

  if (schedule) {
    titleEl.textContent = "Edit Schedule";
    idEl.value = String(schedule.id);

    document.getElementById("saFormName").value = schedule.name ?? "";
    document.getElementById("saFormCategory").value =
      schedule.alert_category ?? "next_day";
    document.getElementById("saFormFireDate").value = schedule.fire_date
      ? new Date(schedule.fire_date).toISOString().slice(0, 10)
      : "";
    // Convention clock time, shown as entered.
    document.getElementById("saFormFireTime").value = fmtTimeInput(
      schedule.fire_time_local,
    );
    document.getElementById("saFormIncludeNull").checked =
      !!schedule.include_null_dept;
    document.getElementById("saFormActive").checked = !!schedule.active;
    document.getElementById("saFormOverride").value =
      schedule.message_override ?? "";
    document.getElementById("saActiveWrap").classList.remove("d-none");

    const depts = parseDepts(schedule.departments);
    document.querySelectorAll(".sa-dept-check").forEach((cb) => {
      cb.checked = depts.includes(cb.value);
    });
  } else {
    titleEl.textContent = "New Schedule";
    idEl.value = "";

    document.getElementById("saFormName").value = "";
    document.getElementById("saFormCategory").value = "next_day";
    document.getElementById("saFormFireDate").value = "";
    document.getElementById("saFormFireTime").value = "";
    document.getElementById("saFormIncludeNull").checked = true;
    document.getElementById("saFormActive").checked = true;
    document.getElementById("saFormOverride").value = "";
    document.getElementById("saActiveWrap").classList.add("d-none");

    document.querySelectorAll(".sa-dept-check").forEach((cb) => {
      cb.checked = false;
    });
  }

  syncFireDateVisibility();
  updatePreview();
  offcanvas.show();
}

/**
 * Show or hide the fire date/time row based on the selected category.
 * The t15min category fires automatically and requires no scheduled time.
 * 3.10.0: T-15 texts are worded as custom messages (Department Settings →
 * Messaging, Crew Messages), so their schedule has no message box — a note
 * points there instead.
 */
function syncFireDateVisibility() {
  const cat = document.getElementById("saFormCategory")?.value;
  const wrap = document.getElementById("saFireDateWrap");
  if (wrap) wrap.classList.toggle("d-none", cat === "t15min");
  document.getElementById("saOverrideWrap")?.classList.toggle("d-none", cat === "t15min");
  document.getElementById("saT15WordingNote")?.classList.toggle("d-none", cat !== "t15min");
}

/**
 * Rebuild the live SMS preview using the current form state.
 * Uses the override text if present, otherwise the appropriate default
 * template for the selected category. Also triggers validateTemplate() so
 * the warning row stays in sync with every preview refresh.
 */
function updatePreview() {
  const cat = document.getElementById("saFormCategory")?.value ?? "next_day";
  const override = (
    document.getElementById("saFormOverride")?.value ?? ""
  ).trim();
  const preview = document.getElementById("saPreviewBox");
  if (!preview) return;

  // T-15 wording lives in the custom messages (3.10.0); nothing to preview here.
  if (cat === "t15min") {
    preview.textContent = "";
    validateTemplate(cat, "");
    return;
  }

  let tpl;
  if (override) {
    tpl = override;
  } else if (cat === "all_upcoming") {
    tpl = DEFAULT_AGGREGATE_TPL;
  } else {
    tpl = DEFAULT_ADVANCE_TPL;
  }

  const rendered = tpl
    .replace(/\{firstName\}/g, "Jordan")
    .replace(/\{shiftType\}/g, "Ingress")
    .replace(/\{shiftLabel\}/g, "Shift A")
    .replace(/\{time\}/g, "7:00 AM")
    .replace(/\{date\}/g, "Friday, August 7")
    .replace(/\{code\}/g, "FRIN")
    .replace(/\{shifts\}/g, SAMPLE_SHIFTS_BLOCK)
    // Crew role samples (3.4.0) — the real values come from each seat
    .replace(/\{role\}/g, " as Lead")
    .replace(/\{roleName\}/g, "Lead")
    .replace(/\{duty\}/g, "\nDuty: East gate")
    .replace(/\{leads\}/g, cat === "t15min" ? "\nLead: Sam Rivera (518-555-0142)" : "")
    .replace(/\{rendezvous\}/g, "");

  preview.textContent = rendered;
  preview.classList.toggle("sa-msg-preview--custom", !!override);

  validateTemplate(cat, override);
}

/**
 * Show or hide the template-warning row based on whether the current
 * override is missing placeholders critical for its alert category.
 *
 * Rules (override only — empty override always passes since the default
 * templates are known-good):
 *  - all_upcoming               → must contain {shifts}
 *  - next_day, same_day, t15min → must contain at least one of
 *                                 {shiftType}, {shiftLabel}, {time}, {date}
 *
 * Non-blocking: this does NOT prevent save. A power user may want a
 * deliberately terse message. The warning is purely advisory.
 *
 * @param {string} category  Current saFormCategory value
 * @param {string} override  Trimmed saFormOverride value (empty allowed)
 * @returns {void}
 */
function validateTemplate(category, override) {
  const warn = document.getElementById("saTemplateWarning");
  if (!warn) return;

  if (!override) {
    warn.classList.add("d-none");
    warn.textContent = "";
    return;
  }

  let msg = "";
  if (category === "all_upcoming") {
    if (!/\{shifts\}/.test(override)) {
      msg =
        "Without {shifts}, this message won\u2019t list any shift details.";
    }
  } else {
    const hasShiftInfo = /\{(shiftType|shiftLabel|time|date)\}/.test(override);
    if (!hasShiftInfo) {
      msg =
        "Without {shiftType}, {time}, or {date}, recipients won\u2019t know which shift this is about.";
    }
  }

  if (msg) {
    warn.textContent = msg;
    warn.classList.remove("d-none");
  } else {
    warn.classList.add("d-none");
    warn.textContent = "";
  }
}

// ─── API calls ────────────────────────────────────────────────────────────────

/**
 * Collect form state and POST (create) or PUT (update) a schedule.
 * On success: closes the offcanvas, shows a toast, and reloads the list.
 */
async function saveSchedule() {
  const id = document.getElementById("saFormId").value;
  const name = document.getElementById("saFormName").value.trim();
  const category = document.getElementById("saFormCategory").value;
  const fireDate = document.getElementById("saFormFireDate").value;
  const fireTime = document.getElementById("saFormFireTime").value;
  const override = document.getElementById("saFormOverride").value.trim();
  const inclNull = document.getElementById("saFormIncludeNull").checked;
  const active = document.getElementById("saFormActive").checked;

  const checkedDepts = [
    ...document.querySelectorAll(".sa-dept-check:checked"),
  ].map((cb) => cb.value);

  if (!name) {
    showToast("Name is required.", "warning");
    return;
  }

  // Fire time is entered in convention time (like shifts), stored as is.
  const parsedTime = category !== "t15min" ? validateTimeInput("saFormFireTime") : null;

  if (category !== "t15min" && !fireDate) {
    showToast("Fire date is required for this category.", "warning");
    return;
  }
  if (category !== "t15min" && !parsedTime) {
    showToast("Please correct the highlighted time field.", "warning");
    return;
  }

  const payload = {
    name,
    alert_category: category,
    fire_date: category !== "t15min" ? fireDate : null,
    fire_time_local: parsedTime || null,
    departments: checkedDepts.length ? JSON.stringify(checkedDepts) : null,
    include_null_dept: inclNull,
    message_override: override || null,
    active,
    year: saYear,
  };

  const btn = document.getElementById("saFormSaveBtn");
  btn.disabled = true;

  try {
    const isNew = !id;
    const url = isNew
      ? "/oversight/tools/shift-alerts/schedules"
      : `/oversight/tools/shift-alerts/schedules/${id}`;
    const method = isNew ? "POST" : "PUT";

    const res = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "CSRF-Token": getCsrf(),
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();

    if (!data.success) {
      showToast(data.error ?? "Save failed.", "danger");
      return;
    }

    offcanvas.hide();
    showToast(isNew ? "Schedule created." : "Schedule updated.");
    await reloadSchedules();
  } catch (err) {
    showToast("Network error \u2014 please try again.", "danger");
    console.error("saveSchedule error:", err);
  } finally {
    btn.disabled = false;
  }
}

/**
 * Toggle a schedule between active and inactive.
 * Deactivating calls DELETE (soft delete); reactivating calls PUT with active: true.
 *
 * @param {number}  id              Schedule primary key.
 * @param {boolean} currentlyActive Whether the schedule is currently active.
 */
async function toggleSchedule(id, currentlyActive) {
  const verb = currentlyActive ? "Deactivate" : "Reactivate";
  if (!confirm(`${verb} this alert schedule?`)) return;

  try {
    if (currentlyActive) {
      const res = await fetch(`/oversight/tools/shift-alerts/schedules/${id}`, {
        method: "DELETE",
        headers: { "CSRF-Token": getCsrf() },
      });
      const data = await res.json();
      if (!data.success) {
        showToast(data.error ?? "Failed.", "danger");
        return;
      }
      showToast("Schedule deactivated.");
    } else {
      const schedule = schedules.find((s) => s.id === id);
      if (!schedule) {
        showToast("Schedule not found.", "danger");
        return;
      }

      // Normalize fire_time_local back to "HH:MM" before sending. The
      // schedule in memory has whatever shape the GET returned (typically an
      // ISO datetime string from the mssql TIME column, e.g.
      // "1970-01-01T19:30:00.000Z"), which the server's parseTimeString
      // validator rejects. fmtTimeInput gives the clean "HH:MM" form that the
      // form-save path sends.
      const normalizedFireTime = fmtTimeInput(schedule.fire_time_local) || null;

      const res = await fetch(`/oversight/tools/shift-alerts/schedules/${id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "CSRF-Token": getCsrf(),
        },
        body: JSON.stringify({
          ...schedule,
          fire_time_local: normalizedFireTime,
          active: true,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast(data.error ?? "Failed.", "danger");
        return;
      }
      showToast("Schedule reactivated.");
    }

    await reloadSchedules();
  } catch (err) {
    showToast("Network error \u2014 please try again.", "danger");
    console.error("toggleSchedule error:", err);
  }
}

/**
 * Permanently delete a deactivated schedule and all its log rows.
 *
 * @param {number} id  Schedule primary key.
 */
async function deleteSchedule(id) {
  const schedule = schedules.find((s) => s.id === id);
  if (!schedule) return;

  if (!confirm(`Permanently delete "${schedule.name}"?\n\nThis will also delete all send log entries for this schedule and cannot be undone.`)) return;

  try {
    const res = await fetch(`/oversight/tools/shift-alerts/schedules/${id}/permanent`, {
      method: "DELETE",
      headers: { "CSRF-Token": getCsrf() },
    });
    const data = await res.json();
    if (!data.success) {
      showToast(data.error ?? "Delete failed.", "danger");
      return;
    }
    showToast("Schedule permanently deleted.");
    await reloadSchedules();
  } catch (err) {
    showToast("Network error \u2014 please try again.", "danger");
    console.error("deleteSchedule error:", err);
  }
}

/**
 * Fetch and render the "next alert" preview for a schedule card.
 * Called lazily on first expand of the preview panel.
 *
 * @param {number} id          Schedule primary key.
 * @param {HTMLElement} panel  The collapse element containing `.sa-preview-body`.
 * @returns {Promise<void>}
 */
async function loadPreview(id, panel) {
  const body = panel.querySelector(".sa-preview-body");
  if (!body) return;

  try {
    const res = await fetch(
      `/oversight/tools/shift-alerts/schedules/${id}/preview`,
    );
    const data = await res.json();

    if (!data.success || !data.shifts?.length) {
      body.innerHTML = `<p class="text-muted mb-0 sa-text-sm">
          <i class="fa-solid fa-circle-info me-1"></i>
          No eligible recipients found — either no shifts match the criteria or all have already been alerted.
      </p>`;
      return;
    }

    const schedule = schedules.find((s) => s.id === id);
    const isT15 = schedule?.alert_category === "t15min";

    let fireHtml = "";
    if (!isT15 && data.fireAt) {
      const fireDate = new Date(data.fireAt);
      const opts = {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        // Fire times are convention times, labelled (EST/EDT, CST…).
        timeZone: window.ConventionTime?.timeZone || "America/New_York",
        timeZoneName: "short",
      };
      fireHtml = `<div class="sa-preview-fire mb-2">
          <i class="fa-solid fa-clock me-1"></i>
          <strong>Fires:</strong> ${fireDate.toLocaleString("en-US", opts)}
      </div>`;
    } else if (isT15) {
      fireHtml = `<div class="sa-preview-fire mb-2">
          <i class="fa-solid fa-clock me-1"></i>
          <strong>Fires:</strong> Automatically 15 min before each shift
      </div>`;
    }

    // Group by convention day
    /** @type {Record<string, {dayLabel:string, shifts:Array}>} */
    const byDay = {};
    for (const sh of data.shifts) {
      const key = sh.convention_date;
      if (!byDay[key]) byDay[key] = { dayLabel: sh.day_label, shifts: [] };
      byDay[key].shifts.push(sh);
    }

    const deptLabel = (key) => DEPT_LABELS[key] ?? key ?? "No dept";

    /**
     * Format a shift start_time for display as "h:mm AM/PM".
     *
     * Handles both formats returned by the preview API:
     *  - ISO epoch-anchored string from a mssql TIME column
     *    e.g. "1970-01-01T12:43:00.000Z" — parse via UTC methods.
     *  - Plain "HH:MM" or "HH:MM:SS" NVarChar string — split directly.
     *
     * @param {string|null} raw
     * @returns {string}
     */
    const fmtShiftTime = (raw) => {
      if (!raw) return "";
      let h, m;
      const str = String(raw);
      if (str.includes("T")) {
        // Epoch-anchored ISO string from mssql TIME column — use UTC accessors
        const d = new Date(str);
        h = d.getUTCHours();
        m = d.getUTCMinutes();
      } else {
        // Plain "HH:MM" or "HH:MM:SS" string
        const parts = str.split(":");
        h = Number(parts[0]);
        m = Number(parts[1] ?? 0);
      }
      const ap = h >= 12 ? "PM" : "AM";
      return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`;
    };

    const dayRows = Object.entries(byDay).map(([date, { dayLabel, shifts }]) => {
      const shiftRows = shifts.map((sh) => `
          <tr>
            <td class="ps-3">${escHtml(sh.shift_label)}</td>
            <td>${escHtml(sh.event_type_name)}</td>
            <td>${escHtml(deptLabel(sh.department))}</td>
            <td>${fmtShiftTime(sh.start_time)}</td>
            <td class="text-end pe-2">
              <span class="badge text-bg-secondary">${sh.recipient_count}</span>
            </td>
          </tr>`).join("");

      const totalRecipients = shifts.reduce((s, sh) => s + sh.recipient_count, 0);

      return `
          <div class="sa-preview-day mb-2">
            <div class="sa-preview-day-label">${escHtml(dayLabel)}
              <span class="ms-2 text-muted fw-normal sa-text-xs">${escHtml(date)}</span>
            </div>
            <table class="sa-preview-table w-100">
              <thead>
                <tr>
                  <th class="ps-3">Shift</th><th>Type</th><th>Dept</th>
                  <th>Time</th><th class="text-end pe-2">Recipients</th>
                </tr>
              </thead>
              <tbody>${shiftRows}</tbody>
              <tfoot>
                <tr>
                  <td colspan="4" class="ps-3 pt-1 text-muted sa-text-xs">Total</td>
                  <td class="text-end pe-2 pt-1">
                    <span class="badge text-bg-primary">${totalRecipients}</span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>`;
    }).join("");

    body.innerHTML = fireHtml + dayRows;
  } catch (err) {
    body.innerHTML = `<p class="text-muted mb-0 sa-text-sm">
        <i class="fa-solid fa-triangle-exclamation me-1"></i>Failed to load preview.
    </p>`;
    console.error("loadPreview error:", err);
  }
}

/**
 * Manually trigger an immediate burst send for a schedule.
 * Skips the dupe guard (force: false) so already-sent pairs are still excluded.
 *
 * @param {number} id  Schedule primary key.
 */
async function sendNow(id) {
  const schedule = schedules.find((s) => s.id === id);
  if (!schedule) return;

  if (
    !confirm(
      `Send "${schedule.name}" now?\n\n` +
        `This will dispatch SMS immediately to all eligible volunteers ` +
        `who haven't already received this alert.`,
    )
  )
    return;

  const btn = document.querySelector(`[data-action="send"][data-id="${id}"]`);
  if (btn) {
    btn.disabled = true;
    btn.innerHTML =
      '<span class="spinner-border spinner-border-sm me-1"></span>Sending\u2026';
  }

  try {
    const res = await fetch(
      `/oversight/tools/shift-alerts/schedules/${id}/send`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CSRF-Token": getCsrf(),
        },
        body: JSON.stringify({ force: false }),
      },
    );
    const data = await res.json();

    if (!data.success) {
      showToast(data.error ?? "Send failed.", "danger");
      return;
    }

    const sentText =
      data.messagesSent != null && data.messagesSent !== data.sent
        ? `${data.messagesSent} messages (${data.sent} shifts)`
        : `${data.sent}`;
    const failedText =
      data.messagesFailed != null && data.messagesFailed !== data.failed
        ? `${data.messagesFailed} messages (${data.failed} shifts)`
        : `${data.failed}`;
    showToast(
      `Sent: <strong>${sentText}</strong> &nbsp;|&nbsp; Failed: <strong>${failedText}</strong>`,
      data.failed > 0 ? "warning" : "success",
    );
  } catch (err) {
    showToast("Network error \u2014 please try again.", "danger");
    console.error("sendNow error:", err);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-paper-plane me-1"></i>Send Now';
    }
  }
}

/**
 * Fetch the schedule list from the server and refresh both the card list
 * and the log filter dropdown.
 */
async function reloadSchedules() {
  try {
    const res = await fetch(
      `/oversight/tools/shift-alerts/schedules?year=${saYear}`,
    );
    const data = await res.json();
    if (data.success) {
      schedules = data.schedules;
      renderSchedules();
      populateLogScheduleFilter();
    }
  } catch (err) {
    console.error("reloadSchedules error:", err);
  }
}

// ─── Log tab ──────────────────────────────────────────────────────────────────

/**
 * Rebuild the schedule options in the log tab's schedule filter dropdown.
 * Preserves the currently selected value if it still exists.
 */
function populateLogScheduleFilter() {
  const sel = document.getElementById("saLogScheduleFilter");
  if (!sel) return;

  const current = sel.value;
  while (sel.options.length > 1) sel.remove(1);

  schedules.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = String(s.id);
    opt.textContent = s.name;
    sel.appendChild(opt);
  });

  sel.value = current;
}

/**
 * Fetch the send log from the server using the current filter values
 * and render the results table.
 */
async function loadLog() {
  const wrap = document.getElementById("saLogTableWrap");
  const statusVal = document.getElementById("saLogStatusFilter")?.value ?? "";
  const scheduleVal =
    document.getElementById("saLogScheduleFilter")?.value ?? "";

  if (!wrap) return;

  wrap.innerHTML = `
        <div class="text-center py-4 text-secondary">
            <span class="spinner-border spinner-border-sm me-2"></span>Loading\u2026
        </div>`;

  const params = new URLSearchParams({ year: saYear });
  if (statusVal) params.set("status", statusVal);
  if (scheduleVal) params.set("scheduleId", scheduleVal);

  try {
    const res = await fetch(`/oversight/tools/shift-alerts/log?${params}`);
    const data = await res.json();

    if (!data.success) {
      wrap.innerHTML = `<div class="alert alert-danger">Failed to load log.</div>`;
      return;
    }

    renderLogTable(data.log, wrap);
    logLoaded = true;
  } catch (err) {
    wrap.innerHTML = `<div class="alert alert-danger">Network error loading log.</div>`;
    console.error("loadLog error:", err);
  }
}

/**
 * Badge for a text's delivery state, from the log row's delivery_status
 * (Twilio's status callbacks, via message_deliveries):
 *   - not sent at all (status 'failed')  → a dash; the Status column says why
 *   - no delivery row (sent before tracking) or 'not_tracked' → "Not tracked"
 *   - 'delivered'                        → "Delivered"
 *   - 'failed' / 'undelivered'           → "Not delivered" with the reason
 *   - anything else (queued … sent)      → "Pending"
 *
 * @param {object} r  Log row from GET /oversight/tools/shift-alerts/log
 * @returns {string}  HTML
 */
function deliveryBadge(r) {
  if (r.status !== "sent") return '<span class="text-muted">\u2014</span>';
  const d = r.delivery_status;
  if (!d || d === "not_tracked") {
    return '<span class="sa-badge-untracked" title="Sent before delivery tracking, or without a public callback address">Not tracked</span>';
  }
  if (d === "delivered") {
    return '<span class="sa-badge-sent"><i class="fa-solid fa-check-double me-1" aria-hidden="true"></i>Delivered</span>';
  }
  if (d === "failed" || d === "undelivered") {
    const reason = r.delivery_reason || "not delivered";
    return `<span class="sa-badge-failed"><i class="fa-solid fa-triangle-exclamation me-1" aria-hidden="true"></i>Not delivered</span>
            <span class="sa-delivery-reason">${escHtml(reason)}</span>`;
  }
  return '<span class="sa-badge-pending"><i class="fa-regular fa-clock me-1" aria-hidden="true"></i>Pending</span>';
}

/**
 * Build and insert the send log HTML table into the given container.
 *
 * @param {Array<object>} rows       Log rows from the server.
 * @param {HTMLElement}   container  Element to populate.
 */
function renderLogTable(rows, container) {
  if (!rows.length) {
    container.innerHTML = `
            <div class="sa-empty">
                <div class="sa-empty-icon"><i class="fa-solid fa-inbox"></i></div>
                <div>No log entries match the current filters.</div>
            </div>`;
    return;
  }

  const rowsHtml = rows
    .map((r) => {
      const statusBadge =
        r.status === "sent"
          ? '<span class="sa-badge-sent"><i class="fa-solid fa-check me-1"></i>Sent</span>'
          : '<span class="sa-badge-failed"><i class="fa-solid fa-xmark me-1"></i>Failed</span>';

      // In the viewer's own zone, labelled (public/js/conventionTime.js).
      const sentAt = r.sent_at
        ? window.ConventionTime?.formatMoment(r.sent_at, "short") ||
          new Date(r.sent_at).toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" })
        : "\u2014";

      const catLabel = CAT_LABELS[r.alert_category] ?? r.alert_category;

      return `
            <tr>
                <td class="text-nowrap">${escHtml(sentAt)}</td>
                <td>${escHtml(`${r.firstName} ${r.lastName}`)}</td>
                <td>${escHtml(r.shift_label ?? "\u2014")}</td>
                <td>${escHtml(r.day_label ?? "\u2014")}</td>
                <td>${escHtml(catLabel)}</td>
                <td>${statusBadge}</td>
                <td>${deliveryBadge(r)}</td>
                <td class="text-muted sa-log-sid">
                    ${r.twilio_sid ? escHtml(r.twilio_sid) : "\u2014"}
                </td>
            </tr>`;
    })
    .join("");

  container.innerHTML = `
        <div class="table-responsive">
            <table class="table table-sm sa-log-table">
                <thead>
                    <tr>
                        <th>Sent At</th>
                        <th>Volunteer</th>
                        <th>Shift</th>
                        <th>Day</th>
                        <th>Category</th>
                        <th>Status</th>
                        <th>Delivery</th>
                        <th>Twilio SID</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
        </div>
        <p class="text-secondary mt-1 mb-0 sa-log-count">
            ${rows.length} ${rows.length === 1 ? "entry" : "entries"}
        </p>`;
}

// ─── Event listeners ──────────────────────────────────────────────────────────

/**
 * Attach all page-level DOM event listeners.
 * Uses event delegation on the card list and direct listeners elsewhere.
 */
function bindEvents() {
  // New schedule button → open blank form
  document
    .getElementById("saNewScheduleBtn")
    ?.addEventListener("click", () => openForm(null));

  // Save button inside the offcanvas
  document
    .getElementById("saFormSaveBtn")
    ?.addEventListener("click", saveSchedule);

  // Category select → toggle fire-date row visibility + refresh preview
  document.getElementById("saFormCategory")?.addEventListener("change", () => {
    syncFireDateVisibility();
    updatePreview();
  });

  // Override textarea → refresh preview on every keystroke
  document
    .getElementById("saFormOverride")
    ?.addEventListener("input", updatePreview);

  // Delegated clicks on the schedule card list
  document.getElementById("saScheduleList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;

    const id = Number(btn.dataset.id);
    const action = btn.dataset.action;

    if (action === "edit") {
      const s = schedules.find((s) => s.id === id);
      if (s) openForm(s);
    } else if (action === "toggle") {
      const active = btn.dataset.active === "1";
      toggleSchedule(id, active);
    } else if (action === "send") {
      sendNow(id);
    } else if (action === "delete") {
      deleteSchedule(id);
    } else if (action === "preview") {
      const collapseEl = document.getElementById(`saPreview-${id}`);
      if (collapseEl && collapseEl.dataset.previewLoaded === "false") {
        collapseEl.dataset.previewLoaded = "true";
        loadPreview(id, collapseEl);
      }
    }
  });

  // Log tab → lazy-load on first activation
  document
    .getElementById("sa-log-tab")
    ?.addEventListener("shown.bs.tab", () => {
      if (!logLoaded) loadLog();
    });

  // Refresh button in the log tab
  document
    .getElementById("saLogRefreshBtn")
    ?.addEventListener("click", loadLog);

  // Filter dropdowns in the log tab → reload on change
  ["saLogStatusFilter", "saLogScheduleFilter"].forEach((elId) => {
    document.getElementById(elId)?.addEventListener("change", loadLog);
  });
}

// ─── Initialisation ───────────────────────────────────────────────────────────

/**
 * Bootstrap the page: read seed data, initialise Bootstrap components,
 * render the initial schedule list, and attach all event handlers.
 */
function init() {
  // Read server-seeded JSON blobs
  try {
    const schedulesEl = document.getElementById("sa-schedules-data");
    const yearEl = document.getElementById("sa-year-data");
    if (schedulesEl) schedules = JSON.parse(schedulesEl.textContent) ?? [];
    if (yearEl) saYear = JSON.parse(yearEl.textContent) ?? saYear;
  } catch (err) {
    console.error("shiftAlerts: failed to parse seed data:", err);
  }

  // Initialise Bootstrap offcanvas instance
  const ocEl = document.getElementById("saOffcanvas");
  if (ocEl) offcanvas = new bootstrap.Offcanvas(ocEl);

  // Initial render and filter population
  renderSchedules();
  populateLogScheduleFilter();
  updatePreview();

  // Bind all event listeners
  bindEvents();

  // Blur normalisation for the fire time input
  bindTimeInput("saFormFireTime");
}

document.addEventListener("DOMContentLoaded", init);
