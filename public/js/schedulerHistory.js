/**
 * @file schedulerHistory.js
 * @description Undo/redo command stack and API persistence for the
 * drag-and-drop scheduler.
 *
 * Handles all saves and deletes for shift_slot_assignments, maintains
 * an undo/redo stack, and exposes helpers to move pills between
 * dropzones and the volunteer pool without triggering new history entries.
 *
 * Depends on:
 *  - schedulerDraggable.js (makeDraggable, unbindDraggable,
 *                           onDragStart, onDragStop)
 */

import {
  makeDraggable,
  unbindDraggable,
  onDragStart,
  onDragStop,
} from "./schedulerDraggable.js";
import { seatName, setPillDuty } from "./schedulerRoles.js";

// ─────────────────────────────────────────────
//  Module state
// ─────────────────────────────────────────────

/**
 * @typedef {{ type: 'assign'|'unassign', volunteerId: number, dz: HTMLElement,
 *             dbId: number, note?: string|null, duty?: string|null }} HistoryCmd
 * `duty` (3.4.0): the seat's duty, put back when the entry is redone/undone.
 */

/**
 * A group action (3.13.0, multi-select): its commands in the order they
 * happened. Undo reverses them last-first, Redo replays them in order — one
 * step either way.
 *
 * @typedef {{ type: 'batch', label: string, cmds: HistoryCmd[] }} HistoryBatch
 */

/** @type {Array<HistoryCmd|HistoryBatch>} */
let _undoStack = [];

/** @type {Array<HistoryCmd|HistoryBatch>} */
let _redoStack = [];

/** The group action being recorded, if any (3.13.0). @type {HistoryBatch|null} */
let _openBatch = null;

/** @type {HTMLButtonElement|null} */
let _undoBtn = null;

/** @type {HTMLButtonElement|null} */
let _redoBtn = null;

/** Convention day currently loaded — required when re-saving during undo/redo. @type {number|null} */
let _currentDayId = null;

// ─────────────────────────────────────────────
//  Initialisation
// ─────────────────────────────────────────────

/**
 * Wire the undo/redo buttons and reset stale history from a previous day.
 * Call each time a new day banner is rendered.
 *
 * @param {HTMLButtonElement} undoEl
 * @param {HTMLButtonElement} redoEl
 * @returns {void}
 */
export function initHistoryButtons(undoEl, redoEl) {
  _undoBtn = undoEl;
  _redoBtn = redoEl;
  _undoBtn.addEventListener("click", undo);
  _redoBtn.addEventListener("click", redo);
  _syncButtons();
}

/**
 * Set the active convention day ID used when saving new assignments.
 * Also clears the undo/redo history for the previous day.
 *
 * @param {number|null} dayId
 * @returns {void}
 */
export function setCurrentDay(dayId) {
  _currentDayId = dayId;
  clearHistory();
}

/**
 * Discard all undo/redo history. Call whenever the current day changes.
 *
 * @returns {void}
 */
export function clearHistory() {
  _undoStack = [];
  _redoStack = [];
  _openBatch = null;
  _syncButtons();
}

/**
 * Start recording a group action (3.13.0): every assign and unassign
 * recorded until endBatch() becomes one undo step.
 *
 * @param {string} label  e.g. "Place 4 people"
 * @returns {void}
 */
export function beginBatch(label) {
  _openBatch = { type: "batch", label, cmds: [] };
}

/**
 * Finish the group action started with beginBatch(): its commands go on the
 * undo stack as one step (nothing when none were recorded).
 *
 * @returns {void}
 */
export function endBatch() {
  const batch = _openBatch;
  _openBatch = null;
  if (!batch || batch.cmds.length === 0) return;
  _redoStack = [];
  _undoStack.push(batch.cmds.length === 1 ? batch.cmds[0] : batch);
  _syncButtons();
}

/**
 * Record one command: into the open group action, or as its own undo step.
 *
 * @param {HistoryCmd} cmd
 * @returns {void}
 */
function _record(cmd) {
  _redoStack = [];
  if (_openBatch) {
    _openBatch.cmds.push(cmd);
    return;
  }
  _undoStack.push(cmd);
  _syncButtons();
}

// ─────────────────────────────────────────────
//  Public record helpers
// ─────────────────────────────────────────────

