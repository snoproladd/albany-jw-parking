/**
 * @file scheduler.js
 * @description Entry point for the volunteer scheduler page.
 * Wires together the event bus, data/DOM actions, drag-and-drop
 * initialisation, and the smart attendance badge poller.
 *
 * Polling strategy:
 *  - Convention day is today  → auto-poll every 30 seconds
 *  - Convention day is future → manual refresh only (Check-ins button)
 *  - No day selected          → no polling
 *
 * The selected day and the pool's search, filters and sort are remembered
 * for the tab (schedulerState.js) and restored on load; a restored day takes
 * the place of auto-selecting today's convention day. Opened from a Schedule
 * Analysis "Go fix it" link (schedulerFix.js), the finding's day is selected
 * instead.
 */

import { initDomEvents } from "./schedulerDomEvents.js";
import { initDomActions, refreshAttendanceBadges } from "./schedulerDomActions.js";
import { preloadRendezvousForDay, clearRendezvousCache } from "./rendezvous.js";
import { initSchedulerState, restoreSchedulerState } from "./schedulerState.js";
import { startFixLanding } from "./schedulerFix.js";
import { initSchedulerNav } from "./schedulerNav.js";
import { initSelection } from "./schedulerSelection.js";
import { initFilterPanel, refreshFilterCount } from "./schedulerFilters.js";

// ─────────────────────────────────────────────
//  Attendance poller
// ─────────────────────────────────────────────

/** @type {ReturnType<typeof setInterval>|null} */
let _pollHandle = null;

/**
 * Cancel any running attendance poll.
 * @returns {void}
 */
function _stopPoller() {
  if (_pollHandle !== null) {
    clearInterval(_pollHandle);
    _pollHandle = null;
  }
}

/**
 * Compare an ISO date string (YYYY-MM-DD) to today's date at the convention
 * (its time zone, window.ConventionTime).
 *
 * @param {string|null} isoDate  e.g. "2026-08-07"
 * @returns {boolean}
 */
function _isToday(isoDate) {
  if (!isoDate) return false;
  return isoDate.slice(0, 10) === _conventionToday();
}

/**
 * Today's date at the convention, "YYYY-MM-DD" (the convention's time zone;
 * the browser's own date if the helper is missing).
 *
 * @returns {string}
 */
function _conventionToday() {
  return window.ConventionTime?.today() ?? new Date().toLocaleDateString("en-CA");
}

// Cancel the poller whenever the user switches days
document.addEventListener("scheduler:dayChange", () => _stopPoller());

// Preload rendezvous data when day changes
document.addEventListener("scheduler:dayChange", (e) => {
  const dayId = (e).detail?.dayId;
  if (dayId) {
    preloadRendezvousForDay(dayId);
  } else {
    clearRendezvousCache();
  }
});

/**
 * After attendance data loads for the first time on a day, decide whether
 * to start auto-polling. If today is the convention day, poll every 30 s;
 * otherwise rely on the manual Check-ins button.
 */
document.addEventListener("scheduler:attendanceReady", (e) => {
  const { conventionDate } = (e).detail || {};
  _stopPoller();
  if (_isToday(conventionDate)) {
    _pollHandle = setInterval(
      () => refreshAttendanceBadges(),
      30_000,
    );
  }
});

// ─────────────────────────────────────────────
//  Auto-select today's convention day
// ─────────────────────────────────────────────

/**
 * If today's date matches a convention day, auto-select it in the day
 * picker and kick off the normal day-change flow, exactly as if the
 * user had picked it manually. Runs once on page load only — a manual
 * change away from today later in the same visit is never overridden.
 *
 * @returns {void}
 */
function _autoSelectTodayIfInConvention() {
    const picker = /** @type {HTMLSelectElement|null} */ (
        document.getElementById("dayPicker")
    );
    const jsonEl = document.getElementById("schedulerConventionDaysJson");
    if (!picker || !jsonEl || picker.value) return;

    let days = [];
    try {
        days = JSON.parse(jsonEl.textContent) || [];
    } catch {
        return;
    }

    const todayIso = _conventionToday();
    const todayDay = days.find(
        (d) =>
            d.convention_date &&
            new Date(d.convention_date).toISOString().slice(0, 10) === todayIso,
    );
    if (!todayDay) return;

    picker.value = String(todayDay.id);
    picker.dispatchEvent(new Event("change", { bubbles: true }));
}

// ─────────────────────────────────────────────
//  Init
// ─────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  initDomEvents();
  initSchedulerState();
  initSchedulerNav();
  initFilterPanel();
  await initDomActions();
  // Multi-select (3.13.0): after the pool exists.
  initSelection();
  // Opened from a Schedule Analysis finding (3.5.0): its day wins over the
  // tab's saved day and today's.
  if (startFixLanding()) return;
  if (!restoreSchedulerState()) _autoSelectTodayIfInConvention();
  refreshFilterCount();
});
