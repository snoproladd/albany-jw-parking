/**
 * @file schedulerDraggable.js
 * @description Drag-and-drop wrapper for the volunteer scheduler.
 * Wraps the agnostic-draggable UMD library (window.agnosticDraggable),
 * manages draggable name pills and droppable shift slots, and enforces
 * the empty-seat drop guard.
 *
 * Seats are crew roles (3.4.0, schedulerRoles.js). Whether someone meets a
 * role's requirement is no longer checked here: the drop lands and the
 * scheduler:slotAssigned handler opens the role box (Return to Pool,
 * Upgrade, or a lower seat). A drop on a taken seat goes to the next empty
 * seat of the same role.
 *
 * Aiming (3.5.0): a seat takes the drop when the mouse pointer is over it
 * (tolerance 'pointer'; the library's default 'intersect' went by the
 * centre of the dragged name, which is held by its left edge and is wider
 * than a seat, so small seats were easy to miss). The seat under the pointer
 * lights up (the library's .ui-droppable-hover, styled in scheduler.css);
 * over a taken seat, the empty seat the name will be routed to lights up
 * instead (.drop-target-routed).
 *
 * Compact drag (3.5.0): over the grid area (#schedulerMain) the dragged name
 * shrinks to a seat-sized chip with the person's initials, centred on the
 * pointer, with the full name in a small label under it, so it no longer
 * covers the seats being aimed at. Over the pool it is the full card again.
 *
 * Depends on agnostic-draggable.js being loaded as a UMD script before
 * this module executes (i.e. before scheduler.js is imported).
 */

import { findEmptySeatOfRole, seatName } from "./schedulerRoles.js";

const { Draggable, Droppable } = window.agnosticDraggable;




// ─────────────────────────────────────────────
//  Module state
// ─────────────────────────────────────────────

/** Prevents double-binding the same element as a draggable. @type {WeakSet<Element>} */
const boundDraggables = new WeakSet();

/** Prevents double-binding the same element as a droppable. @type {WeakSet<Element>} */
const boundDroppables = new WeakSet();

/**
 * Volunteer roster used by drop guards. Populated via setVolunteers()
 * once /api/scheduler/volunteers resolves.
 * @type {Array<object>}
 */
let volunteers = [];

/**
 * Group drag (3.13.0, schedulerSelection.js): set with setGroupDragHandlers().
 * `isGroup(pill)` — the pill is part of a selection of more than one;
 * `onSeat(pill, dz)` — the group was dropped on a seat;
 * `onPool(pill)` — the group was dropped on the pool.
 * @type {{ isGroup: (pill: Element) => boolean, count: () => number,
 *          onSeat: (pill: Element, dz: Element) => void,
 *          onPool: (pill: Element) => void }|null}
 */
let _group = null;

/**
 * Let schedulerSelection.js take over drags of a selected group (3.13.0).
 *
 * @param {{ isGroup: (pill: Element) => boolean, count: () => number,
 *           onSeat: (pill: Element, dz: Element) => void,
 *           onPool: (pill: Element) => void }} handlers
 * @returns {void}
 */
export function setGroupDragHandlers(handlers) {
  _group = handlers;
}

// ─────────────────────────────────────────────
//  Public API
// ─────────────────────────────────────────────

/**
 * Store the volunteer roster for use by drop guards.
 * Must be called after /api/scheduler/volunteers resolves.
 *
 * @param {Array<object>} data
 * @returns {void}
 */
export function setVolunteers(data) {
  volunteers = Array.isArray(data) ? data : [];
}

/**
 * Whether the Scheduler shows a closed year (3.18.0, body data-read-only):
 * nothing is draggable and nothing accepts a drop.
 *
 * @returns {boolean}
 */
function isReadOnly() {
  return document.body.dataset.readOnly === "true";
}

/**
 * Bind Draggable behaviour to an element. No-ops if already bound or null,
 * or on a closed year (3.18.0).
 *
 * @param {Element} el
 * @param {object} [options]
 * @param {object} [handlers]
 * @returns {object|undefined}
 */
export function makeDraggable(
  el,
  options = { revert: "invalid", distance: 5 },
  handlers = {},
) {
  if (!el || boundDraggables.has(el) || isReadOnly()) return;
  boundDraggables.add(el);
  return new Draggable(el, options, handlers);
}

/**
 * Bind Droppable behaviour to an element. Merges in the canDrop guard so
 * all drop zones automatically enforce role and department eligibility.
 * No-ops if already bound or null.
 *
 * @param {Element} el
 * @param {object} [options]
 * @param {object} [handlers]
 * @returns {object|undefined}
 */