/**
 * Persist a new slot assignment to the DB and push an undo entry.
 * The pill must already be in the dropzone before this is called.
 *
 * The server can refuse the slot (3.1.0, TODO #11): it no longer exists,
 * someone is already in it, or the person is already on that location.
 * Then nothing is recorded, a `scheduler:slotRefused` event carries the
 * reason, and the caller takes the pill back off the grid.
 *
 * `addToCrew` (3.3.0): also put them on the shift's crew (the crew box's
 * "Add to crew"; the server honours it only with crews.assign). Undo of
 * this entry removes the seat only — they stay on the crew.
 *
 * Seats are crew roles (3.4.0): the seat is the drop zone's data-role-id +
 * data-slot-index. `upgradePositionId` (the role box's Upgrade) first gives
 * the person that position (positions.assign); undo removes the seat only —
 * they keep the position. The pill's duty (data-duty) is saved with it, so
 * a move keeps it.
 *
 * @param {HTMLElement} pill
 * @param {HTMLElement} dz
 * @param {string|null} [note]
 * @param {{ addToCrew?: boolean, upgradePositionId?: number|null }} [options]
 * @returns {Promise<{ ok: boolean, addedToCrew?: boolean, reason?: string|null, message?: string }>}
 */
export async function recordAssign(pill, dz, note = null, { addToCrew = false, upgradePositionId = null } = {}) {
  const volunteerId  = Number(pill.dataset.id);
  const assignmentId = Number(dz.dataset.assignmentId);
  const roleId       = Number(dz.dataset.roleId);
  const slotIndex    = Number(dz.dataset.slotIndex);
  const duty         = pill.dataset.duty || null;

  if (!assignmentId || !volunteerId || !roleId || isNaN(slotIndex)) {
    return { ok: false, reason: null, message: "That slot could not be saved." };
  }

  try {
    const saved = await _apiSave({
      schedule_assignment_id: assignmentId,
      convention_day_id:      _currentDayId,
      volunteer_id:           volunteerId,
      role_id:                roleId,
      slot_index:             slotIndex,
      note,
      duty,
      ...(addToCrew ? { addToCrew: true } : {}),
      ...(upgradePositionId ? { upgradePositionId } : {}),
    });
    const id = saved.id;
    dz.dataset.slotDbId = String(id);
    _record({ type: 'assign', volunteerId, dz, dbId: id, note, duty });
    return { ok: true, addedToCrew: saved.addedToCrew };
  } catch (err) {
    console.error('[scheduler] recordAssign error:', err);
    const message = err instanceof Error ? err.message : String(err);
    _announceRefusal(volunteerId, message);
    return { ok: false, reason: /** @type {any} */ (err)?.reason ?? null, message };
  }
}

/**
 * Delete a slot assignment from the DB and push an undo entry.
 * The pill must already be back in the pool before this is called.
 *
 * @param {HTMLElement} pill
 * @param {HTMLElement} fromDz - The dropzone the pill was removed from.
 * @returns {Promise<void>}
 */
export async function recordUnassign(pill, fromDz) {
  const dbId = Number(fromDz.dataset.slotDbId);
  if (!dbId) return;

  delete fromDz.dataset.slotDbId;

  try {
    await _apiDelete(dbId);
    _record({
      type: "unassign",
      volunteerId: Number(pill.dataset.id),
      dz: fromDz,
      dbId,
      duty: pill.dataset.duty || null,
    });
  } catch (err) {
    console.error("[scheduler] recordUnassign error:", err);
  }
}

/**
 * Place a pill in a dropzone without recording any history or calling the API.
 * Used when loading existing assignments from the DB on day change.
 *
 * @param {HTMLElement} pill
 * @param {HTMLElement} dz
 * @param {number}      dbId - The existing shift_slot_assignments.id.
 * @param {string|null} [note]
 * @param {string|null} [duty] - The seat's duty (3.4.0).
 * @returns {void}
 */
export function silentlyPlacePill(pill, dz, dbId, note = null, duty = null) {
  _movePillToDz(pill, dz, note, duty);
  dz.dataset.slotDbId = String(dbId);
}

// ─────────────────────────────────────────────
//  Undo / Redo
// ─────────────────────────────────────────────

/**
 * Undo the most recent assignment, unassignment or group action (3.13.0:
 * a group is undone last-first in one step; if one of its commands fails,
 * the ones already undone go to Redo and the rest stay on Undo).
 *
 * @returns {Promise<void>}
 */
