/**
 * @file schedulerFix.js
 * @description Scheduler side of the Schedule Analysis "Go fix it" links
 * (3.5.0, see fixHandoff.js). When the Scheduler is opened from a finding it
 * selects the finding's day, waits for the grid ('scheduler:dayReady' from
 * schedulerDomActions.js), then (a shift block too short to show all its
 * seats is outlined as well — hovering it opens it):
 *   - seat findings (Missing Lead, Understaffed): highlights the location's
 *     seats of that role — the empty ones when there are any — or the whole
 *     location, or the shift when the finding predates 3.5.0;
 *   - person findings (overlaps, blackout, overloads, Role Requirement):
 *     highlights the person's name on the finding's shift(s), or everywhere
 *     they are that day;
 * and shows the banner with the finding's text and what to do above the grid
 * (#schedulerFixSlot).
 */

/** How long to wait for the day to load before giving up, in ms. */
const READY_TIMEOUT_MS = 20000;

/**
 * The Scheduler grid, or null.
 *
 * @returns {HTMLElement|null}
 */
function _grid() {
  return document.querySelector("#schedulerMain .scheduler-calendar");
}

/**
 * Whether an element is actually shown (not inside a hidden crew column).
 *
 * @param {Element} el
 * @returns {boolean}
 */
function _isShown(el) {
  return el.getClientRects().length > 0;
}

/**
 * A shift block whose seats don't all fit (hover opens it), or null. Its
 * hidden seats can't be seen, so the block itself is highlighted too.
 *
 * @param {Element|null|undefined} block
 * @returns {Element|null}
 */
function _truncated(block) {
  return block && block.classList.contains("sched-shift-truncated") ? block : null;
}

/**
 * Elements to highlight for a seat finding.
 *
 * @param {HTMLElement} grid
 * @param {import('./fixHandoff.js').FixLanding} landing
 * @returns {Element[]}
 */
function _seatTargets(grid, landing) {
  if (landing.assignmentId) {
    const block = grid.querySelector(
      `.sched-shift-block[data-assignment-id="${landing.assignmentId}"]`,
    );
    let seats = [];
    if (landing.roleId) {
      seats = [...grid.querySelectorAll(
        `.scheduler-dropzone[data-assignment-id="${landing.assignmentId}"][data-role-id="${landing.roleId}"]`,
      )];
    } else if (landing.type === "missing_lead") {
      seats = [...grid.querySelectorAll(
        `.scheduler-dropzone[data-assignment-id="${landing.assignmentId}"][data-role-tier="lead"]`,
      )];
    }
    const empty = seats.filter((dz) => !dz.querySelector(".name-pill"));
    const chosen = empty.length ? empty : seats;
    if (chosen.length) return [...chosen, _truncated(block)].filter(Boolean);
    if (block) return [block];
  }
  if (landing.shiftId) {
    return [...grid.querySelectorAll(`.sched-shift-block[data-shift-id="${landing.shiftId}"]`)];
  }
  return [];
}

/**
 * Elements to highlight for a person finding.
 *
 * @param {HTMLElement} grid
 * @param {import('./fixHandoff.js').FixLanding} landing
 * @returns {Element[]}
 */
function _personTargets(grid, landing) {
  if (!landing.volunteerId) return [];
  const pills = [...grid.querySelectorAll(`.name-pill[data-id="${landing.volunteerId}"]`)];
  const shiftIds = [landing.shiftId, landing.shiftId2].filter(Boolean).map(String);
  const onShifts = pills.filter((p) =>
    shiftIds.includes(p.closest(".sched-shift-block")?.dataset.shiftId || ""),
  );
  const chosen = onShifts.length ? onShifts : pills;
  if (chosen.length) {
    const blocks = new Set(chosen.map((p) => _truncated(p.closest(".sched-shift-block"))).filter(Boolean));
    return [...chosen, ...blocks];
  }
  // Nobody to point at (already moved?) — fall back to the shift itself.
  return shiftIds.flatMap((id) => [...grid.querySelectorAll(`.sched-shift-block[data-shift-id="${id}"]`)]);
}

/**
 * Show the banner for a landing in #schedulerFixSlot.
 *
 * @param {import('./fixHandoff.js').FixLanding} landing
 * @param {string} [note]
 * @returns {void}
 */
function _showBanner(landing, note) {
  const slot = document.getElementById("schedulerFixSlot");
  if (!slot) return;
  const actions = [];
  if (landing.type === "missing_lead" || landing.type === "understaffed") {
    actions.push({
      label: "Change numbers in Timelines",
      icon: "fa-timeline",
      onClick: () => window.FixHandoff.reopen(landing, "timelines"),
    });
  }
  slot.replaceChildren(window.FixHandoff.buildBanner(landing, "scheduler", { note, actions }));
}

/**
 * Highlight the finding once its day is on the grid.
 *
 * @param {import('./fixHandoff.js').FixLanding} landing
 * @param {boolean} hasGrid
 * @returns {void}
 */
function _land(landing, hasGrid) {
  const grid = _grid();
  if (!hasGrid || !grid) {
    _showBanner(landing, "This day has no shifts on the grid any more.");
    return;
  }
  const targets = landing.aboutPerson ? _personTargets(grid, landing) : _seatTargets(grid, landing);
  let note;
  if (!targets.length) {
    note = landing.aboutPerson
      ? "They aren't on this day's grid any more — it may already be fixed. Re-run the analysis to check."
      : "That location isn't on this day's grid any more — it may already be fixed. Re-run the analysis to check.";
  } else if (!targets.some(_isShown)) {
    note = "It's in a crew column that is hidden right now — show that crew to see it.";
  }
  _showBanner(landing, note);
  // Scroll only the grid area: the Scheduler page itself never scrolls, and
  // scrolling it put drops out of line with the pointer.
  window.FixHandoff.highlight(targets.filter(_isShown), document.getElementById("schedulerMain"));
}

/**
 * If the Scheduler was opened from a Schedule Analysis finding, select its
 * day and highlight it when the day has loaded.
 *
 * @returns {boolean} True when a finding's day was selected (the caller then
 *   skips restoring the tab's saved day).
 */
export function startFixLanding() {
  if (!window.FixHandoff) return false;
  const landing = window.FixHandoff.readLanding();
  if (!landing) return false;

  const picker = /** @type {HTMLSelectElement|null} */ (document.getElementById("dayPicker"));
  const hasDay =
    picker && landing.dayId && [...picker.options].some((o) => o.value === String(landing.dayId));
  if (!hasDay) {
    _showBanner(landing, "That day isn't in this year's Scheduler.");
    return false;
  }

  let done = false;
  const onReady = (e) => {
    const detail = /** @type {CustomEvent} */ (e).detail || {};
    if (done || detail.dayId !== landing.dayId) return;
    done = true;
    document.removeEventListener("scheduler:dayReady", onReady);
    _land(landing, !!detail.hasGrid);
  };
  document.addEventListener("scheduler:dayReady", onReady);
  setTimeout(() => {
    if (done) return;
    done = true;
    document.removeEventListener("scheduler:dayReady", onReady);
    _showBanner(landing, "The day took too long to load — reload the page to try again.");
  }, READY_TIMEOUT_MS);

  picker.value = String(landing.dayId);
  picker.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}