export function makeDroppable(el, options = {}, handlers = {}) {
  if (!el || boundDroppables.has(el) || isReadOnly()) return;
  boundDroppables.add(el);

  const mergedOptions = {
    tolerance: "pointer",
    ...options,
    accept: (draggable) => canDrop(draggable, el),
  };

  const mergedHandlers = { ...handlers };
  if (el.classList.contains("scheduler-dropzone")) {
    mergedHandlers["droppable:over"] = (event) => {
      _clearRouted();
      const target = _resolveDropTarget(event.draggable.element, el);
      if (target !== el) target.classList.add("drop-target-routed");
      handlers["droppable:over"]?.(event);
    };
    mergedHandlers["droppable:out"] = (event) => {
      _clearRouted();
      handlers["droppable:out"]?.(event);
    };
  }

  return new Droppable(el, mergedOptions, mergedHandlers);
}

/**
 * Remove the "will land here" mark from any routed seat.
 *
 * @returns {void}
 */
function _clearRouted() {
  document.querySelectorAll(".drop-target-routed").forEach((dz) => {
    dz.classList.remove("drop-target-routed");
  });
}

/**
 * Remove the draggable binding record for an element so it can be
 * rebound after a drop moves it to a new DOM parent.
 *
 * @param {Element} el
 * @returns {void}
 */
export function unbindDraggable(el) {
  boundDraggables.delete(el);
}

/**
 * Initialise all name pills currently inside #name-pool as draggables
 * and bind #name-pool itself as a return-to-pool droppable.
 * Called after the volunteer pool has been rendered into the DOM.
 *
 * @returns {void}
 */
export function initPoolPills() {
  document.querySelectorAll("#name-pool .name-pill").forEach((pill) => {
    makeDraggable(
      pill,
      {
        revert: "invalid",
        distance: 5,
        helper: "clone",
        appendTo: "body",
        cursorAt: { left: 20, top: 15 },
      },
      {
        "drag:start": onDragStart,
        "drag:stop": onDragStop,
      },
    );
  });

  makeDroppable(
    document.getElementById("name-pool"),
    {},
    { "droppable:drop": onReturnToPool },
  );
}

// ─────────────────────────────────────────────
//  Drag event handlers
// ─────────────────────────────────────────────

/**
 * Fired when a drag begins. Sizes the clone helper to match the pill
 * and applies the dragging visual state.
 *
 * @param {object} event - agnostic-draggable drag:start event.
 * @returns {void}
 */
export function onDragStart(event) {
  const pill = event.source;
  const helper = event.helper;

  if (helper !== pill) {
    helper.style.width = `${pill.offsetWidth}px`;
    helper.classList.add("pill-drag-helper");
    helper.classList.remove("pill-selected");
    // A selected group (3.13.0): the helper says how many are coming.
    if (_group?.isGroup(pill)) {
      helper.classList.add("pill-drag-group");
      helper.dataset.groupCount = `${_group.count()} people`;
    }
    helper.dataset.initials = _initials(pill);
    helper.dataset.fullName = _fullName(pill);
    _startCompactTracking(helper);
  }

  pill.classList.add("pill-dragging");
}

/** The pointermove listener of the drag in progress, if any. @type {((e: PointerEvent) => void)|null} */
let _compactListener = null;

/**
 * Switch the drag helper between the full card and the compact initials
 * chip as the pointer enters and leaves the grid area.
 *
 * @param {HTMLElement} helper
 * @returns {void}
 */
function _startCompactTracking(helper) {
  _stopCompactTracking();
  const grid = document.getElementById("schedulerMain");
  if (!grid) return;
  /** Where the name was grabbed, from its top-left corner. @type {{x:number,y:number}|null} */
  let grab = null;
  let frame = 0;
  _compactListener = (e) => {
    const r = grid.getBoundingClientRect();
    const inside =
      e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    const x = e.clientX;
    const y = e.clientY;
    cancelAnimationFrame(frame);
    // After the library has moved the helper for this pointer position.
    frame = requestAnimationFrame(() => {
      // The library keeps the helper at the point where the name was
      // grabbed, which differs each drag (its cursorAt option isn't
      // supported). Measure it once, before the chip is drawn, and shift the
      // chip by it so the chip's centre sits on the pointer.
      if (!grab && !helper.classList.contains("is-compact")) {
        const h = helper.getBoundingClientRect();
        grab = { x: x - h.left, y: y - h.top };
        helper.style.setProperty("--chip-dx", `${Math.round(grab.x - COMPACT_CHIP_PX / 2)}px`);
        helper.style.setProperty("--chip-dy", `${Math.round(grab.y - COMPACT_CHIP_PX / 2)}px`);
      }
      helper.classList.toggle("is-compact", inside && !!grab);
    });
  };
  document.addEventListener("pointermove", _compactListener, { passive: true });
}