export async function undo() {
  const entry = _undoStack.pop();
  if (!entry) return;

  if (entry.type === "batch") {
    const done = [];
    for (let i = entry.cmds.length - 1; i >= 0; i--) {
      if (!(await _undoCmd(entry.cmds[i]))) {
        const left = entry.cmds.slice(0, i + 1);
        _undoStack.push({ ...entry, cmds: left });
        break;
      }
      done.unshift(entry.cmds[i]);
    }
    if (done.length) _redoStack.push({ ...entry, cmds: done });
  } else if (await _undoCmd(entry)) {
    _redoStack.push(entry);
  } else {
    _undoStack.push(entry);
  }
  _syncButtons();
}

/**
 * Re-apply the most recently undone entry (a group in its original order).
 *
 * @returns {Promise<void>}
 */
export async function redo() {
  const entry = _redoStack.pop();
  if (!entry) return;

  if (entry.type === "batch") {
    const done = [];
    for (let i = 0; i < entry.cmds.length; i++) {
      if (!(await _redoCmd(entry.cmds[i]))) {
        _redoStack.push({ ...entry, cmds: entry.cmds.slice(i) });
        break;
      }
      done.push(entry.cmds[i]);
    }
    if (done.length) _undoStack.push({ ...entry, cmds: done });
  } else if (await _redoCmd(entry)) {
    _undoStack.push(entry);
  } else {
    _redoStack.push(entry);
  }
  _syncButtons();
}

/**
 * Reverse one command on the page and in the database.
 *
 * @param {HistoryCmd} cmd
 * @returns {Promise<boolean>} False when the server refused.
 */
async function _undoCmd(cmd) {
  if (cmd.type === "assign") {
    try {
      await _apiDelete(cmd.dbId);
    } catch (err) {
      console.error("[scheduler] undo assign error:", err);
      return false;
    }
    const pill = cmd.dz.querySelector(".name-pill");
    if (pill) _movePillToPool(pill);
    delete cmd.dz.dataset.slotDbId;
    return true;
  }
  return _saveCmdSeat(cmd, "undo unassign");
}

/**
 * Apply one command again on the page and in the database.
 *
 * @param {HistoryCmd} cmd
 * @returns {Promise<boolean>} False when the server refused.
 */
async function _redoCmd(cmd) {
  if (cmd.type === "assign") return _saveCmdSeat(cmd, "redo assign");
  try {
    await _apiDelete(cmd.dbId);
  } catch (err) {
    console.error("[scheduler] redo unassign error:", err);
    return false;
  }
  const pill = cmd.dz.querySelector(".name-pill");
  if (pill) _movePillToPool(pill);
  delete cmd.dz.dataset.slotDbId;
  return true;
}

/**
 * Save the command's person into its seat again and draw them there.
 *
 * @param {HistoryCmd} cmd
 * @param {string} what  For the console message.
 * @returns {Promise<boolean>} False when the server refused (the reason is announced).
 */
async function _saveCmdSeat(cmd, what) {
  const pill = document.querySelector(
    `#name-pool .name-pill[data-id="${cmd.volunteerId}"]`,
  );
  if (!pill) return true;
  try {
    const { id: newId } = await _apiSave({
      schedule_assignment_id: Number(cmd.dz.dataset.assignmentId),
      convention_day_id: _currentDayId,
      volunteer_id: cmd.volunteerId,
      role_id: Number(cmd.dz.dataset.roleId),
      slot_index: Number(cmd.dz.dataset.slotIndex),
      duty: cmd.duty || null,
    });
    cmd.dbId = newId;
    cmd.dz.dataset.slotDbId = String(newId);
    _movePillToDz(pill, cmd.dz, null, cmd.duty || null);
    return true;
  } catch (err) {
    console.error(`[scheduler] ${what} error:`, err);
    _announceRefusal(cmd.volunteerId, err instanceof Error ? err.message : String(err));
    return false;
  }
}

// ─────────────────────────────────────────────
//  DOM pill helpers
// ─────────────────────────────────────────────

/**
 * Move a pill into a dropzone, rebinding it as a draggable.
 *
 * @param {HTMLElement} poolPill
 * @param {HTMLElement} dz
 * @param {string|null} [note]
 * @param {string|null} [duty] - The seat's duty (3.4.0).
 * @returns {void}
 */
