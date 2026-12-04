/**
 * @file schedulerDomActions.js
 * @description Volunteer pool rendering, schedule grid building, and
 * filter logic for the drag-and-drop scheduler page.
 *
 * Listens for:
 *  - 'scheduler:dayChange' (from schedulerDomEvents) → loads and renders grid
 *  - 'filter:select'       (from schedulerDomEvents) → filters pool pills
 *
 * Depends on:
 *  - schedulerDraggable.js  (makeDroppable, onDrop, onReturnToPool,
 *                            initPoolPills, setVolunteers)
 *  - schedulerTimeUtils.js  (parseTimeToMinutes, formatMinutesToTime,
 *                            getDayBounds, timeToRow, shiftCrewSize)
 */

import {
  makeDroppable,
  unbindDraggable,
  onDrop,
  onReturnToPool,
  initPoolPills,
  setVolunteers,
  sortDzAreaByName,
} from "./schedulerDraggable.js";

import {
  recordAssign,
  recordUnassign,
  setCurrentDay,
  clearHistory,
  initHistoryButtons,
  silentlyPlacePill,
} from "./schedulerHistory.js";

import {
  trackAssign,
  trackUnassign,
  clearAll as clearConflicts,
  assignmentCount,
  getConflicts,
  overlapAllowed,
  isSameLocation,
} from "./schedulerConflicts.js";

import { initContextMenu } from "./schedulerContextMenu.js";

// Back-to-back shifts and long stretches (3.12.0, TODO #1).
import { applyChainBadges, noteDrop, refreshChainSummary } from "./schedulerChains.js";

import {
  roleOfDz,
  meetsRequirement,
  findLowerSeat,
  canAssignPositions,
  fitsRoleStandards,
  findFitSeats,
  canEditStandards,
  pillFirstLast,
  lastFirst,
  setPillDuty,
} from "./schedulerRoles.js";
import { createPublishButton, setPublishCurrentDayId } from "./schedulerPublish.js";

import {
  getCrews,
  crewById,
  crewByKey,
  isOnCrew,
  canAssignCrews,
} from "./schedulerCrews.js";

import {
  parseTimeToMinutes,
  formatMinutesToTime,
  getDayBounds,
  timeToRow,
  shiftCrewSize,
} from "./schedulerTimeUtils.js";

// ─────────────────────────────────────────────
//  Module state
// ─────────────────────────────────────────────

/**
 * A group placement in progress (3.13.0, schedulerSelection.js): how many
 * people come after the current one, and the answers given with "Do the
 * same for the next N" (keys "crew:<id>", "role:<id>", "conflict").
 *
 * @typedef {{ remaining: number, decisions: Map<string, any> }} PlacementBatch
 */

/** @type {{ required: boolean, message: string }|null|undefined} Read once by _accountGate(). */
let _accountGateCache;

/**
 * The department's "Scheduling needs a full account" switch and the
 * wording shown when someone without one is dropped (3.14.0), from
 * #schedulerAccountJson. Off when the block is missing or unreadable.
 *
 * @returns {{ required: boolean, message: string }}
 */
function _accountGate() {
  if (_accountGateCache === undefined) {
    try {
      const raw = document.getElementById("schedulerAccountJson")?.textContent;
      const data = raw ? JSON.parse(raw) : null;
      _accountGateCache = data && typeof data === "object"
        ? { required: data.required === true, message: String(data.message || "") }
        : null;
    } catch {
      _accountGateCache = null;
    }
  }
  return _accountGateCache || { required: false, message: "" };
}

/**
 * Whether this pill's person can't be placed for want of a full account
 * (3.14.0): the department needs one and they have no password.
 *
 * @param {HTMLElement} pill
 * @returns {boolean}
 */
export function needsAccount(pill) {
  return _accountGate().required && pill?.dataset.hasAccount === "0";
}

/** The drop pipeline, set by initDomActions(). @type {((detail: object) => Promise<{placed: boolean, dz: HTMLElement|null}>)|null} */
let _placeImpl = null;

/** Return-to-pool for one seated pill, set by initDomActions(). @type {((pill: HTMLElement) => Promise<boolean>)|null} */
let _unplaceImpl = null;

/** Crew bookkeeping after a bulk add, set by initDomActions(). @type {((volIds: number[], crewId: number) => void)|null} */
let _crewAddedImpl = null;

/**
 * Tell the page some people were added to a crew (3.13.0, the selection's
 * Add to crew): their crew badges change and later drops on that crew's
 * shifts no longer ask.
 *
 * @param {number[]} volIds
 * @param {number} crewId
 * @returns {void}
 */
export function noteCrewAdded(volIds, crewId) {
  _crewAddedImpl?.(volIds, crewId);
}

/**
 * Run the drop pipeline for a pill already put in a seat and wait for the
 * outcome (3.13.0, group placement).
 *
 * @param {{ pill: HTMLElement, dz: HTMLElement, record: boolean,
 *           fromDz?: HTMLElement|null, batch?: PlacementBatch|null }} detail
 * @returns {Promise<{ placed: boolean, dz: HTMLElement|null }>}
 */
export function placeOnSeat(detail) {
  return _placeImpl ? _placeImpl(detail) : Promise.resolve({ placed: false, dz: null });
}

/**
 * Take a seated pill off the grid and delete its seat, waiting for the
 * delete (3.13.0, Return all to pool).
 *
 * @param {HTMLElement} pill
 * @returns {Promise<boolean>}
 */
export function unplacePill(pill) {
  return _unplaceImpl ? _unplaceImpl(pill) : Promise.resolve(false);
}

/**
 * The "Do the same for the next N" option for a box in a group placement,
 * or null for a single drop or the last person.
 *
 * @param {PlacementBatch|null} batch
 * @param {string} key  Decision key
 * @returns {{ count: number, apply: (value: any) => void }|null}
 */
function _restOption(batch, key) {
  if (!batch || batch.remaining <= 0) return null;
  return { count: batch.remaining, apply: (value) => batch.decisions.set(key, value) };
}

/**
 * Add "Do the same for the next N" to a box's footer (3.13.0).
 *
 * @param {HTMLElement} footer
 * @param {{ count: number }|null} rest
 * @returns {HTMLInputElement|null} The checkbox, or null when not offered.
 */
function _addRestCheckbox(footer, rest) {
  if (!rest) return null;
  const wrap = document.createElement("div");
  wrap.className = "form-check me-auto sched-rest-check";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "form-check-input";
  box.id = `schedRest${Date.now()}`;
  const label = document.createElement("label");
  label.className = "form-check-label small";
  label.htmlFor = box.id;
  label.textContent = `Do the same for the next ${rest.count}`;
  wrap.append(box, label);
  footer.prepend(wrap);
  return box;
}

/**
 * Volunteer roster cached after the initial API fetch.
 * Used by filter logic and passed to the drag guard via setVolunteers().
 * @type {Array<object>}
 */
let _volunteers = [];

/**
 * Crew (department column) display names by key, filled when the grid is
 * drawn; used in the conflict box (3.1.0).
 * @type {Map<string, string>}
 */
const _deptNames = new Map();

/**
 * Give an element a crew's colour (--crew-color / --crew-text, read by
 * .crew-badge, .crew-dot and the column toggles; 3.3.0). Colours come from
 * crew setup through schedulerCrews.js; crewColors.js does the painting.
 *
 * @param {HTMLElement} el
 * @param {{ color: string|null }|null} crew
 * @returns {void}
 */
function _paintCrew(el, crew) {
  if (!crew?.color) return;
  el.dataset.crewColor = crew.color;
  window.CrewColors?.paint(el, crew.color);
}

/**
 * Put a crew's icon (3.7.0, TODO #24) before an element's text. Nothing
 * happens when the crew has no icon.
 *
 * @param {HTMLElement} el
 * @param {{ icon?: string|null }|null} crew
 */
function _prependCrewIcon(el, crew) {
  if (!crew?.icon) return;
  const icon = document.createElement("i");
  icon.className = `fa-solid ${crew.icon} crew-icon me-1`;
  icon.setAttribute("aria-hidden", "true");
  el.prepend(icon);
}

/**
 * Department column metadata — set each time a day grid is built.
 * Mutated in-place when columns are reordered or visibility changes.
 * @type {Array<{deptKey:string, deptData:object, subCols:(string|null)[], startCol:number, endCol:number}>}
 */
let _deptMeta = [];

/** Dept keys currently hidden from the grid. @type {Set<string>} */
let _hiddenDepts = new Set();

/** The live calendar grid element. @type {HTMLElement|null} */
let _gridEl = null;

/** Whether the current day has any meeting shifts. @type {boolean} */
let _hasMeetings = false;

/** Whether the meeting column is currently hidden by the user. @type {boolean} */
let _meetingHidden = false;

/** Convention day currently shown — kept in sync for loadDayAssignments. @type {number|null} */
let _currentDayId = null;

/**
 * The volunteer's saved scheduler column preferences (department order,
 * hidden departments, meeting-column hidden state), fetched once on init
 * and applied every time a day's grid is (re)built.
 * @type {{order:string[], hidden:string[], meetingHidden:boolean}|null}
 */
let _savedColumnPrefs = null;


// ─────────────────────────────────────────────
//  Attendance state + badge helpers (module-level)
// ─────────────────────────────────────────────

/**
 * Attended volunteer+shift pairs for the currently loaded day.
 * Keys are "volunteerId:shiftId" strings.
 * @type {Set<string>}
 */
let _attendanceSet = new Set();

/**
 * Find or create the `.pill-badge-row` container inside a pill.
 * Module-level so both conflict and check-in badge helpers can use it.
 *
 * @param {HTMLElement} pill
 * @returns {HTMLElement}
 */
function _getBadgeRow(pill) {
  let row = pill.querySelector(".pill-badge-row");
  if (!row) {
    row = document.createElement("div");
    row.classList.add("pill-badge-row");
    pill.appendChild(row);
  }
  return row;
}

/**
 * Apply a green check-in badge to a DZ pill.
 * No-op if the badge is already present.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _applyCheckinBadge(pill) {
  const row = _getBadgeRow(pill);
  if (row.querySelector(".pill-checkin-badge")) return;
  const badge = document.createElement("span");
  badge.classList.add("pill-checkin-badge");
  badge.innerHTML = '<i class="fa-solid fa-check"></i>';
  badge.title = "Checked in";
  row.appendChild(badge);
}

/**
 * Remove a check-in badge from a pill if present.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _removeCheckinBadge(pill) {
  pill.querySelector(".pill-checkin-badge")?.remove();
}

/**
 * Fetch current attendance for the loaded day and update check-in badges
 * on all DZ pills. Returns the full API response so the caller can read
 * `conventionDate` for smart polling decisions.
 *
 * @returns {Promise<{success:boolean, attendance:Array, conventionDate:string|null}|null>}
 */
export async function refreshAttendanceBadges() {
  if (!_currentDayId) return null;
  try {
    const res = await fetch(`/api/scheduler/attendance/${_currentDayId}`);
    const data = await res.json();
    if (!data.success) return data;

    _attendanceSet = new Set(
      (data.attendance || []).map((a) => `${a.volunteer_id}:${a.shift_id}`),
    );

    const pills = document.querySelectorAll(
      ".scheduler-calendar .scheduler-dropzone .name-pill",
    );
    for (const pill of pills) {
      const volId = pill.dataset.id;
      const shiftId = pill.closest(".sched-shift-block")?.dataset.shiftId;
      if (!volId || !shiftId) continue;
      if (_attendanceSet.has(`${volId}:${shiftId}`)) {
        _applyCheckinBadge(pill);
      } else {
        _removeCheckinBadge(pill);
      }
    }

    return data;
  } catch (err) {
    console.error("[scheduler] refreshAttendanceBadges error:", err);
    return null;
  }
}

// ─────────────────────────────────────────────
//  Public entry point
// ─────────────────────────────────────────────

/**
 * Initialise the scheduler's data layer and DOM event listeners.
 * Call once after DOMContentLoaded.
 *
 * Kicks off the volunteer pool fetch immediately so pills are ready
 * before the user selects a day.
 *
 * @returns {Promise<void>}
 */