/** Size of the compact drag chip in px (matches .pill-drag-helper.is-compact). */
const COMPACT_CHIP_PX = 34;

/**
 * Stop switching the drag helper (drag ended).
 *
 * @returns {void}
 */
function _stopCompactTracking() {
  if (_compactListener) document.removeEventListener("pointermove", _compactListener);
  _compactListener = null;
}

/**
 * Initials for the compact drag chip: first and last name, suffix left out
 * ("Alan Page Jr." → "AP").
 *
 * @param {HTMLElement} pill
 * @returns {string}
 */
function _initials(pill) {
  const first = String(pill.dataset.firstName || "").trim();
  const last = String(pill.dataset.lastName || "").trim();
  const initials = `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
  return initials || "?";
}

/**
 * "First Last" for the label under the compact drag chip.
 *
 * @param {HTMLElement} pill
 * @returns {string}
 */
function _fullName(pill) {
  return [pill.dataset.firstName, pill.dataset.lastName]
    .map((n) => String(n || "").trim())
    .filter(Boolean)
    .join(" ");
}

/**
 * Fired when a drag ends regardless of outcome.
 *
 * @param {object} event - agnostic-draggable drag:stop event.
 * @returns {void}
 */
export function onDragStop(event) {
  event.source.classList.remove("pill-dragging");
  _clearRouted();
  _stopCompactTracking();
}

/**
 * Fired when a pill is accepted by a shift slot dropzone.
 * Moves the pill into the slot, clears library-applied inline styles,
 * then destroys and rebinds the draggable so it can be moved again.
 *
 * @param {object} event - agnostic-draggable droppable:drop event.
 * @returns {void}
 */
export function onDrop(event) {
  const pill = event.draggable.element;

  // A selected group (3.13.0): schedulerSelection.js places everyone.
  if (_group?.isGroup(pill)) {
    pill.classList.remove('pill-dragging');
    _resetPillTransform(pill);
    _group.onSeat(pill, event.droppable.element);
    return;
  }

  const dz   = _resolveDropTarget(pill, event.droppable.element);

  if (pill.classList.contains('in-pool')) {
    // ── Pool pill → DZ: leave original in pool, place a clone in the slot ──
    const clone = _clonePill(pill);
    dz.appendChild(clone);
    _resetPillTransform(clone);
    _sortDzAreaByName(dz);

    makeDraggable(
      clone,
      { revert: 'invalid', distance: 5, helper: 'clone', appendTo: 'body', cursorAt: { left: 20, top: 15 } },
      { 'drag:start': onDragStart, 'drag:stop': onDragStop },
    );

    document.dispatchEvent(new CustomEvent('scheduler:slotAssigned', {
      detail: { pill: clone, dz, record: true },
    }));
  } else {
    // ── Slot pill (clone) → different DZ: move the clone ─────────────
    const fromDz = pill.parentElement?.classList.contains('scheduler-dropzone')
      ? pill.parentElement : null;

    pill.classList.remove('pill-dragging');
    dz.appendChild(pill);
    _resetPillTransform(pill);
    _sortDzAreaByName(dz);
    if (fromDz) _sortDzAreaByName(fromDz);

    event.draggable.destroy();
    unbindDraggable(pill);

    makeDraggable(
      pill,
      { revert: 'invalid', distance: 5, helper: 'clone', appendTo: 'body', cursorAt: { left: 20, top: 15 } },
      { 'drag:start': onDragStart, 'drag:stop': onDragStop },
    );

    // Delay the DB delete until after the conflict modal resolves.
    // slotAssigned handler coordinates both unassign + assign in one
    // atomic sequence once the user makes a decision.
    if (fromDz) {
      document.dispatchEvent(new CustomEvent('scheduler:slotUnassigned', {
        detail: { pill, fromDz, record: false },
      }));
    }
    document.dispatchEvent(new CustomEvent('scheduler:slotAssigned', {
      detail: { pill, dz, record: true, fromDz: fromDz || null },
    }));
  }
}

/**
 * Fired when a pill is dropped back onto #name-pool.
 * Returns the pill to the pool and restores the in-pool visual state.
 *
 * @param {object} event - agnostic-draggable droppable:drop event.
 * @returns {void}
 */
export function onReturnToPool(event) {
  const pill = event.draggable.element;

  // A selected group of seated people (3.13.0): return them all.
  if (_group?.isGroup(pill) && !pill.classList.contains('in-pool')) {
    pill.classList.remove('pill-dragging');
    _resetPillTransform(pill);
    _group.onPool(pill);
    return;
  }

  if (pill.classList.contains('in-pool')) {
    // ── Pool pill dropped back on pool — just re-settle it ────────────
    pill.classList.remove('pill-dragging');
    _resetPillTransform(pill);
    event.draggable.destroy();
    unbindDraggable(pill);
    makeDraggable(
      pill,
      { revert: 'invalid', distance: 5, helper: 'clone', appendTo: 'body', cursorAt: { left: 20, top: 15 } },
      { 'drag:start': onDragStart, 'drag:stop': onDragStop },
    );
    return;
  }

  // ── Slot pill (clone) dropped on pool — remove the clone ─────────
  const fromDz = pill.parentElement?.classList.contains('scheduler-dropzone')
    ? pill.parentElement : null;

  event.draggable.destroy();
  unbindDraggable(pill);
  pill.remove();
  if (fromDz) _sortDzAreaByName(fromDz);

  document.dispatchEvent(new CustomEvent('scheduler:slotUnassigned', {
    detail: { pill, fromDz, record: fromDz !== null },
  }));
}

// ─────────────────────────────────────────────
//  Drop guards
// ─────────────────────────────────────────────

/**
 * Determine whether a dragged pill may be dropped on a given drop zone:
 * the seat (after _resolveDropTarget) must be empty.
 *
 * Role requirements (3.4.0) are not checked here; see the file comment.
 *
 * Crews (3.3.0): a shift of a crew the person isn't on is no longer
 * blocked silently here (that check missed Desk and never told anyone
 * why). The drop lands and the scheduler:slotAssigned handler opens the
 * crew box (Return to Pool, or Add to crew for people who can assign
 * crews); the server refuses the save otherwise.
 *
 * @param {Element} pill - The draggable source element.
 * @param {Element} dz   - The candidate droppable element.
 * @returns {boolean}
 */
function canDrop(pill, dz) {
  // A selected group (3.13.0) may land on any seat of a location that still
  // has an empty seat; schedulerSelection.js decides who goes where.
  if (_group?.isGroup(pill) && dz.classList.contains("scheduler-dropzone")) {
    const block = dz.closest(".sched-shift-block");
    return [...(block?.querySelectorAll(".scheduler-dropzone") || [])]
      .some((d) => !d.querySelector(".name-pill"));
  }

  const targetDz = _resolveDropTarget(pill, dz);

  // ── Occupied check — if redirect failed the target is still full ────────
  if (
    targetDz.classList.contains("scheduler-dropzone") &&
    targetDz.querySelector(".name-pill")
  )
    return false;

  // ── Shift conflicts (3.1.0) ─────────────────────────────────────────
  // Overlaps are no longer blocked silently here: the drop lands and the
  // scheduler:slotAssigned handler opens the conflict box, which offers
  // Place Anyway only when every overlap is allowed (double booking by
  // crew, overlapAllowed() in schedulerConflicts.js) and otherwise says why.

  return true;
}

// ─────────────────────────────────────────────
//  Auto-routing helpers
// ─────────────────────────────────────────────

/**
 * Determine the actual target DZ for a drop. Returns the hovered seat when
 * it is empty; when it is taken, the next empty seat of the same role at
 * that location (3.4.0, schedulerRoles.js findEmptySeatOfRole()), else the
 * hovered seat (canDrop then refuses it).
 *
 * @param {Element} pill - The dragged pill element.
 * @param {Element} dz   - The hovered droppable element.
 * @returns {Element}    The resolved target DZ.
 */
function _resolveDropTarget(pill, dz) {
  if (!dz.classList.contains("scheduler-dropzone")) return dz;
  if (!dz.querySelector(".name-pill")) return dz;
  return findEmptySeatOfRole(dz) || dz;
}

// ─────────────────────────────────────────────
//  Internal helpers
// ─────────────────────────────────────────────
/**
 * Show the seat form of the name on a DZ pill clone (3.4.0): "Last, F."
 * (with any suffix after the last name), from the pill's data attributes.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _abbreviatePillName(pill) {
  const nameEl = pill.querySelector('.pill-name');
  if (nameEl) nameEl.textContent = seatName(pill);
}
/**
 * Clear the inline position and transform styles that agnostic-draggable
 * applies during a drag so the pill renders naturally in its new parent.
 *
 * @param {Element} pill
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
 * Create a lightweight clone of a pool pill suitable for placing in a DZ.
 * Strips the in-pool class and any existing assignment badge so DZ pills
 * start clean.
 *
 * @param {HTMLElement} poolPill
 * @returns {HTMLElement}
 */
/**
 * Sort the seats of one role at a location (3.4.0: its .sched-role-group)
 * by the name of the person in them — last name then first name (the pool
 * order). Empty seats float to the bottom of the group. Roles never mix:
 * each role's seats stay in their own group, leads first.
 *
 * Relies on `dataset.sortOrder` being present on every DZ pill, propagated
 * through cloneNode(true) from the pool pill built in schedulerDomActions.js.
 *
 * @param {HTMLElement} dz - Any seat of the role group to sort.
 * @returns {void}
 */
function _sortDzAreaByName(dz) {
  const area = dz.closest('.sched-role-group');
  if (!area) return;

  const volDzs = [...area.querySelectorAll(':scope > .scheduler-dropzone')];
  if (volDzs.length < 2) return;

  const filled = volDzs.filter((d) => d.querySelector('.name-pill'));
  const empty  = volDzs.filter((d) => !d.querySelector('.name-pill'));

  filled.sort((a, b) => {
    const pa = a.querySelector('.name-pill');
    const pb = b.querySelector('.name-pill');
    return Number(pa?.dataset.sortOrder ?? 0) - Number(pb?.dataset.sortOrder ?? 0);
  });

  for (const d of [...filled, ...empty]) {
    area.appendChild(d);
  }
}

function _clonePill(poolPill) {
  const clone = poolPill.cloneNode(true);
  clone.classList.remove('in-pool');
  clone.classList.remove('pill-dragging');
  clone.classList.remove('pill-selected');
  clone.removeAttribute('aria-selected');
  clone.querySelector('.pill-assign-badge')?.remove();
  _abbreviatePillName(clone);
  return clone;
}

/**
 * Move a seated pill to another empty seat, as if it had been dragged there
 * (3.4.0, the context menu's Change role): the same events fire, so the
 * crew box, role box, conflict box and save all run as for a drop.
 *
 * @param {HTMLElement} pill - A pill in a seat (not a pool pill).
 * @param {HTMLElement} dz   - An empty seat.
 * @returns {void}
 */
export function movePillToSeat(pill, dz) {
  const fromDz = pill.parentElement?.classList.contains('scheduler-dropzone')
    ? pill.parentElement : null;
  if (!fromDz || dz.querySelector('.name-pill')) return;
  dz.appendChild(pill);
  _resetPillTransform(pill);
  _sortDzAreaByName(dz);
  _sortDzAreaByName(fromDz);
  document.dispatchEvent(new CustomEvent('scheduler:slotUnassigned', {
    detail: { pill, fromDz, record: false },
  }));
  document.dispatchEvent(new CustomEvent('scheduler:slotAssigned', {
    detail: { pill, dz, record: true, fromDz },
  }));
}

/**
 * Put a pill in an empty seat for a group placement (3.13.0) and return the
 * pill now in the seat: a pool pill is cloned (the original stays in the
 * pool); a seated pill is moved, and its old seat is returned as `fromDz`.
 * No events are fired — the caller runs the drop pipeline
 * (schedulerDomActions.js placeOnSeat()).
 *
 * @param {HTMLElement} pill
 * @param {HTMLElement} dz  An empty seat.
 * @returns {{ pill: HTMLElement, fromDz: HTMLElement|null }}
 */
export function putPillInSeat(pill, dz) {
  const opts = { revert: 'invalid', distance: 5, helper: 'clone', appendTo: 'body', cursorAt: { left: 20, top: 15 } };
  const handlers = { 'drag:start': onDragStart, 'drag:stop': onDragStop };
  if (pill.classList.contains('in-pool')) {
    const clone = _clonePill(pill);
    dz.appendChild(clone);
    _resetPillTransform(clone);
    _sortDzAreaByName(dz);
    makeDraggable(clone, opts, handlers);
    return { pill: clone, fromDz: null };
  }
  const fromDz = pill.parentElement?.classList.contains('scheduler-dropzone')
    ? pill.parentElement : null;
  pill.classList.remove('pill-selected');
  pill.removeAttribute('aria-selected');
  dz.appendChild(pill);
  _resetPillTransform(pill);
  _sortDzAreaByName(dz);
  if (fromDz) _sortDzAreaByName(fromDz);
  return { pill, fromDz };
}

// Expose so schedulerDomActions can run a post-load sort pass after
// silently restoring saved assignments via silentlyPlacePill.
export { _sortDzAreaByName as sortDzAreaByName };