function _movePillToDz(poolPill, dz, note = null, duty = null) {
  // Pool pill stays in pool — clone goes into the dropzone
  const clone = _clonePillForDz(poolPill);
  if (note) clone.dataset.conflictNote = note;
  setPillDuty(clone, duty);
  _resetPillTransform(clone);
  dz.appendChild(clone);
  makeDraggable(
    clone,
    {
      revert: "invalid",
      distance: 5,
      helper: "clone",
      appendTo: "body",
      cursorAt: { left: 20, top: 15 },
    },
    { "drag:start": onDragStart, "drag:stop": onDragStop },
  );
  document.dispatchEvent(
    new CustomEvent('scheduler:slotAssigned', {
      detail: { pill: clone, dz, record: false, note },
    }),
  );
}

/**
 * Move a pill back to the volunteer pool, rebinding it as a draggable.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _movePillToPool(slotPill) {
  // Capture the DZ before removing from DOM
  const fromDz = slotPill.parentElement?.classList.contains('scheduler-dropzone')
      ? slotPill.parentElement
      : null;
  // Slot pill is a clone — just remove it; original pool pill is still in pool
  unbindDraggable(slotPill);
  slotPill.remove();
  document.dispatchEvent(
    new CustomEvent("scheduler:slotUnassigned", {
      detail: { pill: slotPill, fromDz, record: false },
    }),
  );
}

// ─────────────────────────────────────────────
//  API helpers
// ─────────────────────────────────────────────

/**
 * POST /api/scheduler/slots — persist a slot assignment.
 *
 * @param {object} data
 * @returns {Promise<{ id: number, addedToCrew: boolean }>} The new row id,
 *          and whether the person was added to the shift's crew (3.3.0).
 */
async function _apiSave(data) {
  const res = await fetch('/api/scheduler/slots', {
    method:  'POST',
    headers: {
      'Content-Type': 'application/json',
      'csrf-token':   _getCsrf(),
    },
    body: JSON.stringify(data),  // note is included when present in data
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success) {
    // 409 carries `reason` (see SLOT_REFUSAL_MESSAGES in lib/dbSync.js).
    throw Object.assign(new Error(json.error || "Save failed"), { reason: json.reason ?? null, detail: json });
  }
  return { id: json.id, addedToCrew: !!json.addedToCrew };
}

/**
 * Tell the page a slot save failed, so it can show why (3.1.0, TODO #11).
 * schedulerDomActions.js listens for `scheduler:slotRefused`.
 *
 * @param {number} volunteerId
 * @param {string} message
 * @returns {void}
 */
function _announceRefusal(volunteerId, message) {
  document.dispatchEvent(new CustomEvent("scheduler:slotRefused", {
    detail: { volunteerId, message },
  }));
}

/**
 * DELETE /api/scheduler/slots/:id — remove a slot assignment.
 *
 * @param {number} id
 * @returns {Promise<void>}
 */
async function _apiDelete(id) {
  const res = await fetch(`/api/scheduler/slots/${id}`, {
    method: "DELETE",
    headers: { "csrf-token": _getCsrf() },
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || "Delete failed");
}

/**
 * Read the CSRF token from the page meta tag.
 *
 * @returns {string}
 */
function _getCsrf() {
  return document.querySelector('meta[name="csrf-token"]')?.content || "";
}

/**
 * Clear agnostic-draggable position overrides from a pill after a move.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _resetPillTransform(pill) {
  pill.style.position = "";
  pill.style.left = "";
  pill.style.top = "";
  pill.style.transform = "";
  pill.style.width = "";
}

/**
 * Clone a pool pill for placement in a dropzone.
 * Removes the in-pool class and any badge so the slot copy starts clean.
 *
 * @param {HTMLElement} poolPill
 * @returns {HTMLElement}
 */
function _clonePillForDz(poolPill) {
  const clone = poolPill.cloneNode(true);
  clone.classList.remove('in-pool');
  clone.classList.remove('pill-selected'); // 3.13.0: a selection stays on the pool pill
  clone.removeAttribute('aria-selected');
  clone.style.display = ''; // Clear any filter-applied display from pool pill
  clone.querySelector('.pill-assign-badge')?.remove();
  // Seat form of the name (3.4.0): "Last, F."
  const nameEl = clone.querySelector('.pill-name');
  if (nameEl) nameEl.textContent = seatName(clone);
  return clone;
}

// ─────────────────────────────────────────────
//  Button state
// ─────────────────────────────────────────────

/**
 * Enable or disable the undo/redo buttons to reflect stack state.
 *
 * @returns {void}
 */
function _syncButtons() {
  if (_undoBtn) _undoBtn.disabled = _undoStack.length === 0;
  if (_redoBtn) _redoBtn.disabled = _redoStack.length === 0;
}