export async function initDomActions() {
  document.addEventListener("scheduler:dayChange", (e) =>
    _onDayChange(e.detail),
  );
  document.addEventListener("filter:select", (e) => _onFilterSelect(e.detail));

  try {
      const res = await fetch("/api/scheduler/column-prefs");
      const data = await res.json();
      _savedColumnPrefs = data.success ? data.prefs : null;
  } catch (err) {
      console.error("[scheduler] column-prefs fetch error:", err);
      _savedColumnPrefs = null;
  }

  // Horizontal-scroll listener — toggle right time mirror column.
  // rAF-throttled so layout reads and writes are batched once per frame,
  // preventing the forced-reflow thrashing that caused jank on every tick.
  const _mainEl = document.querySelector(".scheduler-main");
  const _outerEl = _mainEl?.querySelector(".scheduler-calendar-outer");
  if (_mainEl && _outerEl) {
    let _scrollRafPending = false;
    _mainEl.addEventListener("scroll", () => {
      if (_scrollRafPending) return;
      _scrollRafPending = true;
      requestAnimationFrame(() => {
        _scrollRafPending = false;

        // ── Reads first (before any writes) ─────────────────────────
        const scrollLeft   = _mainEl.scrollLeft;
        const wasScrolled  = _outerEl.classList.contains("is-scrolled");
        const isScrolled   = scrollLeft > 0;

        // ── getBoundingClientRect pass (reads) ───────────────────────
        _updateScrollPeeks();

        // ── Writes last ──────────────────────────────────────────────
        if (_gridEl && isScrolled !== wasScrolled) {
          _outerEl.classList.toggle("is-scrolled", isScrolled);
          const cols = _gridEl.style.gridTemplateColumns.split(" ");
          cols[cols.length - 1] = isScrolled ? "60px" : "0px";
          _gridEl.style.gridTemplateColumns = cols.join(" ");
        }
      });
    });
  }

  // Persist + track assignment on drop.
  // Conflict logic (3.1.0 — double booking by crew):
  //   - Overlapping shift where either shift allows the other's crew
  //     (Timelines → Allow double booking): modal with Place Anyway
  //   - Any other overlapping shift, or the same location twice: modal
  //     with Return to Pool only, saying why
  //   - Blackout conflicts: modal with Place Anyway
  //   - Place Anyway: auto-note saved to DB, badge applied to pill
  //   - Silent load (record=false): apply saved note badge if present
  // Role requirement (3.4.0): after the crew box, a seat whose role needs a
  // permission or position the person lacks opens the role box — Return to
  // Pool, Upgrade (give a position that meets it), or a lower seat.
  document.addEventListener("scheduler:slotAssigned", (e) => {
    _placeOnSeat(e.detail);
  });
  _placeImpl = _placeOnSeat;
  _unplaceImpl = _unplacePill;
  _crewAddedImpl = (volIds, crewId) => {
    for (const id of volIds) {
      const row = _volunteers.find((x) => x.id === Number(id));
      if (!row || isOnCrew(row, crewId)) continue;
      row.crews = [...(row.crews || []), Number(crewId)];
      _addCrewBadges(Number(id));
    }
  };

  /**
   * Place a pill that is already in a seat: the crew box, role box and
   * conflict box, then the save (the scheduler:slotAssigned pipeline).
   * 3.13.0: also called directly for group placement (schedulerSelection.js
   * via placeOnSeat()), which waits for the result and passes `batch` so
   * each box can offer "Do the same for the next N" and later people reuse
   * that answer.
   *
   * @param {{ pill: HTMLElement, dz: HTMLElement, record: boolean, note?: string|null,
   *           fromDz?: HTMLElement|null, batch?: PlacementBatch|null }} detail
   * @returns {Promise<{ placed: boolean, dz: HTMLElement|null }>}
   */
  async function _placeOnSeat(detail) {
    const {
      pill,
      record,
      note: loadedNote,
      fromDz: priorDz = null,
      batch = null,
    } = detail;
    /** The seat being filled; the role box can move it to a lower seat. */
    let dz = detail.dz;
    const volId = Number(pill.dataset.id);
    const shiftStart = Number(dz.dataset.shiftStartMins);
    const shiftEnd = Number(dz.dataset.shiftEndMins);

    // Track assignment
    if (shiftStart > 0 && shiftEnd > 0) {
      trackAssign(volId, shiftStart, shiftEnd, dz);
      _updatePillBadge(volId);
    }

    // Silent load — just track the assignment. All badge application is
    // deferred to _recheckConflictBadges which runs after every pill is
    // placed, guaranteeing both sides of any conflict are tracked first.
    if (!record) {
      _updatePoolCount();
      return { placed: true, dz };
    }
    // Clear any stale badges from a previous slot on this clone
    pill.querySelector(".pill-badge-row")?.remove();
    delete pill.dataset.conflictCount;
    delete pill.dataset.conflictNote;
    delete pill.dataset.blackoutNote;

    // "First Last" for sentences (the pill itself reads "Last, First").
    const volName = pillFirstLast(pill);

    /**
     * Undo this drop on the page only (Return to Pool): a move goes back
     * to its old slot, a drop from the pool leaves the grid. Nothing has
     * been saved yet.
     *
     * @returns {void}
     */
    const cancelDrop = () => {
      trackUnassign(dz);
      if (priorDz) {
        // DZ→DZ move cancelled — restore pill to original slot, no DB changes
        priorDz.appendChild(pill);
        trackAssign(
          volId,
          Number(priorDz.dataset.shiftStartMins),
          Number(priorDz.dataset.shiftEndMins),
          priorDz,
        );
      } else {
        if (!pill.classList.contains("in-pool")) pill.remove();
      }
      _updatePillBadge(volId);
      _updatePoolCount();
      _applyVolunteerFilters();
    };

    // Full account (3.14.0): the department may need one to schedule. The
    // server checks the same thing. A group says it once.
    if (needsAccount(pill)) {
      cancelDrop();
      if (!batch?.decisions.has("account")) {
        batch?.decisions.set("account", true);
        const name = batch ? "Some of these people" : volName;
        _showSlotRefusedModal(volName, _accountGate().message.replace(/\{name\}/g, name));
      }
      return { placed: false, dz: null };
    }

    // Crew gate (3.3.0, option B): a shift of a crew they aren't on gets
    // the crew box — Return to Pool, or (with crews.assign) add them to
    // the crew and place them. The server checks the same thing.
    let addToCrew = false;
    const shiftCrew = crewByKey(dz.closest("[data-department]")?.dataset.department);
    const volRow = _volunteers.find((x) => x.id === volId);
    if (shiftCrew && volRow && !isOnCrew(volRow, shiftCrew.id)) {
      const key = `crew:${shiftCrew.id}`;
      addToCrew = batch?.decisions.has(key)
        ? batch.decisions.get(key) === true && canAssignCrews()
        : await _showCrewModal(volName, shiftCrew, _restOption(batch, key));
      if (!addToCrew) {
        cancelDrop();
        return { placed: false, dz: null };
      }
    }

    // Role requirement (3.4.0): the seat's role may need a permission or a
    // position. The server checks the same thing.
    let upgradePositionId = null;
    const seatRole = roleOfDz(dz);
    if (seatRole?.requirement && !meetsRequirement(volRow, seatRole.requirement)) {
      const lowerDz = findLowerSeat(dz, volRow);
      const key = `role:${seatRole.id}`;
      const choice = batch?.decisions.has(key)
        ? batch.decisions.get(key)
        : await _showRoleRequirementModal(volName, seatRole, lowerDz, _restOption(batch, key));
      if (choice.action === "upgrade") {
        upgradePositionId = choice.positionId;
      } else if (choice.action === "lower" && lowerDz && !lowerDz.querySelector(".name-pill")) {
        trackUnassign(dz);
        const fromGroup = dz;
        lowerDz.appendChild(pill);
        sortDzAreaByName(lowerDz);
        sortDzAreaByName(fromGroup);
        dz = lowerDz;
        if (shiftStart > 0 && shiftEnd > 0) trackAssign(volId, shiftStart, shiftEnd, dz);
      } else {
        cancelDrop();
        return { placed: false, dz: null };
      }
    }

    // Role standards (3.16.0): the seat's role may have standards (its own
    // or the department's). No Place Anyway: put them in a seat of a role
    // they do fit at this location, or add a role. The server checks the
    // same thing. The box is only for the person scheduling; the app tells
    // the volunteer nothing.
    const standardsRole = roleOfDz(dz);
    if (standardsRole) {
      const fit = fitsRoleStandards(volRow, standardsRole.id);
      if (!fit.fits) {
        const seats = findFitSeats(dz, volRow);
        const key = `standards:${standardsRole.id}`;
        const choice = batch?.decisions.has(key)
          ? batch.decisions.get(key)
          : await _showStandardsModal(volName, standardsRole, fit.misses, seats, _restOption(batch, key));
        const target = choice.action === "seat"
          ? seats.find((s) => Number(s.dataset.roleId) === choice.roleId && !s.querySelector(".name-pill")) || null
          : null;
        if (target) {
          trackUnassign(dz);
          const fromGroup = dz;
          target.appendChild(pill);
          sortDzAreaByName(target);
          sortDzAreaByName(fromGroup);
          dz = target;
          if (shiftStart > 0 && shiftEnd > 0) trackAssign(volId, shiftStart, shiftEnd, dz);
        } else {
          cancelDrop();
          return { placed: false, dz: null };
        }
      }
    }

    // Live drop — check conflicts (exclude the slot just filled)
    const conflicts =
      shiftStart > 0 && shiftEnd > 0
        ? getConflicts(volId, shiftStart, shiftEnd, dz)
        : [];

    const blackoutConflicts = conflicts.filter((c) => c.dzEl === null);
    const shiftConflicts = conflicts.filter((c) => c.dzEl !== null);

    let noteToSave = null;

    if (blackoutConflicts.length > 0 || shiftConflicts.length > 0) {
      // A group's earlier answer (3.13.0): "return" always applies; "place
      // anyway" only where this person's overlaps are allowed too.
      const canPlace = shiftConflicts.every(
        (c) => !isSameLocation(dz, c.dzEl) && overlapAllowed(dz, c.dzEl),
      );
      const preset = batch?.decisions.get("conflict");
      const placeAnyway = preset === false
        ? false
        : preset === true && canPlace
          ? true
          : await _showConflictModal(
            volName,
            dz,
            blackoutConflicts,
            shiftConflicts,
            _restOption(batch, "conflict"),
          );

      if (!placeAnyway) {
        cancelDrop();
        return { placed: false, dz: null };
      }

      noteToSave = _generateConflictNote([...blackoutConflicts, ...shiftConflicts]);
      pill.dataset.conflictNote = noteToSave;
      // Badges for all affected pills handled by _recheckConflictBadges below —
      // this ensures the FIRST pill (already placed) also gets its badge updated.
    }

    _updatePoolCount();
    _applyVolunteerFilters();
    // Recheck ALL DZ pills for this volunteer — updates both the newly dropped
    // pill AND any existing pills now in conflict with it
    _recheckConflictBadges(volId);
    if (record) {
      // For DZ→DZ moves: delete the old slot first, then insert the new one
      if (priorDz) await recordUnassign(pill, priorDz);
      const saved = await recordAssign(pill, dz, noteToSave, { addToCrew, upgradePositionId });
      if (saved.ok && saved.addedToCrew && volRow && shiftCrew) {
        // Now on the crew (3.3.0): keep the roster and badges in step.
        volRow.crews = [...(volRow.crews || []), shiftCrew.id];
        _addCrewBadges(volId);
      }
      if (saved.ok && upgradePositionId && volRow && seatRole?.requirement) {
        // Now holds the position (3.4.0): later drops won't ask again.
        volRow.positionIds = [...(volRow.positionIds || []), upgradePositionId];
        if (seatRole.requirement.kind === "permission" && seatRole.requirement.permissionKey) {
          volRow.rolePermissions = [...(volRow.rolePermissions || []), seatRole.requirement.permissionKey];
        }
      }
      // Back-to-back or a long stretch (3.12.0): a short note, never a block.
      // A group gets one summary instead (3.13.0).
      if (saved.ok && !batch) noteDrop(volId, dz, volName);
      if (!saved.ok) {
        // The server refused the slot (3.1.0, TODO #11): take the pill back
        // off the grid. For a move the old slot is already cleared, so the
        // person is back in the pool. The scheduler:slotRefused listener
        // below says why.
        trackUnassign(dz);
        if (!pill.classList.contains("in-pool")) pill.remove();
        _updatePillBadge(volId);
        _recheckConflictBadges(volId);
        _updatePoolCount();
        _applyVolunteerFilters();
      }
      return { placed: saved.ok, dz: saved.ok ? dz : null };
    }
    return { placed: true, dz };
  }

  /**
   * Take a seated pill off the grid and delete its seat (3.13.0: the
   * selection's Return all to pool), waiting for the delete so a group
   * action can be recorded as one undo step.
   *
   * @param {HTMLElement} pill  A pill in a seat.
   * @returns {Promise<boolean>} False when it wasn't in a seat.
   */
  async function _unplacePill(pill) {
    const fromDz = pill.parentElement?.classList.contains("scheduler-dropzone")
      ? pill.parentElement
      : null;
    if (!fromDz) return false;
    const volId = Number(pill.dataset.id);
    unbindDraggable(pill);
    pill.remove();
    sortDzAreaByName(fromDz);
    trackUnassign(fromDz);
    _updatePillBadge(volId);
    _recheckConflictBadges(volId);
    _applyVolunteerFilters();
    await recordUnassign(pill, fromDz);
    return true;
  }

  // A slot save the server refused (3.1.0, TODO #11) — say why.
  document.addEventListener("scheduler:slotRefused", (e) => {
    const { volunteerId, message } = e.detail;
    const v = _volunteers.find((x) => x.id === Number(volunteerId));
    const volName = v ? `${v.firstName} ${v.lastName}`.trim() : "This volunteer";
    _showSlotRefusedModal(volName, message);
  });

  // Remove + untrack on return to pool
  document.addEventListener("scheduler:slotUnassigned", (e) => {
    const { pill, fromDz, record } = e.detail;
    const volId = Number(pill.dataset.id);
    if (fromDz) {
      trackUnassign(fromDz);
      _updatePillBadge(volId);
      // Recheck remaining DZ pills — a removal may resolve or create conflicts
      _recheckConflictBadges(volId);
    }
    _applyVolunteerFilters();
    if (record && fromDz) recordUnassign(pill, fromDz);
  });

  // Keyboard shortcuts: Ctrl+Z = undo, Ctrl+Y / Ctrl+Shift+Z = redo
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    if (e.key === "z" && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      document.getElementById("schedUndoBtn")?.click();
    }
    if (
      (e.key === "y" && (e.ctrlKey || e.metaKey)) ||
      (e.key === "z" && (e.ctrlKey || e.metaKey) && e.shiftKey)
    ) {
      e.preventDefault();
      document.getElementById("schedRedoBtn")?.click();
    }
  });

  // ─────────────────────────────────────────────
  //  Conflict modal
  // ─────────────────────────────────────────────

  /**
   * Format minutes-from-midnight as "h:MM AM/PM".
   * @param {number} mins
   * @returns {string}
   */
  function _fmtConflictTime(mins) {
    const h = Math.floor(mins / 60),
      m = mins % 60,
      ap = h >= 12 ? "PM" : "AM";
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`;
  }

  /**
   * Generate a human-readable note string from a list of conflict entries.
   * Blackout entries (dzEl === null) describe unavailable windows;
   * shift entries describe overlapping assignments.
   *
   * @param {Array<{ dzEl: HTMLElement|null, shiftStart: number, shiftEnd: number }>} conflicts
   * @returns {string}
   */
  function _generateConflictNote(conflicts) {
    return conflicts
      .map((c) => {
        const t = `${_fmtConflictTime(c.shiftStart)}–${_fmtConflictTime(c.shiftEnd)}`;
        if (c.dzEl === null) return `Unavailable from ${t}`;
        const where = _describeShift(c.dzEl);
        const at = where.location ? ` at ${where.location}` : "";
        return `Overlap: ${where.crew} · ${where.shift}${at} (${t})`;
      })
      .join("; ");
  }

  /**
   * Crew, shift and location of the shift block a drop zone sits in, for
   * conflict messages (3.1.0).
   *
   * @param {Element} dz
   * @returns {{ crew: string, shift: string, location: string, shiftId: string }}
   */
  function _describeShift(dz) {
    const block = dz.closest(".sched-shift-block");
    const key = block?.dataset.department || "";
    return {
      crew: _deptNames.get(key) || key || "Another crew",
      shift:
        block?.querySelector(".sched-shift-header")?.textContent?.trim() ||
        "another shift",
      location: block?.dataset.locationName || "",
      shiftId: block?.dataset.shiftId || "",
    };
  }

  /**
   * Find or create the `.pill-badge-row` container inside a pill.
   * Delegates to the module-level helper.
   *
   * @param {HTMLElement} pill
   * @returns {HTMLElement}
   */
  // Note: _getBadgeRow is defined at module level above initDomActions.

  function _applyConflictBadge(pill, title) {
    const row = _getBadgeRow(pill);
    let badge = row.querySelector(".pill-conflict-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.classList.add("pill-conflict-badge");
      badge.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i>';
      row.appendChild(badge);
    }
    badge.title = title;
  }

  /**
   * Show the "double booked" badge on a pill placed in an overlap the shifts
   * allow (3.1.0): a callout, not a warning — the person is split between
   * two shifts, which affects manpower on both.
   *
   * @param {HTMLElement} pill
   * @param {string} title - Tooltip naming the other shift(s).
   * @returns {void}
   */
  function _applyDoubleBookedBadge(pill, title) {
    const row = _getBadgeRow(pill);
    let badge = row.querySelector(".pill-double-booked-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.classList.add("pill-double-booked-badge");
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-clone";
      icon.setAttribute("aria-hidden", "true");
      badge.appendChild(icon);
      row.appendChild(badge);
    }
    badge.title = title;
    badge.setAttribute("aria-label", title);
  }

  function _applyNoteBadge(pill, note) {
    pill.dataset.blackoutNote = note;
    const row = _getBadgeRow(pill);
    let badge = row.querySelector(".pill-note-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.classList.add("pill-note-badge");
      badge.innerHTML = '<i class="fa-solid fa-circle-info"></i>';
      row.appendChild(badge);
    }
    badge.title = note;
  }

  /**
   * Redraw the crew badges on every pill of one volunteer (pool pill and
   * grid copies) after they're added to a crew (3.3.0).
   *
   * @param {number} volId
   * @returns {void}
   */
  function _addCrewBadges(volId) {
    const v = _volunteers.find((x) => x.id === volId);
    if (!v) return;
    document.querySelectorAll(`.name-pill[data-id="${volId}"] .pill-crews`).forEach((row) => {
      row.querySelectorAll(".crew-badge").forEach((b) => b.remove());
      // Crew badges go after the position badge, before NOTE / constraints.
      const after = row.querySelector(".pill-position-badge");
      let anchor = after ? after.nextSibling : row.firstChild;
      for (const crew of getCrews()) {
        if (!isOnCrew(v, crew.id)) continue;
        const badge = document.createElement("span");
        badge.classList.add("crew-badge");
        badge.dataset.crewId = String(crew.id);
        badge.textContent = crew.shortLabel;
        badge.title = crew.name;
        _paintCrew(badge, crew);
        row.insertBefore(badge, anchor);
        anchor = badge.nextSibling;
      }
    });
  }

  /**
   * The crew box (3.3.0, option B): the person isn't on the shift's crew.
   * Resolves true for "Add {name} to {crew}" (offered only to people who
   * can assign crews) or false for Return to Pool. There is no Place
   * Anyway. Resolves once the box has finished closing, so a conflict box
   * that follows doesn't open over a closing one. Built with textContent,
   * so names are never parsed as HTML.
   *
   * @param {string} volName
   * @param {{ id: number, name: string, color: string|null }} crew
   * @param {{ count: number, apply: (value: boolean) => void }|null} [rest]
   *        Group placement (3.13.0): offer "Do the same for the next N".
   * @returns {Promise<boolean>}
   */
  function _showCrewModal(volName, crew, rest = null) {
    return new Promise((resolve) => {
      let resolved = false;

      /**
       * @param {boolean} val
       * @returns {void}
       */
      function resolveOnce(val) {
        if (resolved) return;
        resolved = true;
        resolve(val);
      }

      const firstName = volName.split(" ")[0] || volName;
      const mayAdd = canAssignCrews();
      /** The button chosen; read when the box has closed. */
      let addChosen = false;

      const modalEl = document.createElement("div");
      modalEl.className = "modal fade";
      modalEl.setAttribute("tabindex", "-1");
      modalEl.setAttribute("aria-labelledby", "sched-crew-title");

      const dialog = document.createElement("div");
      dialog.className = "modal-dialog modal-dialog-centered";
      const content = document.createElement("div");
      content.className = "modal-content";

      const header = document.createElement("div");
      header.className = "modal-header";
      const title = document.createElement("h5");
      title.className = "modal-title";
      title.id = "sched-crew-title";
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-people-group text-warning me-2";
      icon.setAttribute("aria-hidden", "true");
      title.append(icon, "Not on this crew");
      const close = document.createElement("button");
      close.type = "button";
      close.className = "btn-close";
      close.setAttribute("data-bs-dismiss", "modal");
      close.setAttribute("aria-label", "Close");
      header.append(title, close);

      const body = document.createElement("div");
      body.className = "modal-body";
      const what = document.createElement("p");
      what.className = "mb-2";
      const who = document.createElement("strong");
      who.textContent = volName;
      const crewName = document.createElement("strong");
      crewName.textContent = crew.name;
      const dot = document.createElement("span");
      dot.className = "crew-dot ms-1 me-1";
      dot.setAttribute("aria-hidden", "true");
      _paintCrew(dot, crew);
      what.append(who, " isn't on the ", dot, crewName, " crew.");
      const how = document.createElement("p");
      how.className = "mb-0 small text-muted";
      how.textContent = mayAdd
        ? `Adding ${firstName} to ${crew.name} keeps them on the crew even if you undo this placement.`
        : "Only people on this crew can be placed on its shifts. Someone who manages crews can add them on Crew Assignments.";
      body.append(what, how);

      const footer = document.createElement("div");
      footer.className = "modal-footer";
      const back = document.createElement("button");
      back.type = "button";
      back.className = mayAdd ? "btn btn-outline-secondary" : "btn btn-primary";
      back.textContent = "Return to Pool";
      back.addEventListener("click", () => {
        addChosen = false;
        bootstrap.Modal.getInstance(modalEl)?.hide();
      });
      footer.append(back);
      const restBox = _addRestCheckbox(footer, rest);
      if (mayAdd) {
        const add = document.createElement("button");
        add.type = "button";
        add.className = "btn btn-primary";
        add.textContent = `Add ${firstName} to ${crew.name}`;
        add.addEventListener("click", () => {
          addChosen = true;
          bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(add);
      }

      content.append(header, body, footer);
      dialog.append(content);
      modalEl.append(dialog);
      document.body.appendChild(modalEl);

      modalEl.addEventListener("hidden.bs.modal", () => {
        modalEl.remove();
        if (restBox?.checked) rest.apply(addChosen);
        resolveOnce(addChosen);
      });
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
  }

  /**
   * The role box (3.4.0): the seat's role needs a permission or a position
   * the person doesn't have. There is no Place Anyway. Choices:
   *   - Return to Pool;
   *   - Upgrade — give them a position that meets the requirement (people
   *     who can assign positions; the positions are fetched when the box
   *     opens, each one they can't give is shown with why); the position is
   *     kept even if the placement is undone;
   *   - Place as <lower role> — the first empty seat of a lower role at the
   *     same location that they do qualify for (only when there is one).
   * Resolves once the box has finished closing. Built with textContent, so
   * names are never parsed as HTML.
   *
   * @param {string} volName - "First Last".
   * @param {import("./schedulerRoles.js").SeatRole} role
   * @param {HTMLElement|null} lowerDz
   * @param {{ count: number, apply: (value: object) => void }|null} [rest]
   *        Group placement (3.13.0): offer "Do the same for the next N".
   * @returns {Promise<{ action: "pool"|"upgrade"|"lower", positionId?: number }>}
   */
  function _showRoleRequirementModal(volName, role, lowerDz, rest = null) {
    return new Promise((resolve) => {
      const firstName = volName.split(" ")[0] || volName;
      const req = role.requirement;
      const mayUpgrade = canAssignPositions();
      const lowerRole = lowerDz ? roleOfDz(lowerDz) : null;
      /** @type {{ action: "pool"|"upgrade"|"lower", positionId?: number }} */
      let choice = { action: "pool" };

      const modalEl = document.createElement("div");
      modalEl.className = "modal fade";
      modalEl.setAttribute("tabindex", "-1");
      modalEl.setAttribute("aria-labelledby", "sched-role-title");

      const dialog = document.createElement("div");
      dialog.className = "modal-dialog modal-dialog-centered";
      const content = document.createElement("div");
      content.className = "modal-content";

      const header = document.createElement("div");
      header.className = "modal-header";
      const title = document.createElement("h5");
      title.className = "modal-title";
      title.id = "sched-role-title";
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-user-shield text-warning me-2";
      icon.setAttribute("aria-hidden", "true");
      title.append(icon, `Can't take the ${role.name} seat`);
      const close = document.createElement("button");
      close.type = "button";
      close.className = "btn-close";
      close.setAttribute("data-bs-dismiss", "modal");
      close.setAttribute("aria-label", "Close");
      header.append(title, close);

      const body = document.createElement("div");
      body.className = "modal-body";
      const what = document.createElement("p");
      what.className = "mb-2";
      const who = document.createElement("strong");
      who.textContent = volName;
      const roleName = document.createElement("strong");
      roleName.textContent = role.name;
      const need = document.createElement("strong");
      // "…someone who can lead shifts." reads better than "…can Lead shifts."
      const label = req?.label || "";
      need.textContent = req?.kind === "permission"
        ? label.charAt(0).toLowerCase() + label.slice(1)
        : label;
      what.append(
        who,
        " can't take the ",
        roleName,
        req?.kind === "position" ? " seat — it needs the " : " seat — it needs someone who can ",
        need,
        req?.kind === "position" ? " position." : ".",
      );
      body.append(what);

      /** @type {HTMLSelectElement|null} */
      let picker = null;
      /** @type {HTMLButtonElement|null} */
      let upgradeBtn = null;
      const how = document.createElement("p");
      how.className = "mb-0 small text-muted";
      if (mayUpgrade) {
        how.textContent = "Loading positions…";
        const pickWrap = document.createElement("div");
        pickWrap.className = "mt-2 d-none";
        const pickLabel = document.createElement("label");
        pickLabel.className = "form-label small mb-1";
        pickLabel.htmlFor = "sched-role-upgrade";
        pickLabel.textContent = `Give ${firstName} the position`;
        picker = document.createElement("select");
        picker.className = "form-select form-select-sm";
        picker.id = "sched-role-upgrade";
        pickWrap.append(pickLabel, picker);
        body.append(how, pickWrap);

        fetch(`/api/scheduler/roles/${role.id}/upgrade-options`)
          .then((r) => r.json())
          .then((data) => {
            const options = data.success ? data.options || [] : [];
            const usable = options.filter((o) => !o.reason);
            if (usable.length === 0) {
              how.textContent = options.length
                ? `You can't give the positions that can do this: ${options[0].reason}`
                : "No position in this department gives that.";
              return;
            }
            for (const o of usable) {
              const opt = document.createElement("option");
              opt.value = String(o.id);
              opt.textContent = o.name;
              picker.append(opt);
            }
            how.textContent = `${firstName} keeps the position even if you undo this placement.`;
            if (usable.length > 1) pickWrap.classList.remove("d-none");
            if (upgradeBtn) {
              upgradeBtn.textContent = usable.length > 1
                ? `Give position and place`
                : `Give ${firstName} the ${usable[0].name} position`;
              upgradeBtn.disabled = false;
            }
          })
          .catch(() => {
            how.textContent = "Couldn't load the positions. Try again, or use Positions → People.";
          });
      } else {
        how.textContent = "Someone who can assign positions can give them what this seat needs (Positions → People).";
        body.append(how);
      }

      const footer = document.createElement("div");
      footer.className = "modal-footer";
      const back = document.createElement("button");
      back.type = "button";
      back.className = "btn btn-outline-secondary";
      back.textContent = "Return to Pool";
      back.addEventListener("click", () => {
        choice = { action: "pool" };
        bootstrap.Modal.getInstance(modalEl)?.hide();
      });
      footer.append(back);
      const restBox = _addRestCheckbox(footer, rest);

      if (lowerRole) {
        const lower = document.createElement("button");
        lower.type = "button";
        lower.className = mayUpgrade ? "btn btn-outline-primary" : "btn btn-primary";
        lower.textContent = `Place as ${lowerRole.name}`;
        lower.addEventListener("click", () => {
          choice = { action: "lower" };
          bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(lower);
      }

      if (mayUpgrade) {
        upgradeBtn = document.createElement("button");
        upgradeBtn.type = "button";
        upgradeBtn.className = "btn btn-primary";
        upgradeBtn.textContent = "Give position and place";
        upgradeBtn.disabled = true;
        upgradeBtn.addEventListener("click", () => {
          const positionId = Number(picker?.value);
          if (!positionId) return;
          choice = { action: "upgrade", positionId };
          bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(upgradeBtn);
      }

      content.append(header, body, footer);
      dialog.append(content);
      modalEl.append(dialog);
      document.body.appendChild(modalEl);

      modalEl.addEventListener("hidden.bs.modal", () => {
        modalEl.remove();
        if (restBox?.checked) rest.apply(choice);
        resolve(choice);
      });
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
  }

  /**
   * The standards box (3.16.0): the person doesn't meet the seat's role
   * standards. There is no Place Anyway. Choices:
   *   - Return to Pool;
   *   - Put them in <role> — an empty seat at the same location of a role
   *     they do fit (one button per role);
   *   - Add a role — opens Department Settings → Roles in a new tab (people
   *     who may set standards), and returns them to the pool.
   * Resolves once the box has finished closing. Built with textContent, so
   * names are never parsed as HTML.
   *
   * @param {string} volName - "First Last".
   * @param {import("./schedulerRoles.js").SeatRole} role
   * @param {string[]} misses - What they miss of the closest way in.
   * @param {HTMLElement[]} seats - Empty seats of roles they fit, one per role.
   * @param {{ count: number, apply: (value: object) => void }|null} [rest]
   *        Group placement (3.13.0): offer "Do the same for the next N".
   * @returns {Promise<{ action: "pool"|"seat", roleId?: number }>}
   */
  function _showStandardsModal(volName, role, misses, seats, rest = null) {
    return new Promise((resolve) => {
      const firstName = volName.split(" ")[0] || volName;
      /** @type {{ action: "pool"|"seat", roleId?: number }} */
      let choice = { action: "pool" };

      const modalEl = document.createElement("div");
      modalEl.className = "modal fade";
      modalEl.setAttribute("tabindex", "-1");
      modalEl.setAttribute("aria-labelledby", "sched-standards-title");

      const dialog = document.createElement("div");
      dialog.className = "modal-dialog modal-dialog-centered";
      const content = document.createElement("div");
      content.className = "modal-content";

      const header = document.createElement("div");
      header.className = "modal-header";
      const title = document.createElement("h5");
      title.className = "modal-title";
      title.id = "sched-standards-title";
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-user-check text-warning me-2";
      icon.setAttribute("aria-hidden", "true");
      title.append(icon, `Doesn't meet the ${role.name} standards`);
      const close = document.createElement("button");
      close.type = "button";
      close.className = "btn-close";
      close.setAttribute("data-bs-dismiss", "modal");
      close.setAttribute("aria-label", "Close");
      header.append(title, close);

      const body = document.createElement("div");
      body.className = "modal-body";
      const what = document.createElement("p");
      what.className = "mb-2";
      const who = document.createElement("strong");
      who.textContent = volName;
      const roleName = document.createElement("strong");
      roleName.textContent = role.name;
      what.append(who, " doesn't meet what the ", roleName, ` role needs${misses.length ? `: ${misses.join(", ")}` : ""}.`);
      const how = document.createElement("p");
      how.className = "mb-0 small text-muted";
      how.textContent = seats.length
        ? `${firstName} fits ${seats.length === 1 ? "another role" : "other roles"} here. Only you see this; the app doesn't tell them.`
        : "There's no empty seat here of a role they fit. Only you see this; the app doesn't tell them.";
      body.append(what, how);

      const footer = document.createElement("div");
      footer.className = "modal-footer";
      const back = document.createElement("button");
      back.type = "button";
      back.className = "btn btn-outline-secondary";
      back.textContent = "Return to Pool";
      back.addEventListener("click", () => {
        choice = { action: "pool" };
        bootstrap.Modal.getInstance(modalEl)?.hide();
      });
      footer.append(back);
      const restBox = _addRestCheckbox(footer, rest);

      if (canEditStandards()) {
        const add = document.createElement("a");
        add.className = "btn btn-outline-primary";
        add.href = "/oversight/tools/department#roles";
        add.target = "_blank";
        add.rel = "noopener";
        add.textContent = "Add a role";
        add.addEventListener("click", () => {
          choice = { action: "pool" };
          bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(add);
      }

      seats.forEach((seat, i) => {
        const seatRole = roleOfDz(seat);
        if (!seatRole) return;
        const put = document.createElement("button");
        put.type = "button";
        put.className = i === 0 ? "btn btn-primary" : "btn btn-outline-primary";
        put.textContent = `Put in ${seatRole.name}`;
        put.addEventListener("click", () => {
          choice = { action: "seat", roleId: seatRole.id };
          bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(put);
      });

      content.append(header, body, footer);
      dialog.append(content);
      modalEl.append(dialog);
      document.body.appendChild(modalEl);

      modalEl.addEventListener("hidden.bs.modal", () => {
        modalEl.remove();
        if (restBox?.checked) rest.apply(choice);
        resolve(choice);
      });
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
  }

  /**
   * Show why the server refused a slot save (3.1.0, TODO #11). Built with
   * textContent, so names and messages are never parsed as HTML.
   *
   * @param {string} volName
   * @param {string} message - SLOT_REFUSAL_MESSAGES text from the server.
   * @returns {void}
   */
  function _showSlotRefusedModal(volName, message) {
    const modalEl = document.createElement("div");
    modalEl.className = "modal fade";
    modalEl.setAttribute("tabindex", "-1");
    modalEl.setAttribute("aria-labelledby", "sched-refused-title");

    const dialog = document.createElement("div");
    dialog.className = "modal-dialog modal-dialog-centered";
    const content = document.createElement("div");
    content.className = "modal-content";

    const header = document.createElement("div");
    header.className = "modal-header";
    const title = document.createElement("h5");
    title.className = "modal-title";
    title.id = "sched-refused-title";
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-circle-exclamation text-danger me-2";
    icon.setAttribute("aria-hidden", "true");
    title.append(icon, "Not placed");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn-close";
    close.setAttribute("data-bs-dismiss", "modal");
    close.setAttribute("aria-label", "Close");
    header.append(title, close);

    const body = document.createElement("div");
    body.className = "modal-body";
    const who = document.createElement("p");
    who.className = "mb-2";
    const strong = document.createElement("strong");
    strong.textContent = volName;
    who.append(strong, " was not saved to that slot.");
    const why = document.createElement("p");
    why.className = "mb-0 small";
    why.textContent = message;
    body.append(who, why);

    const footer = document.createElement("div");
    footer.className = "modal-footer";
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "btn btn-primary";
    ok.setAttribute("data-bs-dismiss", "modal");
    ok.textContent = "OK";
    footer.append(ok);

    content.append(header, body, footer);
    dialog.append(content);
    modalEl.append(dialog);
    document.body.appendChild(modalEl);

    modalEl.addEventListener("hidden.bs.modal", () => modalEl.remove());
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }

  /**
   * Show the scheduling-conflict box for a drop and resolve true (Place
   * Anyway) or false (Return to Pool). Rewritten in 3.1.0:
   *   - names the crew, shift and location of each overlap, or says the
   *     person is already on this shift / this location;
   *   - offers Place Anyway only when every overlap is allowed (double
   *     booking by crew, overlapAllowed()) — blackouts can always be
   *     overridden — and otherwise says why;
   *   - built with textContent, so names are never parsed as HTML.
   *
   * @param {string} volName
   * @param {HTMLElement} targetDz - Drop zone being filled.
   * @param {Array<{ shiftStart: number, shiftEnd: number, reason?: string|null }>} blackouts
   * @param {Array<{ dzEl: HTMLElement, shiftStart: number, shiftEnd: number }>} shifts
   * @param {{ count: number, apply: (value: boolean) => void }|null} [rest]
   *        Group placement (3.13.0): offer "Do the same for the next N".
   * @returns {Promise<boolean>}
   */
  function _showConflictModal(volName, targetDz, blackouts, shifts, rest = null) {
    return new Promise((resolve) => {
      let resolved = false;
      /** "Do the same for the next N" (3.13.0), set once the footer is built. @type {HTMLInputElement|null} */
      let restBox = null;

      /**
       * @param {boolean} val
       * @returns {void}
       */
      function resolveOnce(val) {
        if (resolved) return;
        resolved = true;
        if (restBox?.checked) rest.apply(val);
        resolve(val);
      }

      const target = _describeShift(targetDz);
      const sameLocation = shifts.filter((c) => isSameLocation(targetDz, c.dzEl));
      const notAllowed = shifts.filter(
        (c) => !isSameLocation(targetDz, c.dzEl) && !overlapAllowed(targetDz, c.dzEl),
      );
      const canPlace = sameLocation.length === 0 && notAllowed.length === 0;
      // Only allowed double bookings (no blackouts): a callout, not a conflict.
      const onlyDoubleBooking = canPlace && shifts.length > 0 && blackouts.length === 0;

      /**
       * @param {string} tag
       * @param {string} [className]
       * @param {string} [text]
       * @returns {HTMLElement}
       */
      const el = (tag, className = "", text = "") => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
      };
      /**
       * Append text with bold parts: parts alternate plain, bold, plain…
       * @param {HTMLElement} node
       * @param {string[]} parts
       * @returns {HTMLElement}
       */
      const rich = (node, parts) => {
        parts.forEach((p, i) => {
          if (!p) return;
          if (i % 2 === 1) node.appendChild(el("strong", "", p));
          else node.appendChild(document.createTextNode(p));
        });
        return node;
      };

      const modalEl = el("div", "modal fade");
      modalEl.setAttribute("tabindex", "-1");
      modalEl.setAttribute("aria-labelledby", "sched-conflict-title");
      const dialog = el("div", "modal-dialog modal-dialog-centered");
      const content = el("div", "modal-content");

      // Header
      const header = el("div", "modal-header");
      const title = el("h5", "modal-title");
      title.id = "sched-conflict-title";
      const icon = el(
        "i",
        onlyDoubleBooking
          ? "fa-solid fa-clone text-info me-2"
          : "fa-solid fa-triangle-exclamation text-warning me-2",
      );
      icon.setAttribute("aria-hidden", "true");
      title.append(icon, onlyDoubleBooking ? "Allowed Double Booking" : "Scheduling Conflict");
      const close = el("button", "btn-close");
      close.type = "button";
      close.setAttribute("data-bs-dismiss", "modal");
      close.setAttribute("aria-label", "Close");
      header.append(title, close);

      // Body
      const body = el("div", "modal-body");
      const targetAt = target.location ? ` at ${target.location}` : "";
      body.appendChild(rich(el("p", "mb-2"), [
        "", volName, " has a conflict with ", `${target.crew} · ${target.shift}${targetAt}`, ":",
      ]));

      const list = el("ul", "mb-2 small");
      for (const c of sameLocation) {
        const where = _describeShift(c.dzEl);
        list.appendChild(rich(el("li"), [
          "Already placed on ", "this shift", where.location ? ` at ${where.location}` : "",
          "", " — a person can only be placed once per location.",
        ]));
      }
      for (const c of shifts.filter((x) => !sameLocation.includes(x))) {
        const where = _describeShift(c.dzEl);
        const time = `${_fmtConflictTime(c.shiftStart)} – ${_fmtConflictTime(c.shiftEnd)}`;
        const at = where.location ? ` at ${where.location}` : "";
        const label = where.shiftId && where.shiftId === target.shiftId
          ? "this shift"
          : `${where.crew} · ${where.shift}`;
        const li = rich(el("li"), ["Already assigned to ", label, `${at} (${time})`]);
        if (notAllowed.includes(c)) li.appendChild(el("span", "text-danger", " — not allowed to overlap"));
        list.appendChild(li);
      }
      for (const c of blackouts) {
        const time = `${_fmtConflictTime(c.shiftStart)} – ${_fmtConflictTime(c.shiftEnd)}`;
        list.appendChild(el("li", "", `Marked unavailable from ${time}${c.reason ? ` — ${c.reason}` : ""}`));
      }
      body.appendChild(list);

      if (notAllowed.length > 0) {
        body.appendChild(el(
          "p",
          "mb-0 small text-muted",
          "These crews don't allow double booking with each other. To allow it, edit either shift in Timelines, turn on Allow double booking and tick the other crew.",
        ));
      } else if (shifts.length > 0 && sameLocation.length === 0) {
        body.appendChild(el(
          "p",
          "mb-0 small text-muted",
          "These shifts allow the overlap, but the person will be split between them — it affects manpower on both shifts and is flagged on the schedule.",
        ));
      }

      // Footer
      const footer = el("div", "modal-footer");
      const back = el("button", canPlace ? "btn btn-secondary" : "btn btn-primary", "Return to Pool");
      back.type = "button";
      back.addEventListener("click", () => {
        bsModal.hide();
        resolveOnce(false);
      });
      footer.appendChild(back);
      restBox = _addRestCheckbox(footer, rest);
      if (canPlace) {
        const place = el("button", "btn btn-warning", "Place Anyway");
        place.type = "button";
        place.addEventListener("click", () => {
          bsModal.hide();
          resolveOnce(true);
        });
        footer.appendChild(place);
      }

      content.append(header, body, footer);
      dialog.appendChild(content);
      modalEl.appendChild(dialog);
      document.body.appendChild(modalEl);
      const bsModal = bootstrap.Modal.getOrCreateInstance(modalEl);

      modalEl.addEventListener("hidden.bs.modal", () => {
        modalEl.remove();
        resolveOnce(false); // dismiss = cancel
      });

      bsModal.show();
    });
  }

  // ─────────────────────────────────────────────
  //  State machine
  // ─────────────────────────────────────────────

  /**
   * IDs of the four mutually exclusive display panels in the main area.
   * Exactly one is visible at a time.
   * @type {Record<string, string>}
   */
  const PANELS = {
    empty: "schedulerEmpty",
    loading: "schedulerLoading",
    nodata: "schedulerNoData",
    grid: "daySchedule",
  };

  /**
   * Show one display panel and hide the other three. Also toggles the
   * out-of-flow banner slot: visible only when state is 'grid'.
   *
   * @param {'empty'|'loading'|'nodata'|'grid'} state
   * @returns {void}
   */
  function _setState(state) {
    for (const [key, id] of Object.entries(PANELS)) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.toggle("d-none", key !== state);
    }
    const bannerSlot = document.getElementById("schedulerBannerSlot");
    if (bannerSlot) {
      bannerSlot.classList.toggle("d-none", state !== "grid");
    }
  }

  // ─────────────────────────────────────────────
  //  Volunteer pool
  // ─────────────────────────────────────────────

  /**
   * Fetch the volunteer roster from the API, render pills into #name-pool,
   * and initialise drag behaviour.
   *
   * @returns {Promise<void>}
   */
  async function _loadVolunteers() {
    try {
      // 3.18.0: a closed year's pool (the page's ?year=, read-only).
      const year = document.body.dataset.readOnly === "true" ? document.body.dataset.year : "";
      const res = await fetch(
        year ? `/api/scheduler/volunteers?year=${encodeURIComponent(year)}` : "/api/scheduler/volunteers",
      );
      const data = await res.json();

      if (!data.success) {
        console.error("[scheduler] volunteers API error:", data.error);
        _setPoolMessage("Failed to load volunteers.");
        return;
      }

      _volunteers = data.volunteers || [];
      setVolunteers(_volunteers);
      _renderVolunteerPool(_volunteers);
      initPoolPills();
    } catch (err) {
      console.error("[scheduler] volunteers fetch error:", err);
      _setPoolMessage("Failed to load volunteers.");
    }
  }

  /**
   * Replace the loading message in #name-pool with name pill elements.
   *
   * @param {Array<object>} volunteers
   * @returns {void}
   */
  function _renderVolunteerPool(volunteers) {
    const pool = document.getElementById("name-pool");
    if (!pool) return;

    document.getElementById("poolLoadingMsg")?.remove();

    if (volunteers.length === 0) {
      _setPoolMessage("No active registered volunteers found.");
      return;
    }

    // Pre-sort by last name then first name and stamp a stable numeric key
    // onto each pill. _sortDzAreaByName compares these integers rather than
    // running localeCompare on every drop.
    const sortedVolunteers = [...volunteers].sort((a, b) =>
      (a.lastName  || "").localeCompare(b.lastName  || "") ||
      (a.firstName || "").localeCompare(b.firstName || ""),
    );

    for (const [sortOrder, v] of sortedVolunteers.entries()) {
      const pill = document.createElement("div");
      pill.classList.add("name-pill", "in-pool");
      if (v.gender === "male")   pill.classList.add("name-pill--male");
      if (v.gender === "female") pill.classList.add("name-pill--female");
      pill.dataset.id        = String(v.id);
      pill.dataset.sortOrder = String(sortOrder);
      pill.dataset.firstName = v.firstName || "";
      pill.dataset.lastName  = v.lastName  || "";
      // Access summary from the person's positions (phase 3d-8c; was role).
      pill.dataset.tier      = String(v.roleTier || 0);
      pill.dataset.canLead   = v.canLead ? "true" : "false";
      pill.dataset.positions = v.positions || "";
      pill.dataset.topPosition = v.rolePosition || "";
      pill.dataset.phone     = v.phone || "";
      pill.dataset.email     = v.email || "";
      pill.dataset.suffix    = v.suffix || "";
      pill.dataset.gender    = v.gender || "";
      pill.dataset.hasNote             = v.has_note ? "1" : "0";
      pill.dataset.pendingConstraints  = String(v.pending_constraints || 0);
      // Full account (3.14.0): "0" = no password yet.
      pill.dataset.hasAccount          = v.hasAccount === false ? "0" : "1";
      if (needsAccount(pill)) pill.classList.add("name-pill--no-account");

      // Name row — "Last, First" (3.4.0), matching the last-name sort.
      const nameSpan = document.createElement("span");
      nameSpan.classList.add("pill-name");
      nameSpan.textContent = lastFirst(v);
      pill.appendChild(nameSpan);

      // Crew badge row — one badge per assigned crew; intake note badge if present
      const crewsDiv = document.createElement("div");
      crewsDiv.classList.add("pill-crews");

      // Position badge for anyone above a plain volunteer (phase 3d-8c).
      // Admin-type positions don't count (3.0.1): the badge shows the
      // highest operational position; the title still lists every one held.
      if ((v.roleTier || 0) >= 2 && v.rolePosition) {
        const posBadge = document.createElement("span");
        posBadge.classList.add("pill-position-badge", `pill-position-tier-${Math.min(v.roleTier, 5)}`);
        posBadge.textContent = v.rolePosition;
        posBadge.title = v.positions || v.rolePosition;
        crewsDiv.appendChild(posBadge);
      }

      // One badge per crew they're on, in crew order (3.3.0: ids, coloured
      // and labelled from crew setup).
      for (const crew of getCrews()) {
        if (!isOnCrew(v, crew.id)) continue;
        const badge = document.createElement("span");
        badge.classList.add("crew-badge");
        badge.dataset.crewId = String(crew.id);
        badge.textContent = crew.shortLabel;
        badge.title = crew.name;
        _paintCrew(badge, crew);
        crewsDiv.appendChild(badge);
      }

      if (v.has_note) {
        const noteBadge = document.createElement("span");
        noteBadge.classList.add("pill-intake-badge");
        noteBadge.textContent = "NOTE";
        crewsDiv.appendChild(noteBadge);
      }

      if (needsAccount(pill)) {
        const accountBadge = document.createElement("span");
        accountBadge.classList.add("pill-account-badge");
        accountBadge.textContent = "NO PASSWORD";
        accountBadge.title = "Standard account: can't be scheduled until they set a password (Enhanced account).";
        crewsDiv.appendChild(accountBadge);
      }

      if (v.pending_constraints > 0) {
        const constraintBadge = document.createElement("span");
        constraintBadge.classList.add("pill-constraint-badge");
        constraintBadge.textContent =
          `${v.pending_constraints} CONSTRAINT${v.pending_constraints !== 1 ? "S" : ""}`;
        crewsDiv.appendChild(constraintBadge);
      }

      pill.appendChild(crewsDiv);
      pool.appendChild(pill);
    }

    _updatePoolCount();
  }

  /**
   * Insert a plain text message into #name-pool (replaces loading spinner).
   *
   * @param {string} msg
   * @returns {void}
   */
  function _setPoolMessage(msg) {
    const pool = document.getElementById("name-pool");
    if (!pool) return;
    document.getElementById("poolLoadingMsg")?.remove();
    const p = document.createElement("p");
    p.classList.add(
      "text-muted",
      "small",
      "text-center",
      "px-2",
      "py-3",
      "mb-0",
    );
    p.textContent = msg;
    pool.appendChild(p);
  }

  /**
   * Refresh the pool count badge to reflect currently visible in-pool pills.
   *
   * @returns {void}
   */
  function _updatePoolCount() {
    const pills = document.querySelectorAll("#name-pool .name-pill.in-pool");
    let count = 0;
    for (const pill of pills) {
      if (pill.style.display !== "none") count++;
    }
    const badge = document.getElementById("poolCount");
    if (badge) badge.textContent = String(count);
  }

  // ─────────────────────────────────────────────
  //  Volunteer filter logic
  // ─────────────────────────────────────────────

  /**
   * Handle a filter:select event from the pool filter dropdowns.
   *
   * @param {{ id: string, value: string }} detail
   * @returns {void}
   */
  function _onFilterSelect({ id, value }) {
    if (
      id === "vol-rank-filter" ||
      id === "vol-department-filter" ||
      id === "vol-usage-filter" ||
      id === "vol-gender-filter" ||
      id === "vol-sort-order" ||
      id === "vol-search"
    ) {
      _applyVolunteerFilters();
    }
  }

  /**
   * Position of a volunteer's first crew in the department's crew order,
   * for "Sort: Department" (3.3.0; was a fixed key list). 99 = no crew.
   *
   * @param {{ crews?: number[] }} v
   * @returns {number}
   */
  function _crewSortIndex(v) {
    const idx = getCrews().findIndex((c) => isOnCrew(v, c.id));
    return idx === -1 ? 99 : idx;
  }

  /**
   * Read all filter/search/sort controls, show/hide in-pool pills, then
   * reorder them in the DOM to match the selected sort criterion.
   *
   * @returns {void}
   */
  function _applyVolunteerFilters() {
    const positionValue = document.getElementById("vol-rank-filter")?.value ?? "";
    const deptValue   = document.getElementById("vol-department-filter")?.value ?? "";
    const usageValue  = document.getElementById("vol-usage-filter")?.value  ?? "";
    const genderValue = document.getElementById("vol-gender-filter")?.value ?? "";
    const searchTerm  = (document.getElementById("vol-search")?.value ?? "")
      .trim()
      .toLowerCase();
    const sortOrder =
      document.getElementById("vol-sort-order")?.value ?? "lastName";

    const pool = document.getElementById("name-pool");
    const pills = Array.from(
      document.querySelectorAll("#name-pool .name-pill.in-pool"),
    );

    // ── Pass 1: mark each pill visible or hidden ───────────────────────
    for (const pill of pills) {
      const id = Number(pill.dataset.id);
      const v = _volunteers.find((x) => x.id === id);
      if (!v) {
        pill.style.display = "none";
        continue;
      }

      const show =
        _matchesPosition(v, positionValue) &&
        _matchesDept(v, deptValue) &&
        _matchesUsage(v, usageValue) &&
        _matchesGender(v, genderValue) &&
        _matchesSearch(v, searchTerm);

      pill.style.display = show ? "" : "none";
    }

    // ── Pass 2: sort and reorder in DOM ────────────────────────────────
    const sorted = [...pills].sort((a, b) => {
      const aHidden = a.style.display === "none";
      const bHidden = b.style.display === "none";

      // Hidden pills always go to the end
      if (aHidden && !bHidden) return 1;
      if (!aHidden && bHidden) return -1;

      const va = _volunteers.find((v) => v.id === Number(a.dataset.id));
      const vb = _volunteers.find((v) => v.id === Number(b.dataset.id));
      if (!va || !vb) return 0;

      if (sortOrder === "responsibility") {
        // Highest operational position first (admin-type positions ignored,
        // 3.0.1), then those who can lead (phase 3d-8c).
        const diff = (vb.roleTier || 0) - (va.roleTier || 0);
        if (diff !== 0) return diff;
        const leadDiff = Number(Boolean(vb.canLead)) - Number(Boolean(va.canLead));
        if (leadDiff !== 0) return leadDiff;
      }

      if (sortOrder === "department") {
        const orderA = _crewSortIndex(va);
        const orderB = _crewSortIndex(vb);
        if (orderA !== orderB) return orderA - orderB;
      }

      if (sortOrder === "usage") {
        const diff = assignmentCount(va.id) - assignmentCount(vb.id);
        if (diff !== 0) return diff;
      }

      // Default / tiebreaker: lastName then firstName
      return (
        va.lastName.localeCompare(vb.lastName) ||
        va.firstName.localeCompare(vb.firstName)
      );
    });

    if (pool) {
      for (const pill of sorted) {
        pool.appendChild(pill);
      }
    }

    _updatePoolCount();

    // 3.6.0 (schedulerNav.js): a crew filter with nobody on that crew gets
    // a prompt with a link to Crew Assignments.
    const crewId = deptValue && deptValue !== "none" ? Number(deptValue) : null;
    document.dispatchEvent(
      new CustomEvent("scheduler:poolFiltered", {
        detail: {
          crewId,
          crewName: crewId ? crewById(crewId)?.name || "" : "",
          crewMembers: crewId ? _volunteers.filter((v) => isOnCrew(v, crewId)).length : 0,
        },
      }),
    );
  }

  /**
   * Position filter (phase 3d-8c): the options are the department's own
   * positions. 'pos:<name>' matches anyone holding that position,
   * 'none' anyone holding no position, '' everyone.
   *
   * @param {{ positions?: string }} v - Volunteer row; positions is "A, B".
   * @param {string} value - Filter select value.
   * @returns {boolean}
   */
  function _matchesPosition(v, value) {
    if (!value) return true;
    const held = String(v.positions || "")
      .split(",")
      .map((n) => n.trim())
      .filter(Boolean);
    if (value === "none") return held.length === 0;
    if (value.startsWith("pos:")) return held.includes(value.slice(4));
    return true;
  }

  /**
   * Crew filter (3.3.0: by crew id).
   *
   * @param {object} v          - Volunteer row.
   * @param {string} deptValue  - Crew id, 'none' for no crew, or '' for any.
   * @returns {boolean}
   */
  function _matchesDept(v, deptValue) {
    if (!deptValue) return true;
    if (deptValue === "none") return !(v.crews || []).length;
    return isOnCrew(v, Number(deptValue));
  }

  /**
   * @param {object} v          - Volunteer row.
   * @param {string} usageValue - '' | '0' | '1' | '2' | '3'.
   * @returns {boolean}
   */
  function _matchesUsage(v, usageValue) {
    if (!usageValue) return true;
    const count = assignmentCount(v.id);
    if (usageValue === "0") return count === 0;
    if (usageValue === "1") return count === 1;
    if (usageValue === "2") return count === 2;
    if (usageValue === "3") return count >= 3;
    return true;
  }

  /**
   * @param {object} v          - Volunteer row.
   * @param {string} searchTerm - Lowercase trimmed search string.
   * @returns {boolean}
   */
  function _matchesSearch(v, searchTerm) {
    if (!searchTerm) return true;
    const full = `${v.firstName} ${v.lastName}`.toLowerCase();
    const reverse = `${v.lastName} ${v.firstName}`.toLowerCase();
    return full.includes(searchTerm) || reverse.includes(searchTerm);
  }

  /**
   * @param {object} v           - Volunteer row.
   * @param {string} genderValue - '' for any, 'male' or 'female' to restrict.
   * @returns {boolean}
   */
  function _matchesGender(v, genderValue) {
    if (!genderValue) return true;
    return (v.gender || "") === genderValue;
  }

  // ─────────────────────────────────────────────
  //  Schedule loading
  // ─────────────────────────────────────────────

  /**
   * Handle a scheduler:dayChange event from the day picker.
   *
   * @param {{ dayId: number|null }} detail
   * @returns {Promise<void>}
   */
  async function _onDayChange({ dayId }) {
    if (!dayId) {
      _setState("empty");
      setCurrentDay(null);
      return;
    }

    _currentDayId = Number(dayId);
    setCurrentDay(_currentDayId);
    setPublishCurrentDayId(_currentDayId);
    clearConflicts();
    _setState("loading");

    try {
      const res = await fetch(`/api/scheduler/${dayId}`);
      const data = await res.json();

      if (!data.success) {
        console.error("[scheduler] schedule API error:", data.error);
        _setState("nodata");
        _announceDayReady(dayId, false);
        return;
      }

      const schedule = data.schedule || {};
      const dayLabels = Object.keys(schedule.day || {});

      if (dayLabels.length === 0) {
        _setState("nodata");
        _announceDayReady(dayId, false);
        return;
      }

      const dayLabel = dayLabels[0];
      const dayData = schedule.day[dayLabel];

      const _hasDeptShifts = Object.keys(dayData.department || {}).length > 0;
      const _hasMeetingShifts = (dayData.meetings?.length || 0) > 0;
      if (!dayData || (!_hasDeptShifts && !_hasMeetingShifts)) {
        _setState("nodata");
        _announceDayReady(dayId, false);
        return;
      }

      _buildCalendarGrid(dayData, dayLabel);
      _initShiftExpand();
      _setState("grid");

      // Load blackouts FIRST so conflict checks during assignment load are accurate
      await _loadDayBlackouts(_currentDayId);
      // Then load saved slot assignments — badges are applied using live conflict state
      await _loadDayAssignments(_currentDayId);
      _announceDayReady(dayId, true);
    } catch (err) {
      console.error("[scheduler] schedule fetch error:", err);
      _setState("nodata");
      _announceDayReady(dayId, false);
    }
  }

  /**
   * Tell listeners a day has finished loading (3.5.0; schedulerFix.js waits
   * for it before highlighting a Schedule Analysis finding).
   *
   * @param {number|string} dayId
   * @param {boolean} hasGrid  False when the day has no shifts or failed to load.
   * @returns {void}
   */
  function _announceDayReady(dayId, hasGrid) {
    document.dispatchEvent(
      new CustomEvent("scheduler:dayReady", {
        detail: { dayId: Number(dayId), hasGrid },
      }),
    );
  }

  /**
   * Update scroll peek indicators showing the next off-screen dept.
   *
   * @returns {void}
   */
  function _updateScrollPeeks() {
    const mainEl = document.getElementById("schedulerMain");
    const peekL = document.getElementById("schedPeekLeft");
    const peekR = document.getElementById("schedPeekRight");
    if (!mainEl || !peekL || !peekR || !_gridEl) return;

    const headers = [
      ..._gridEl.querySelectorAll(
        ".sched-dept-header:not([style*='display: none'])",
      ),
    ];
    if (!headers.length) {
      peekL.classList.add("d-none");
      peekR.classList.add("d-none");
      return;
    }

    const viewLeft = mainEl.scrollLeft;
    const viewRight = viewLeft + mainEl.clientWidth;

    let leftDept = null;
    let rightDept = null;

    for (const h of headers) {
      const rect = h.getBoundingClientRect();
      const mainRect = mainEl.getBoundingClientRect();
      const elLeft = rect.left - mainRect.left + viewLeft;
      const elRight = elLeft + rect.width;

      if (elRight < viewLeft + 60) {
        leftDept = h.textContent.trim();
      }
      if (elLeft > viewRight - 60 && !rightDept) {
        rightDept = h.textContent.trim();
      }
    }

    if (leftDept) {
      peekL.querySelector(".sched-peek-label").textContent = leftDept;
      peekL.classList.remove("d-none");
    } else {
      peekL.classList.add("d-none");
    }

    if (rightDept) {
      peekR.querySelector(".sched-peek-label").textContent = rightDept;
      peekR.classList.remove("d-none");
    } else {
      peekR.classList.add("d-none");
    }
  }
  // ─────────────────────────────────────────────
  //  Calendar grid builder
  // ─────────────────────────────────────────────

  /**
   * Build the full calendar grid for one convention day and inject it into
   * #daySchedule, replacing any previously rendered grid.
   *
   * Layout: CSS grid with a time-label column, then one sub-column per unique
   * location per department. Departments with multiple locations (e.g. Security
   * at MVP + OGS) get a spanning dept-name header above individual location
   * sub-headers. Two header rows (30px dept + 20px location) sit above the
   * 22px 15-minute-resolution slot rows.
   *
   * Also resets _deptMeta, _hiddenDepts, and _gridEl so that the toggle
   * and reorder handlers always reflect the current day's layout.
   *
   * @param {object} dayData  - The day object from the scheduler API payload.
   * @param {string} dayLabel - Display label for the day (e.g. "Friday").
   * @returns {void}
   */
  function _buildCalendarGrid(dayData, dayLabel) {
    const container = document.getElementById("daySchedule");
    if (!container) return;
    container.replaceChildren();

    const { earliest, latest: shiftLatest } = getDayBounds(dayData);
    // Ensure the grid extends at least 3 hours past the last session
    const sessionLatest = (dayData.sessions || []).reduce((max, s) => {
      const end = parseTimeToMinutes(s.end_time);
      return end !== null && end > max ? end : max;
    }, -Infinity);
    const latest = Math.max(shiftLatest, sessionLatest + 90);
    const totalRows = Math.round((latest - earliest) / 15);

    // ── Step 1: sub-column structure per department ────────────────────────
    const deptMeta = Object.entries(dayData.department).map(
      ([deptKey, deptData]) => {
        const seen = [];
        for (const shift of Object.values(deptData.shift)) {
          for (const loc of Object.values(shift.location)) {
            if (loc.name && !seen.includes(loc.name)) seen.push(loc.name);
          }
        }
        const subCols = seen.length > 0 ? seen : [null];
        return { deptKey, deptData, subCols, startCol: 2, endCol: 2 };
      },
    );

    // ── Step 1.4: apply the volunteer's saved column order, if any ──────
    // Depts not present in the saved order (new departments, etc.) keep
    // their original relative order and are appended at the end.
    if (_savedColumnPrefs?.order?.length) {
        const savedOrder = _savedColumnPrefs.order;
        deptMeta.sort((a, b) => {
            const aIdx = savedOrder.indexOf(a.deptKey);
            const bIdx = savedOrder.indexOf(b.deptKey);
            if (aIdx === -1 && bIdx === -1) return 0;
            if (aIdx === -1) return 1;
            if (bIdx === -1) return -1;
            return aIdx - bIdx;
        });
    }

    // ── Step 1.5: meeting column ───────────────────────────────────────
    // When meetings exist, col 2 is reserved for them.
    // Crew dept columns start at col 2 (no meetings) or col 3 (with meetings).
    const hasMeetings = (dayData.meetings?.length || 0) > 0;
    const crewColOffset = hasMeetings ? 3 : 2;
    _hasMeetings = hasMeetings;
    _meetingHidden = !!_savedColumnPrefs?.meetingHidden;

    // ── Step 2: compute column indices ──────────────────────────────────
    let cursor = crewColOffset;
    for (const meta of deptMeta) {
      meta.startCol = cursor;
      meta.endCol = cursor + meta.subCols.length;
      cursor = meta.endCol;
    }

    // ── Step 3: store module-level state ──────────────────────────────
    _deptMeta = deptMeta;
    const presentDeptKeys = new Set(deptMeta.map((m) => m.deptKey));
    _hiddenDepts = new Set(
        (_savedColumnPrefs?.hidden || []).filter((k) => presentDeptKeys.has(k)),
    );

    // ── Step 4: build DOM ───────────────────────────────────────────────
    const subColCount = deptMeta.reduce((s, d) => s + d.subCols.length, 0);
    const rightTimeCol = subColCount + crewColOffset;
    const colMin =
      getComputedStyle(container).getPropertyValue("--sched-col-min").trim() ||
      "120px";
    const crewCols = Array(subColCount).fill(`minmax(${colMin}, 1fr)`).join(" ");
    const colTemplate = hasMeetings
      ? `60px 140px ${crewCols} 60px`
      : `60px ${crewCols} 60px`;
    const rowTemplate = `30px 20px repeat(${totalRows}, 22px)`;

    const wrap = document.createElement("div");
    wrap.classList.add("scheduler-calendar-outer");

    // Render the banner into the fixed slot above the scroll area so it
    // never moves with the grid on either scroll axis.
    const bannerSlot = document.getElementById("schedulerBannerSlot");
    if (bannerSlot) {
      bannerSlot.replaceChildren(_buildDayBanner(dayLabel));
      refreshChainSummary();
    }

    const grid = document.createElement("div");
    grid.classList.add("scheduler-calendar");
    grid.style.gridTemplateRows = rowTemplate;
    grid.style.gridTemplateColumns = colTemplate;
    _gridEl = grid;

    _buildTimeBands(dayData.sessions || [], earliest, latest, grid);

    // Time labels (col 1, rows 3+)
    for (let mins = earliest; mins < latest; mins += 60) {
      const label = document.createElement("div");
      label.classList.add("sched-time-label");
      label.textContent = formatMinutesToTime(mins);
      label.style.gridRow = `${timeToRow(mins, earliest) + 3} / span 4`;
      label.style.gridColumn = "1";
      grid.appendChild(label);
    }

    // Sticky corner cells (rows 1–2, col 1 — left)
    const cornerDept = document.createElement("div");
    cornerDept.classList.add("sched-time-corner");
    cornerDept.style.gridRow = "1";
    cornerDept.style.gridColumn = "1";
    grid.appendChild(cornerDept);

    const cornerLoc = document.createElement("div");
    cornerLoc.classList.add("sched-time-corner", "sched-time-corner--loc");
    cornerLoc.style.gridRow = "2";
    cornerLoc.style.gridColumn = "1";
    grid.appendChild(cornerLoc);

    // Right time mirror column (last col)
    const cornerDeptR = document.createElement("div");
    cornerDeptR.classList.add("sched-time-corner-right");
    cornerDeptR.style.gridRow = "1";
    cornerDeptR.style.gridColumn = String(rightTimeCol);
    grid.appendChild(cornerDeptR);

    const cornerLocR = document.createElement("div");
    cornerLocR.classList.add(
      "sched-time-corner-right",
      "sched-time-corner-right--loc",
    );
    cornerLocR.style.gridRow = "2";
    cornerLocR.style.gridColumn = String(rightTimeCol);
    grid.appendChild(cornerLocR);

    for (let mins = earliest; mins < latest; mins += 60) {
      const rLabel = document.createElement("div");
      rLabel.classList.add("sched-time-label-right");
      rLabel.textContent = formatMinutesToTime(mins);
      rLabel.style.gridRow = `${timeToRow(mins, earliest) + 3} / span 4`;
      rLabel.style.gridColumn = String(rightTimeCol);
      grid.appendChild(rLabel);
    }

    // Meeting column — header + shift blocks + background track
    if (hasMeetings) {
      // Header spans both header rows (row 1 + row 2)
      const meetingHeader = document.createElement("div");
      meetingHeader.classList.add("sched-dept-header", "sched-dept-header--meeting");
      meetingHeader.textContent = "Meetings";
      meetingHeader.style.gridRow = "1";
      meetingHeader.style.gridColumn = "2";
      grid.appendChild(meetingHeader);

      // Row 2 sub-header placeholder — keeps meeting column aligned with crew headers
      const meetingSubHeader = document.createElement("div");
      meetingSubHeader.classList.add("sched-loc-header", "sched-loc-header--meeting");
      meetingSubHeader.style.gridRow = "2";
      meetingSubHeader.style.gridColumn = "2";
      grid.appendChild(meetingSubHeader);

      // One block per meeting shift, positioned on the time axis
      for (const meeting of dayData.meetings) {
        const startMins = parseTimeToMinutes(meeting.schedule.start_time);
        const endMins   = parseTimeToMinutes(meeting.schedule.end_time);
        if (startMins === null || endMins === null) continue;

        const startRow = timeToRow(startMins, earliest) + 3;
        const endRow   = timeToRow(endMins,   earliest) + 3;

        const block = document.createElement("div");
        block.classList.add("sched-shift-block", "sched-shift-block--meeting");
        block.style.gridRow    = `${startRow} / ${endRow}`;
        block.style.gridColumn = "2";

        const header = document.createElement("div");
        header.classList.add("sched-shift-header");
        header.textContent = meeting.shift_name;
        block.appendChild(header);

        const time = document.createElement("div");
        time.classList.add("sched-shift-time");
        time.textContent = `${meeting.schedule.start_time} – ${meeting.schedule.end_time}`;
        block.appendChild(time);

        if (meeting.sms_code) {
          const code = document.createElement("div");
          code.classList.add("sched-meeting-code");
          code.textContent = meeting.sms_code;
          block.appendChild(code);
        }

        grid.appendChild(block);
      }

      // Background track for the meeting column
      const meetingTrack = document.createElement("div");
      meetingTrack.classList.add("sched-col-track", "sched-col-track--meeting");
      meetingTrack.style.gridColumn = "2";
      meetingTrack.style.gridRow    = `1 / ${totalRows + 3}`;
      grid.appendChild(meetingTrack);
    }

    // Department columns
    for (const { deptKey, deptData, subCols, startCol, endCol } of deptMeta) {
      // Row 1: dept header spanning sub-columns
      const deptHeader = document.createElement("div");
      deptHeader.classList.add("sched-dept-header");
      deptHeader.dataset.dept = deptKey;
      deptHeader.textContent = deptData.dpt_name;
      _prependCrewIcon(deptHeader, crewByKey(deptKey));
      _deptNames.set(deptKey, deptData.dpt_name || deptKey);
      deptHeader.style.gridRow = "1";
      deptHeader.style.gridColumn = `${startCol} / ${endCol}`;
      grid.appendChild(deptHeader);

      // Row 2: location sub-headers
      subCols.forEach((locName, i) => {
        const locHeader = document.createElement("div");
        locHeader.classList.add("sched-loc-header");
        locHeader.dataset.dept = deptKey;
        locHeader.textContent = locName || "";
        locHeader.style.gridRow = "2";
        locHeader.style.gridColumn = String(startCol + i);
        grid.appendChild(locHeader);
      });

      // Shift blocks
      for (const shift of Object.values(deptData.shift)) {
        const startMins = parseTimeToMinutes(shift.schedule.start_time);
        const endMins = parseTimeToMinutes(shift.schedule.end_time);
        if (startMins === null || endMins === null) continue;

        const startRow = timeToRow(startMins, earliest) + 3;
        const endRow = timeToRow(endMins, earliest) + 3;
        const locValues = Object.values(shift.location);

        if (subCols[0] === null || locValues.every((l) => !l.name)) {
          // No named locations — single block spanning all dept sub-columns
          const block = _makeShiftBlockEl(
            shift,
            deptKey,
            startRow,
            endRow,
            `${startCol} / ${endCol}`,
          );
          block.dataset.subcol = "all";
          block.dataset.assignmentId = String(locValues[0]?.id ?? "");
          // Same location on two shifts = "stays on" (3.12.0).
          if (locValues[0]?.locationId != null) block.dataset.locationId = String(locValues[0].locationId);
          // Seats belong to one location (3.4.0): the first one's roles.
          // (Before, every unnamed location's numbers were added up onto the
          // first location's id, which the server then refused past its own.)
          _appendDropzones(
            block,
            locValues[0]?.roles || [],
            locValues[0]?.id ?? null,
            startMins,
            endMins,
          );
          grid.appendChild(block);
        } else {
          // Named locations — one block per location in its own sub-column
          for (const loc of locValues) {
            if (!loc.name) continue;
            const subIdx = subCols.indexOf(loc.name);
            if (subIdx === -1) continue;

            const block = _makeShiftBlockEl(
              shift,
              deptKey,
              startRow,
              endRow,
              String(startCol + subIdx),
            );
            block.dataset.subcol = String(subIdx);
            block.dataset.assignmentId = String(loc.id ?? "");
            block.dataset.locationName = loc.name;
            if (loc.locationId != null) block.dataset.locationId = String(loc.locationId);
            _appendDropzones(
              block,
              loc.roles || [],
              loc.id ?? null,
              startMins,
              endMins,
            );
            grid.appendChild(block);
          }
        }
      }
    }

    // ── Column tracks — continuous vertical dividers behind shift blocks ──
    let _firstDept = true;
    for (const { deptKey, subCols, startCol } of deptMeta) {
      subCols.forEach((_, i) => {
        const track = document.createElement("div");
        track.classList.add("sched-col-track");
        track.dataset.dept = deptKey;
        track.dataset.locIdx = String(i);
        track.style.gridColumn = String(startCol + i);
        if (i === 0 && !_firstDept) {
          track.classList.add("sched-col-track--dept");
          track.style.gridRow = `1 / ${totalRows + 3}`;
        } else {
          track.style.gridRow = `3 / ${totalRows + 3}`;
          if (i > 0) {
            track.classList.add("sched-col-track--loc");
          }
        }
        grid.appendChild(track);
      });
      _firstDept = false;
    }

    wrap.appendChild(grid);
    container.appendChild(wrap);

    // Apply any hidden-department/meeting state restored from saved column
    // prefs — the DOM above is built with every column at full width, so
    // this collapse pass is required even on the very first render of a day.
    _applyColumnLayout();
  }

  // ─────────────────────────────────────────────
  //  Shift expand-on-hover
  // ─────────────────────────────────────────────

  /**
   * Measure the full content height a shift block needs, including any
   * content clipped by the grid-row constraint.
   *
   * @param {HTMLElement} block
   * @returns {number}
   */
  function _getBlockContentHeight(block) {
    const header = block.querySelector(".sched-shift-header");
    const time = block.querySelector(".sched-shift-time");
    const dzArea = block.querySelector(".sched-dropzone-area");
    if (!dzArea) return block.clientHeight;
    return (
      (header?.offsetHeight || 0) +
      (time?.offsetHeight || 0) +
      dzArea.scrollHeight +
      8
    );
  }

  /**
   * Initialise hover-to-expand behaviour on all truncated shift blocks.
   * Blocks whose content exceeds their grid-row height receive a
   * gradient fade indicator and expand after a 1 200 ms hover delay,
   * floating above adjacent shifts via z-index.
   *
   * Called once per day change immediately after _buildCalendarGrid.
   *
   * @returns {void}
   */
  function _initShiftExpand() {
    const blocks = _gridEl?.querySelectorAll(".sched-shift-block") || [];
    let expandedBlock = null;

    for (const block of blocks) {
      const needed = _getBlockContentHeight(block);
      if (needed <= block.clientHeight + 2) continue;

      block.classList.add("sched-shift-truncated");
      let timer = null;

      block.addEventListener("mouseenter", () => {
        timer = setTimeout(() => {
          const contentH = _getBlockContentHeight(block);
          const gridH = block.clientHeight;

          // Re-check: if content actually fits now, clear the
          // truncated flag and skip — avoids shrinking tall blocks
          // that have fewer DZs than grid rows.
          if (contentH <= gridH + 2) {
            block.classList.remove("sched-shift-truncated");
            return;
          }

          if (expandedBlock && expandedBlock !== block) {
            _collapseBlock(expandedBlock);
          }
          block.classList.remove("sched-shift-truncated");

          const extra = contentH - gridH;
          const rect = block.getBoundingClientRect();

          if (
            rect.bottom + extra > window.innerHeight &&
            rect.top - extra >= 0
          ) {
            block.classList.add("sched-shift-expanded-up");
          } else {
            // Never shrink below the grid-given height
            block.style.height = Math.max(gridH, contentH) + "px";
            block.classList.add("sched-shift-expanded");
          }
          expandedBlock = block;
        }, 750);
      });

      block.addEventListener("mouseleave", () => {
        clearTimeout(timer);
        if (
          block.classList.contains("sched-shift-expanded") ||
          block.classList.contains("sched-shift-expanded-up")
        ) {
          _collapseBlock(block);
          expandedBlock = null;
        }
      });
    }
  }

  /**
   * Collapse an expanded shift block back to its grid-row size.
   * Restores the truncated indicator if the block still overflows.
   *
   * @param {HTMLElement} block
   * @returns {void}
   */
  function _collapseBlock(block) {
    block.style.height = "";
    block.classList.remove("sched-shift-expanded", "sched-shift-expanded-up");
    const needed = _getBlockContentHeight(block);
    if (needed > block.clientHeight + 2) {
      block.classList.add("sched-shift-truncated");
    }
  }

  // ─────────────────────────────────────────────
  //  Time band builder
  // ─────────────────────────────────────────────

  /**
   * Build and prepend horizontal time-period background bands into the grid.
   * Bands are inserted as the first children so they render behind all other
   * grid elements (shift blocks, headers, time labels).
   *
   * The largest gap between sessions is treated as "lunch". Sessions before
   * that gap are "morning"; sessions after are "afternoon". Each session is
   * split visually at its midpoint. Pre-session and post-session rows get a
   * neutral tint.
   *
   * @param {Array<{id:number, label:string, start_time:string, end_time:string}>} sessions
   * @param {number}      earliest  - Earliest minute offset for the grid (row 3).
   * @param {number}      latest    - Latest minute offset.
   * @param {HTMLElement} grid      - The .scheduler-calendar grid element.
   * @returns {void}
   */
  function _buildTimeBands(sessions, earliest, latest, grid) {
    if (!sessions || sessions.length === 0) return;

    /**
     * Map a session label to its CSS band class using keywords.
     * @param {string} label
     * @returns {string|null}
     */
    function classify(label) {
      const l = label.toLowerCase();
      if (l.includes("pre")) return "sched-band--pre";
      if (l.includes("post")) return "sched-band--post";
      if (l.includes("morning")) return "sched-band--morning";
      if (l.includes("lunch") || l.includes("intermission"))
        return "sched-band--lunch";
      if (l.includes("afternoon")) return "sched-band--afternoon";
      return null;
    }

    const sorted = sessions
      .map((s) => ({
        ...s,
        startMins: parseTimeToMinutes(s.start_time),
        endMins: parseTimeToMinutes(s.end_time),
      }))
      .filter((s) => s.startMins !== null && s.endMins !== null)
      .sort((a, b) => a.startMins - b.startMins);

    if (sorted.length === 0) return;

    // Label-based classification; gap-based fallback for unrecognised labels
    const classified = sorted.map((s) => ({
      ...s,
      bandCls: classify(s.label),
    }));
    if (classified.some((s) => s.bandCls === null)) {
      let lunchIdx = -1,
        maxGap = 0;
      for (let i = 0; i < sorted.length - 1; i++) {
        const gap = sorted[i + 1].startMins - sorted[i].endMins;
        if (gap > maxGap) {
          maxGap = gap;
          lunchIdx = i;
        }
      }
      classified.forEach((s, i) => {
        if (s.bandCls === null)
          s.bandCls =
            lunchIdx >= 0 && i > lunchIdx
              ? "sched-band--afternoon"
              : "sched-band--morning";
      });
    }

    const toRow = (mins) =>
      timeToRow(Math.max(earliest, Math.min(latest, mins)), earliest) + 3;

    // Sorted by start time — earlier bands render first (lower DOM order = further back),
    // so later overlapping bands (e.g. morning over pre-session) paint on top.
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < classified.length; i++) {
      const s = classified[i];
      const startRow = toRow(s.startMins);
      const endRow = toRow(s.endMins);
      if (endRow <= startRow) continue;

      const el = document.createElement("div");
      el.classList.add("sched-time-band", s.bandCls);
      el.style.gridRow = `${startRow} / ${endRow}`;
      el.style.gridColumn = "1 / -1";
      fragment.appendChild(el);

      // Divider at the boundary between two contiguous same-class sessions
      // (e.g. Morning A → Morning B = song-and-announcements break)
      if (i < classified.length - 1) {
        const next = classified[i + 1];
        const gap = next.startMins - s.endMins;
        if (gap <= 0 && s.bandCls === next.bandCls) {
          const divRow = toRow(next.startMins);
          if (divRow > startRow) {
            const div = document.createElement("div");
            div.classList.add("sched-time-band", "sched-band-divider");
            div.style.gridRow = `${divRow} / ${divRow + 1}`;
            div.style.gridColumn = "1 / -1";
            fragment.appendChild(div);
          }
        }
      }
    }

    grid.insertBefore(fragment, grid.firstChild);
  }

  // ─────────────────────────────────────────────
  //  Day banner & dept toggle buttons
  // ─────────────────────────────────────────────

  /**
   * Build the day banner: the day label; the action groups (Undo / Redo,
   * Report / Publish, Check-ins; Publish is shown locked without
   * scheduler.publish); and one toggle button per department. Toggle
   * buttons are clickable (show/hide) and draggable (reorder)
   * via pointer events — no HTML5 drag API, which conflicts with
   * agnostic-draggable.
   * Must be called after _deptMeta is populated.
   *
   * @param {string} dayLabel
   * @returns {HTMLElement}
   */
  function _buildDayBanner(dayLabel) {
    const banner = document.createElement("div");
    banner.classList.add("scheduler-day-banner");

    const label = document.createElement("span");
    label.classList.add("sched-banner-label");
    label.textContent = dayLabel;
    banner.appendChild(label);

    // Button groups, kept together in the middle of the banner:
    // editing (Undo / Redo), output (Report / Publish), Check-ins.
    const actions = document.createElement("div");
    actions.classList.add("sched-banner-actions");
    banner.appendChild(actions);

    // Undo / Redo buttons
    const historyBtns = document.createElement("div");
    historyBtns.classList.add("sched-history-btns");

    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.id = "schedUndoBtn";
    undoBtn.classList.add("sched-history-btn");
    undoBtn.disabled = true;
    undoBtn.title = "Undo last assignment (Ctrl+Z)";
    const undoIcon = document.createElement("i");
    undoIcon.className = "fa-solid fa-rotate-left";
    undoBtn.appendChild(undoIcon);
    undoBtn.appendChild(document.createTextNode("\u00a0Undo"));

    const redoBtn = document.createElement("button");
    redoBtn.type = "button";
    redoBtn.id = "schedRedoBtn";
    redoBtn.classList.add("sched-history-btn");
    redoBtn.disabled = true;
    redoBtn.title = "Redo (Ctrl+Y)";
    const redoIcon = document.createElement("i");
    redoIcon.className = "fa-solid fa-rotate-right";
    redoBtn.appendChild(redoIcon);
    redoBtn.appendChild(document.createTextNode("\u00a0Redo"));

    historyBtns.appendChild(undoBtn);
    historyBtns.appendChild(redoBtn);

    // 3.18.1: no Undo / Redo on a closed year (nothing can change there).
    if (document.body.dataset.readOnly !== "true") {
      actions.appendChild(historyBtns);
      initHistoryButtons(undoBtn, redoBtn);
    }

    // Output group: Report and Publish together (Publish locked without
    // scheduler.publish).
    const outputBtns = document.createElement("div");
    outputBtns.classList.add("sched-history-btns");
    actions.appendChild(outputBtns);

    // Report link
    const reportLink = document.createElement("a");
    reportLink.href = `/oversight/tools/scheduler/report?dayId=${_currentDayId}`;
    reportLink.target = "_blank";
    reportLink.classList.add("sched-history-btn");
    reportLink.title = "Open printable report in new tab";
    const reportIcon = document.createElement("i");
    reportIcon.className = "fa-solid fa-print";
    reportLink.appendChild(reportIcon);
    reportLink.appendChild(document.createTextNode("\u00a0Report"));
    outputBtns.appendChild(reportLink);
    // 3.18.0: no Publish on a closed year.
    if (document.body.dataset.readOnly !== "true") {
      outputBtns.appendChild(
        createPublishButton({ locked: document.body.dataset.canPublish !== "true" }),
      );
    }

    // Check-ins group
    const checkinBtns = document.createElement("div");
    checkinBtns.classList.add("sched-history-btns");
    actions.appendChild(checkinBtns);

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.id = "schedRefreshAttendanceBtn";
    refreshBtn.classList.add("sched-history-btn");
    refreshBtn.title = "Manually refresh check-in badges";
    const refreshIcon = document.createElement("i");
    refreshIcon.className = "fa-solid fa-rotate";
    refreshBtn.appendChild(refreshIcon);
    refreshBtn.appendChild(document.createTextNode("\u00a0Check-ins"));
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      await refreshAttendanceBadges();
      refreshBtn.disabled = false;
    });
    checkinBtns.appendChild(refreshBtn);

    const togglesWrap = document.createElement("div");
    togglesWrap.classList.add("sched-dept-toggles-wrap");

    const togglesLabel = document.createElement("span");
    togglesLabel.classList.add("sched-dept-toggles-label");
    togglesLabel.textContent = "Columns:";
    togglesWrap.appendChild(togglesLabel);

    const toggles = document.createElement("div");
    toggles.classList.add("sched-dept-toggles");
    toggles.id = "deptToggles";

    // Meeting toggle — always leftmost, not draggable/reorderable
    if (_hasMeetings) {
      const mtgBtn = document.createElement("button");
      mtgBtn.type = "button";
      mtgBtn.classList.add("sched-dept-toggle", "sched-dept-toggle--meeting");
      mtgBtn.title = "Meetings — click to hide/show";
      mtgBtn.textContent = "Meetings";
      mtgBtn.classList.toggle("dept-hidden", _meetingHidden);
      mtgBtn.addEventListener("click", () => _toggleMeetingVisibility(mtgBtn));
      toggles.appendChild(mtgBtn);
    }

    for (const { deptKey, deptData } of _deptMeta) {
      const btn = document.createElement("button");
      btn.type = "button";
      // Coloured and labelled from crew setup (3.3.0).
      const crew = crewByKey(deptKey);
      btn.classList.add("sched-dept-toggle", "sched-dept-toggle--crew");
      _paintCrew(btn, crew);
      btn.dataset.dept = deptKey;
      btn.title = `${deptData.dpt_name} — click to hide/show · drag to reorder`;
      btn.textContent = crew?.shortLabel || deptData.dpt_name;
      _prependCrewIcon(btn, crew);
      btn.classList.toggle("dept-hidden", _hiddenDepts.has(deptKey));

      btn.addEventListener("pointerdown", _onTogglePointerDown);
      btn.addEventListener("pointermove", _onTogglePointerMove);
      btn.addEventListener("pointerup", _onTogglePointerUp);
      btn.addEventListener("pointercancel", _onTogglePointerCancel);

      toggles.appendChild(btn);
    }

    togglesWrap.appendChild(toggles);
    banner.appendChild(togglesWrap);
    return banner;
  }

  // ─────────────────────────────────────────────
  //  Toggle pointer-event handlers (click + drag in one)
  // ─────────────────────────────────────────────

  /**
   * Active pointer-drag state for toggle button reordering.
   * @type {{ deptKey:string, btn:HTMLElement, startX:number, startY:number, isDragging:boolean }|null}
   */
  let _toggleDragState = null;

  /** @param {PointerEvent} e @returns {void} */
  function _onTogglePointerDown(e) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    _toggleDragState = {
      deptKey: e.currentTarget.dataset.dept,
      btn: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      isDragging: false,
    };
  }

  /** @param {PointerEvent} e @returns {void} */
  function _onTogglePointerMove(e) {
    if (!_toggleDragState) return;
    const dx = e.clientX - _toggleDragState.startX;
    const dy = e.clientY - _toggleDragState.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (!_toggleDragState.isDragging && dist > 8) {
      _toggleDragState.isDragging = true;
      _toggleDragState.btn.classList.add("dragging");
    }

    if (_toggleDragState.isDragging) {
      // Highlight whichever toggle button the pointer is over
      document
        .querySelectorAll(".sched-dept-toggle.drag-over")
        .forEach((b) => b.classList.remove("drag-over"));
      const target = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest(".sched-dept-toggle[data-dept]");
      if (target && target !== _toggleDragState.btn) {
        target.classList.add("drag-over");
      }
    }
  }

  /** @param {PointerEvent} e @returns {void} */
  function _onTogglePointerUp(e) {
    if (!_toggleDragState) return;

    const { deptKey, btn, isDragging } = _toggleDragState;
    _toggleDragState = null;

    btn.classList.remove("dragging");
    document
      .querySelectorAll(".sched-dept-toggle.drag-over")
      .forEach((b) => b.classList.remove("drag-over"));

    if (isDragging) {
      const targetBtn = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest(".sched-dept-toggle[data-dept]");
      const targetDept = targetBtn?.dataset.dept;
      if (targetDept && targetDept !== deptKey) {
        _doToggleReorder(deptKey, targetDept, btn, targetBtn);
      }
    } else {
      _toggleDeptVisibility(deptKey, btn);
    }
  }

  /** @param {PointerEvent} e @returns {void} */
  function _onTogglePointerCancel(e) {
    if (!_toggleDragState) return;
    _toggleDragState.btn.classList.remove("dragging");
    document
      .querySelectorAll(".sched-dept-toggle.drag-over")
      .forEach((b) => b.classList.remove("drag-over"));
    _toggleDragState = null;
  }

  // ─────────────────────────────────────────────
  //  Toggle actions (visibility + reorder)
  // ─────────────────────────────────────────────

  /**
   * Toggle the meeting column visibility.
   *
   * @param {HTMLElement} btn
   * @returns {void}
   */
  function _toggleMeetingVisibility(btn) {
    _meetingHidden = !_meetingHidden;
    btn.classList.toggle("dept-hidden", _meetingHidden);
    _applyColumnLayout();
    _saveColumnPrefs();
  }

  /**
   * Toggle a department's column visibility.
   *
   * @param {string}      deptKey
   * @param {HTMLElement} btn
   * @returns {void}
   */
  function _toggleDeptVisibility(deptKey, btn) {
    if (_hiddenDepts.has(deptKey)) {
      _hiddenDepts.delete(deptKey);
    } else {
      _hiddenDepts.add(deptKey);
    }
    btn.classList.toggle("dept-hidden", _hiddenDepts.has(deptKey));
    _applyColumnLayout();
    _saveColumnPrefs();
  }

  /**
   * Swap two department columns by swapping their positions in _deptMeta
   * and mirroring the swap in the toggle button DOM order.
   *
   * @param {string}      srcDept
   * @param {string}      tgtDept
   * @param {HTMLElement} srcBtn
   * @param {HTMLElement} tgtBtn
   * @returns {void}
   */
  function _doToggleReorder(srcDept, tgtDept, srcBtn, tgtBtn) {
    const srcIdx = _deptMeta.findIndex((d) => d.deptKey === srcDept);
    const tgtIdx = _deptMeta.findIndex((d) => d.deptKey === tgtDept);
    if (srcIdx === -1 || tgtIdx === -1) return;

    // Swap in data array
    [_deptMeta[srcIdx], _deptMeta[tgtIdx]] = [
      _deptMeta[tgtIdx],
      _deptMeta[srcIdx],
    ];

    // Swap DOM positions via placeholder
    const placeholder = document.createElement("span");
    tgtBtn.after(placeholder);
    srcBtn.before(tgtBtn);
    placeholder.replaceWith(srcBtn);

    _applyColumnLayout();
    _saveColumnPrefs();
  }

  /**
   * Persist the volunteer's current scheduler column preferences
   * (department order, hidden departments, meeting-column state)
   * server-side so they survive across sessions and machines.
   * Fire-and-forget — a failed save only means the layout isn't
   * remembered next time, nothing breaks now.
   *
   * @returns {void}
   */
  function _saveColumnPrefs() {
      const prefs = {
          order: _deptMeta.map((m) => m.deptKey),
          hidden: [..._hiddenDepts],
          meetingHidden: _meetingHidden,
      };
      fetch("/api/scheduler/column-prefs", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(prefs),
      }).catch((err) => console.error("[scheduler] column-prefs save error:", err));
  }

  // ─────────────────────────────────────────────
  //  Column layout application
  // ─────────────────────────────────────────────

  /**
   * Recompute column indices after a reorder or visibility change, then
   * update the grid's CSS column template and all affected cell positions.
   * Hidden departments collapse to 0px so they occupy no visible space.
   *
   * @returns {void}
   */
  function _applyColumnLayout() {
    if (!_gridEl) return;

    // Recompute startCol/endCol — crew cols start at 2 or 3 depending on meeting col
    const crewOffset = _hasMeetings ? 3 : 2;
    let cursor = crewOffset;
    for (const meta of _deptMeta) {
      meta.startCol = cursor;
      meta.endCol = cursor + meta.subCols.length;
      cursor = meta.endCol;
    }

    // Rebuild column template (hidden cols collapse to 0px)
    const cols = ["60px"];
    if (_hasMeetings) cols.push(_meetingHidden ? "0px" : "140px");
    const colMin =
      getComputedStyle(_gridEl).getPropertyValue("--sched-col-min").trim() ||
      "120px";
    for (const { deptKey, subCols } of _deptMeta) {
      const hidden = _hiddenDepts.has(deptKey);
      cols.push(
        ...subCols.map(() => (hidden ? "0px" : `minmax(${colMin}, 1fr)`)),
      );
    }
    const isScrolled = _gridEl
      .closest(".scheduler-calendar-outer")
      ?.classList.contains("is-scrolled");
    cols.push(isScrolled ? "60px" : "0px");
    _gridEl.style.gridTemplateColumns = cols.join(" ");

    // Show/hide all meeting column elements together
    if (_hasMeetings) {
      const display = _meetingHidden ? "none" : "";
      _gridEl
        .querySelectorAll(
          ".sched-dept-header--meeting, .sched-loc-header--meeting, " +
          ".sched-shift-block--meeting, .sched-col-track--meeting",
        )
        .forEach((el) => { el.style.display = display; });
    }

    // Update every cell's gridColumn for each dept
    for (const { deptKey, subCols, startCol, endCol } of _deptMeta) {
      const hidden = _hiddenDepts.has(deptKey);

      // Dept header (row 1)
      const dh = _gridEl.querySelector(
        `.sched-dept-header[data-dept="${deptKey}"]`,
      );
      if (dh) {
        dh.style.gridColumn = `${startCol} / ${endCol}`;
        dh.style.display = hidden ? "none" : "";
      }

      // Location sub-headers (row 2)
      _gridEl
        .querySelectorAll(`.sched-loc-header[data-dept="${deptKey}"]`)
        .forEach((el, i) => {
          el.style.gridColumn = String(startCol + i);
          el.style.display = hidden ? "none" : "";
        });

      // Shift blocks
      _gridEl
        .querySelectorAll(`.sched-shift-block[data-department="${deptKey}"]`)
        .forEach((block) => {
          const subcol = block.dataset.subcol;
          block.style.gridColumn =
            subcol === "all"
              ? `${startCol} / ${endCol}`
              : String(startCol + Number(subcol));
          block.style.display = hidden ? "none" : "";
        });

      // Column tracks
      _gridEl
        .querySelectorAll(`.sched-col-track[data-dept="${deptKey}"]`)
        .forEach((track) => {
          track.style.gridColumn = String(
            startCol + Number(track.dataset.locIdx),
          );
          track.style.display = hidden ? "none" : "";
        });
    }
  }

  // ─────────────────────────────────────────────
  //  DOM helpers
  // ─────────────────────────────────────────────

  /**
   * Create a positioned shift block element with a shift-name header.
   * Dropzones are NOT appended here — call _appendDropzones() separately.
   *
   * @param {object} shift
   * @param {string} deptKey
   * @param {number} startRow
   * @param {number} endRow
   * @param {string} gridColumn
   * @returns {HTMLElement}
   */
  function _makeShiftBlockEl(shift, deptKey, startRow, endRow, gridColumn) {
    const block = document.createElement("div");
    block.classList.add("sched-shift-block");
    block.dataset.department = deptKey;
    block.dataset.shiftId = String(shift.id);
    // Crews this shift may overlap with (3.1.0, shift_double_booking).
    block.dataset.doubleBooking = (shift.double_booking || []).join(",");
    block.style.gridRow = `${startRow} / ${endRow}`;
    block.style.gridColumn = gridColumn;

    const header = document.createElement("div");
    header.classList.add("sched-shift-header");
    header.textContent = shift.shift_name;
    block.appendChild(header);

    const s = shift.schedule?.start_time;
    const e = shift.schedule?.end_time;
    if (s || e) {
      const time = document.createElement("div");
      time.classList.add("sched-shift-time");
      time.textContent = s && e ? `${s} – ${e}` : s || e;
      block.appendChild(time);
    }

    return block;
  }

  /**
   * Build and append a location's seats into a shift block (3.4.0): one
   * .sched-role-group per crew role, in the order the server sends them
   * (leads, assistants, then members), each with the role's Max seats.
   * Lead and assistant seats show the role's short label; member seats are
   * coloured required / ideal / extra by the role's Min / Target, and show
   * their short label only when the location has more than one member role.
   *
   * @param {HTMLElement} block
   * @param {Array<object>} roles        - The location's roles (getSchedulerData() SchedulerRoleSeats).
   * @param {number|null} assignmentId   - The schedule_assignments.id for persistence.
   * @param {number}      shiftStartMins - Shift start in minutes from midnight.
   * @param {number}      shiftEndMins   - Shift end in minutes from midnight.
   * @returns {void}
   */
  function _appendDropzones(
    block,
    roles,
    assignmentId,
    shiftStartMins,
    shiftEndMins,
  ) {
    const dzArea = document.createElement("div");
    dzArea.classList.add("sched-dropzone-area");

    const seated = (roles || []).filter((r) => r.max > 0);
    const memberRoles = seated.filter((r) => r.tier === "member").length;

    if (seated.length === 0 || assignmentId == null) {
      const hint = document.createElement("p");
      hint.classList.add("sched-no-slots-hint");
      hint.textContent = "No slots defined";
      dzArea.appendChild(hint);
    } else {
      for (const role of seated) {
        const group = document.createElement("div");
        group.classList.add("sched-role-group");
        group.dataset.roleId = String(role.id);
        const showLabel = role.tier !== "member" || memberRoles > 1;

        for (let i = 0; i < role.max; i++) {
          let dzClass;
          if (role.tier === "lead") dzClass = "dz-role-lead";
          else if (role.tier === "assistant") dzClass = "dz-role-assistant";
          else if (i < role.min) dzClass = "dz-required";
          else if (i < role.target) dzClass = "dz-ideal";
          else dzClass = "dz-extra";

          const dz = _makeDropzoneEl(
            role,
            dzClass,
            assignmentId,
            i,
            shiftStartMins,
            shiftEndMins,
            showLabel,
          );
          group.appendChild(dz);
          makeDroppable(dz, {}, { "droppable:drop": onDrop });
        }
        dzArea.appendChild(group);
      }
    }

    block.appendChild(dzArea);
  }

  /**
   * Create one seat (3.4.0): its role, requirement and position are kept in
   * data-role-* / data-req-* / data-slot-index (read back by
   * schedulerRoles.js roleOfDz()). The short label shown on the seat and on
   * the pill in it comes from the --role-label custom property; a role with
   * its own colour sets --role-color / --role-text. The tooltip names the
   * role, its duties and what it needs.
   *
   * @param {object}      role         - SchedulerRoleSeats from getSchedulerData().
   * @param {string}      dzClass      - CSS modifier class.
   * @param {number}      assignmentId - schedule_assignments.id of the location.
   * @param {number}      slotIndex    - 0-based seat number within the role.
   * @param {number|null} [shiftStartMins] - Shift start minutes (for conflict detection).
   * @param {number|null} [shiftEndMins]   - Shift end minutes (for conflict detection).
   * @param {boolean}     [showLabel]  - Show the role's short label on the seat.
   * @returns {HTMLElement}
   */
  function _makeDropzoneEl(
    role,
    dzClass,
    assignmentId,
    slotIndex,
    shiftStartMins,
    shiftEndMins,
    showLabel = false,
  ) {
    const dz = document.createElement("div");
    dz.classList.add("scheduler-dropzone", dzClass, `dz-tier-${role.tier}`);
    dz.dataset.assignmentId = String(assignmentId);
    dz.dataset.roleId = String(role.id);
    dz.dataset.roleName = role.name || "";
    dz.dataset.roleShort = role.shortLabel || "";
    dz.dataset.roleTier = role.tier;
    dz.dataset.slotIndex = String(slotIndex);
    if (role.requirement) {
      dz.dataset.reqKind = role.requirement.kind;
      if (role.requirement.permissionKey) dz.dataset.reqKey = role.requirement.permissionKey;
      if (role.requirement.positionId) dz.dataset.reqPositionId = String(role.requirement.positionId);
      dz.dataset.reqLabel = role.requirement.label || role.requirement.positionName || "";
    }
    if (shiftStartMins != null)
      dz.dataset.shiftStartMins = String(shiftStartMins);
    if (shiftEndMins != null) dz.dataset.shiftEndMins = String(shiftEndMins);

    dz.style.setProperty("--role-label", JSON.stringify(role.shortLabel || role.name || ""));
    if (showLabel) dz.classList.add("dz-labelled");
    if (role.color) {
      dz.dataset.roleColor = role.color;
      dz.style.setProperty("--role-color", role.color);
      dz.style.setProperty("--role-text", window.CrewColors?.textFor(role.color) || "#000");
    }

    const tip = [role.name];
    if (role.duties) tip.push(role.duties);
    if (role.requirement) tip.push(`Needs: ${dz.dataset.reqLabel}`);
    dz.title = tip.filter(Boolean).join(" — ");
    return dz;
  }

  // ─────────────────────────────────────────────
  //  Pool pill assignment badge
  // ─────────────────────────────────────────────

  /**
   * Add or update a small badge on a pool pill showing how many shifts
   * the volunteer is currently assigned to. Removes the badge when count
   * reaches zero. The badge is hidden by CSS when the pill is inside a DZ.
   *
   * @param {number} volunteerId
   * @returns {void}
   */
  function _updatePillBadge(volunteerId) {
    const pill = document.querySelector(
      `#name-pool .name-pill[data-id="${volunteerId}"]`,
    );
    if (!pill) return;
    const count = assignmentCount(volunteerId);
    let badge = pill.querySelector(".pill-assign-badge");
    if (count === 0) {
      badge?.remove();
    } else {
      if (!badge) {
        badge = document.createElement("span");
        badge.classList.add("pill-assign-badge");
        pill.appendChild(badge);
      }
      badge.textContent = `${count}\u00d7`;
      badge.title = `Assigned to ${count} shift${count !== 1 ? "s" : ""} today`;
    }
  }

  function _recheckConflictBadges(volId) {
    const pills = document.querySelectorAll(
      `.scheduler-calendar .name-pill[data-id="${volId}"]`,
    );
    pills.forEach((pill) => {
      const dz = pill.parentElement;
      if (!dz?.classList.contains("scheduler-dropzone")) return;
      const dzStart = Number(dz.dataset.shiftStartMins);
      const dzEnd = Number(dz.dataset.shiftEndMins);
      if (!dzStart || !dzEnd) return;

      pill.querySelector(".pill-badge-row")?.remove();
      delete pill.dataset.conflictCount;

      const conflicts = getConflicts(volId, dzStart, dzEnd, dz);
      // Overlaps the shifts allow (3.1.0, overlapAllowed()) get their own
      // "double booked" badge — still a callout, because it reduces manpower
      // on both shifts — and disallowed ones the ⚠ conflict badge.
      const shiftConflicts = conflicts.filter(
        (c) => c.dzEl !== null && !overlapAllowed(dz, c.dzEl),
      );
      const doubleBookings = conflicts.filter(
        (c) => c.dzEl !== null && overlapAllowed(dz, c.dzEl),
      );
      const blackoutConflicts = conflicts.filter((c) => c.dzEl === null);

      if (shiftConflicts.length > 0) {
        pill.dataset.conflictCount = String(shiftConflicts.length);
        _applyConflictBadge(pill, _generateConflictNote(shiftConflicts));
      }
      if (doubleBookings.length > 0) {
        _applyDoubleBookedBadge(
          pill,
          "Double booked (allowed) — " +
            _generateConflictNote(doubleBookings).replace(/Overlap: /g, "also ") +
            ". Affects manpower on both shifts.",
        );
      }
      if (blackoutConflicts.length > 0) {
        const noteTitle = blackoutConflicts
          .map((c) => {
            const t = `${_fmtConflictTime(c.shiftStart)}–${_fmtConflictTime(c.shiftEnd)}`;
            return c.reason
              ? `Unavailable ${t} — ${c.reason}`
              : `Unavailable ${t}`;
          })
          .join("; ");
        _applyNoteBadge(pill, noteTitle);
      } else {
        // No live blackout conflicts — clear stale blackout data so the
        // badge does not reappear from a deleted blackout's saved note.
        delete pill.dataset.blackoutNote;
      }

      // Fallback: no live conflicts but pill has a stored DB note.
      // Only re-apply shift-conflict portions — blackout portions are
      // stale if the blackout was deleted.
      if (conflicts.length === 0) {
        const savedNote = pill.dataset.conflictNote || "";
        if (savedNote) {
          const shiftParts = savedNote
            .split("; ")
            .filter((p) => !p.startsWith("Unavailable"));
          if (shiftParts.length > 0) {
            _applyConflictBadge(pill, shiftParts.join("; "));
          }
        }
      }
    });
    // Back-to-back, stays-on and long-stretch badges (3.12.0) share the
    // badge row, so they are redrawn after it.
    applyChainBadges(volId);
  }

  // ─────────────────────────────────────────────
  //  Day assignments loader
  // ─────────────────────────────────────────────

  /**
   * Fetch any previously saved slot assignments for the given day from the
   * DB and silently pre-populate the grid dropzones. No history is recorded
   * and no API calls are made (the data already exists in the DB).
   *
   * @param {number} dayId
   * @returns {Promise<void>}
   */
  /**
   * Fetch all blackout windows for the given day and register them in the
   * conflict tracker as phantom assignments (dzEl = null). This prevents the
   * scheduler from dropping a volunteer into a slot that overlaps their blackout.
   *
   * @param {number} dayId
   * @returns {Promise<void>}
   */
  async function _loadDayBlackouts(dayId) {
    try {
      const res = await fetch(`/api/scheduler/blackouts/${dayId}`);
      const data = await res.json();
      if (!data.success || !data.blackouts?.length) return;
      for (const bk of data.blackouts) {
        trackAssign(
          bk.volunteer_id,
          bk.start_mins,
          bk.end_mins,
          null,
          bk.reason || null,
        );
      }
    } catch (err) {
      console.error("[scheduler] _loadDayBlackouts error:", err);
    }
  }

  async function _loadDayAssignments(dayId) {
    try {
      const res = await fetch(`/api/scheduler/slots/${dayId}`);
      const data = await res.json();
      if (!data.success || !data.assignments?.length) return;

      const loadedVolIds = new Set();

      for (const a of data.assignments) {
        // Seats by role (3.4.0).
        const dz = _gridEl?.querySelector(
          `.scheduler-dropzone[data-assignment-id="${a.schedule_assignment_id}"][data-role-id="${a.role_id}"][data-slot-index="${a.slot_index}"]`,
        );
        if (!dz) {
          console.warn(
            `[scheduler] _loadDayAssignments: no DZ found for assignment_id=${a.schedule_assignment_id} role_id=${a.role_id} slot_index=${a.slot_index}`,
          );
          continue;
        }

        const pill = document.querySelector(
          `#name-pool .name-pill[data-id="${a.volunteer_id}"]`,
        );
        if (!pill) {
          console.warn(
            `[scheduler] _loadDayAssignments: no pool pill for volunteer_id=${a.volunteer_id} (${a.firstName} ${a.lastName}) — not in active roster?`,
          );
          continue;
        }

        silentlyPlacePill(pill, dz, a.id, a.note || null, a.duty || null);
        loadedVolIds.add(a.volunteer_id);
      }

      // After all pills are placed and tracked, recheck every loaded volunteer.
      // This ensures the first-placed pill also gets a badge when a later-placed
      // pill creates a bidirectional conflict.
      for (const volId of loadedVolIds) {
        _recheckConflictBadges(volId);
      }

      // Sort every restored role's seats alphabetically by volunteer name,
      // matching the order applied on interactive drops (3.4.0: per role).
      if (_gridEl) {
        for (const group of _gridEl.querySelectorAll(".sched-role-group")) {
          const firstDz = group.querySelector(".scheduler-dropzone");
          if (firstDz) sortDzAreaByName(firstDz);
        }
      }

      _updatePoolCount();
      _applyVolunteerFilters(); // Apply once after all assignments are loaded

      // Fetch attendance and apply check-in badges. Dispatch the result so
      // scheduler.js can set up the smart attendance poller.
      const attendanceData = await refreshAttendanceBadges();
      document.dispatchEvent(
        new CustomEvent("scheduler:attendanceReady", {
          detail: {
            dayId,
            conventionDate: attendanceData?.conventionDate ?? null,
          },
        }),
      );
    } catch (err) {
      console.error("[scheduler] _loadDayAssignments error:", err);
    }
  }
  // Re-check and update conflict badges on all DZ pills for a volunteer.
  // Fired when a blackout is added or removed via the panel.
  // Hide a crew column from its header's right-click menu (3.6.0), the same
  // as clicking its button in the column bar.
  document.addEventListener("scheduler:hideCrew", (e) => {
    const { deptKey } = e.detail || {};
    const btn = deptKey
      ? document.querySelector(`.sched-dept-toggle[data-dept="${deptKey}"]`)
      : null;
    if (btn && !_hiddenDepts.has(deptKey)) _toggleDeptVisibility(deptKey, btn);
  });

  document.addEventListener("scheduler:blackoutChanged", (e) => {
    const { volId } = e.detail || {};
    if (volId) _recheckConflictBadges(Number(volId));
  });
  await _loadVolunteers();
  initContextMenu();
}
