/**
 * @file schedulerSelection.js
 * @description Scheduler multi-select (3.13.0, TODO #2).
 *
 * Picking people:
 *   - Ctrl/Cmd + click a name toggles it; Shift + click selects the range
 *     from the last one clicked (pool: the names shown; seats: the names in
 *     the same shift block).
 *   - The pool's Select button turns on select mode: a plain click toggles,
 *     and Select all shown / Clear appear.
 *   - Pool names and seated names are separate selections: picking one kind
 *     clears the other. Escape, a day change, or a finished group action
 *     clears the selection.
 *
 * Group actions:
 *   - Drag any selected name: the whole group goes. On a seat, they fill
 *     the empty seats of that role at that location first; when there are
 *     more people than empty lead / assistant seats, a box asks who takes
 *     each. The rest fill the location's empty member seats; anyone who
 *     doesn't fit stays where they were. Seated people move (their old seat
 *     is freed when the new one saves). A seated group dropped on the pool
 *     goes back to the pool.
 *   - Each person goes through the usual checks (crew, role, overlap) in
 *     turn; each box offers "Do the same for the next N".
 *   - Right-click a selected name for: Return all to pool, Highlight on
 *     grid, Copy names, Message these people, Text / Email their schedules, Add to crew.
 *   - Every group action is one undo step (schedulerHistory.js batches).
 */

import { setGroupDragHandlers, putPillInSeat } from "./schedulerDraggable.js";
import { beginBatch, endBatch } from "./schedulerHistory.js";
import { placeOnSeat, unplacePill, noteCrewAdded } from "./schedulerDomActions.js";
import { roleOfDz, pillFirstLast } from "./schedulerRoles.js";
import { getCrews } from "./schedulerCrews.js";
import { showToast, can, canMessagePeople, messagePeopleHref, openInNewTab } from "./schedulerNav.js";
import { highlightVolunteer } from "./schedulerChains.js";

// ─────────────────────────────────────────────
//  State
// ─────────────────────────────────────────────

/** The selected pills. @type {Set<HTMLElement>} */
const _selected = new Set();

/** Which kind is selected: pool names or seated names. @type {"pool"|"seated"|null} */
let _kind = null;

/** The last name clicked, for Shift + click ranges. @type {HTMLElement|null} */
let _anchor = null;

/** Select mode (the pool's Select button). */
let _selectMode = false;

/** A group action is running; clicks and drags wait for it. */
let _busy = false;

// ─────────────────────────────────────────────
//  Queries
// ─────────────────────────────────────────────

/**
 * Whether a pill is part of the selection.
 *
 * @param {Element|null|undefined} pill
 * @returns {boolean}
 */
export function isSelected(pill) {
    return Boolean(pill) && _selected.has(/** @type {HTMLElement} */ (pill));
}

/**
 * How many people are selected.
 *
 * @returns {number}
 */
export function selectionSize() {
    _prune();
    return _selected.size;
}

/**
 * Drop pills that left the page (an undo replaces seated pills).
 *
 * @returns {void}
 */
function _prune() {
    for (const pill of [..._selected]) {
        if (!pill.isConnected) _selected.delete(pill);
    }
    if (!_selected.size) _kind = null;
}

/**
 * "pool" for a pool pill, "seated" for one in a seat, null otherwise.
 *
 * @param {Element} pill
 * @returns {"pool"|"seated"|null}
 */
function _kindOf(pill) {
    if (pill.classList.contains("in-pool")) return "pool";
    if (pill.parentElement?.classList.contains("scheduler-dropzone")) return "seated";
    return null;
}

/**
 * The selected pills in page order.
 *
 * @returns {HTMLElement[]}
 */
function _ordered() {
    _prune();
    const all = [...document.querySelectorAll(".name-pill")];
    return [..._selected].sort((a, b) => all.indexOf(a) - all.indexOf(b));
}

/**
 * Whether a pool pill is shown (filters hide pills with display:none).
 *
 * @param {HTMLElement} pill
 * @returns {boolean}
 */
function _shown(pill) {
    return pill.style.display !== "none" && !pill.hidden && pill.offsetParent !== null;
}

// ─────────────────────────────────────────────
//  Changing the selection
// ─────────────────────────────────────────────

/**
 * Mark or unmark one pill.
 *
 * @param {HTMLElement} pill
 * @param {boolean} on
 * @returns {void}
 */
function _set(pill, on) {
    if (on) {
        _selected.add(pill);
        pill.classList.add("pill-selected");
        pill.setAttribute("aria-selected", "true");
    } else {
        _selected.delete(pill);
        pill.classList.remove("pill-selected");
        pill.removeAttribute("aria-selected");
    }
}

/**
 * Clear the selection.
 *
 * @returns {void}
 */
export function clearSelection() {
    for (const pill of [..._selected]) _set(pill, false);
    _selected.clear();
    _kind = null;
    _anchor = null;
    _paintBar();
}

/**
 * Toggle a pill; switching between pool and seated names starts over.
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _toggle(pill) {
    const kind = _kindOf(pill);
    if (!kind) return;
    if (_kind && _kind !== kind) clearSelection();
    _kind = kind;
    _set(pill, !_selected.has(pill));
    _anchor = pill;
    if (!_selected.size) _kind = null;
    _paintBar();
}

/**
 * Select every name between the anchor and this one (inclusive).
 *
 * @param {HTMLElement} pill
 * @returns {void}
 */
function _range(pill) {
    const kind = _kindOf(pill);
    if (!kind || !_anchor || _kindOf(_anchor) !== kind) {
        _toggle(pill);
        return;
    }
    /** @type {HTMLElement[]} */
    let list;
    if (kind === "pool") {
        list = [...document.querySelectorAll("#name-pool .name-pill.in-pool")]
            .filter((p) => _shown(/** @type {HTMLElement} */ (p)));
    } else {
        const block = pill.closest(".sched-shift-block");
        if (!block || block !== _anchor.closest(".sched-shift-block")) {
            _toggle(pill);
            return;
        }
        list = [...block.querySelectorAll(".scheduler-dropzone .name-pill")];
    }
    const a = list.indexOf(_anchor);
    const b = list.indexOf(pill);
    if (a < 0 || b < 0) {
        _toggle(pill);
        return;
    }
    if (_kind && _kind !== kind) clearSelection();
    _kind = kind;
    const [from, to] = a < b ? [a, b] : [b, a];
    for (let i = from; i <= to; i++) _set(list[i], true);
    _paintBar();
}

/**
 * Select every pool name the filters show.
 *
 * @returns {void}
 */
function _selectAllShown() {
    if (_kind === "seated") clearSelection();
    _kind = "pool";
    document.querySelectorAll("#name-pool .name-pill.in-pool").forEach((p) => {
        if (_shown(/** @type {HTMLElement} */ (p))) _set(/** @type {HTMLElement} */ (p), true);
    });
    if (!_selected.size) _kind = null;
    _paintBar();
}

// ─────────────────────────────────────────────
//  Pool bar
// ─────────────────────────────────────────────

/**
 * Update the pool's Select bar: count, Select all shown, Clear.
 *
 * @returns {void}
 */
function _paintBar() {
    _prune();
    const n = _selected.size;
    const count = document.getElementById("schedSelectCount");
    if (count) {
        count.textContent = n
            ? `${n} selected${_kind === "seated" ? " (placed)" : ""}`
            : _selectMode ? "Click names to select them" : "";
    }
    document.getElementById("schedSelectClear")?.classList.toggle("d-none", n === 0);
    document.getElementById("schedSelectAll")?.classList.toggle("d-none", !_selectMode);
    const toggle = document.getElementById("schedSelectToggle");
    if (toggle) {
        toggle.setAttribute("aria-pressed", _selectMode ? "true" : "false");
        toggle.classList.toggle("active", _selectMode);
    }
    document.getElementById("name-pool")?.classList.toggle("sched-select-mode", _selectMode);
}

// ─────────────────────────────────────────────
//  Group placement
// ─────────────────────────────────────────────

/**
 * Empty seats of a block that match a test, in page order.
 *
 * @param {Element} block
 * @param {(dz: HTMLElement) => boolean} test
 * @returns {HTMLElement[]}
 */
function _emptySeats(block, test) {
    return [...block.querySelectorAll(".scheduler-dropzone")]
        .map((d) => /** @type {HTMLElement} */ (d))
        .filter((d) => !d.querySelector(".name-pill") && test(d));
}

/**
 * Ask who takes each lead / assistant seat when more people were dropped
 * than there are such seats. Resolves to the chosen pill per seat (in
 * seat order), or null when cancelled.
 *
 * @param {import("./schedulerRoles.js").SeatRole} role
 * @param {HTMLElement[]} seats
 * @param {HTMLElement[]} people
 * @returns {Promise<HTMLElement[]|null>}
 */
function _askWhoTakesSeats(role, seats, people) {
    return new Promise((resolve) => {
        let result = /** @type {HTMLElement[]|null} */ (null);
        const modalEl = document.createElement("div");
        modalEl.className = "modal fade";
        modalEl.tabIndex = -1;
        modalEl.setAttribute("aria-labelledby", "schedPickTitle");

        const dialog = document.createElement("div");
        dialog.className = "modal-dialog modal-dialog-centered";
        const content = document.createElement("div");
        content.className = "modal-content";

        const header = document.createElement("div");
        header.className = "modal-header";
        const title = document.createElement("h5");
        title.className = "modal-title";
        title.id = "schedPickTitle";
        title.textContent = seats.length === 1 ? `Who takes the ${role.name} seat?` : `Who takes the ${role.name} seats?`;
        const close = document.createElement("button");
        close.type = "button";
        close.className = "btn-close";
        close.setAttribute("data-bs-dismiss", "modal");
        close.setAttribute("aria-label", "Close");
        header.append(title, close);

        const body = document.createElement("div");
        body.className = "modal-body";
        const intro = document.createElement("p");
        intro.className = "small text-muted";
        intro.textContent =
            `${people.length} people for ${seats.length} ${role.name} seat${seats.length === 1 ? "" : "s"}. ` +
            "Everyone else goes to the location's other seats.";
        body.appendChild(intro);
        /** @type {HTMLSelectElement[]} */
        const selects = seats.map((_, i) => {
            const wrap = document.createElement("div");
            wrap.className = "mb-2";
            const label = document.createElement("label");
            label.className = "form-label small mb-1";
            label.htmlFor = `schedPick${i}`;
            label.textContent = seats.length === 1 ? role.name : `${role.name} ${i + 1}`;
            const select = document.createElement("select");
            select.className = "form-select form-select-sm";
            select.id = `schedPick${i}`;
            people.forEach((p, j) => {
                const opt = document.createElement("option");
                opt.value = String(j);
                opt.textContent = pillFirstLast(p);
                if (j === i) opt.selected = true;
                select.appendChild(opt);
            });
            wrap.append(label, select);
            body.appendChild(wrap);
            return select;
        });
        const warn = document.createElement("div");
        warn.className = "small text-danger d-none";
        warn.textContent = "Pick a different person for each seat.";
        body.appendChild(warn);

        const footer = document.createElement("div");
        footer.className = "modal-footer";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "btn btn-outline-secondary";
        cancel.textContent = "Cancel";
        cancel.setAttribute("data-bs-dismiss", "modal");
        const ok = document.createElement("button");
        ok.type = "button";
        ok.className = "btn btn-primary";
        ok.textContent = "Place them";
        ok.addEventListener("click", () => {
            const picks = selects.map((s) => Number(s.value));
            if (new Set(picks).size !== picks.length) {
                warn.classList.remove("d-none");
                return;
            }
            result = picks.map((j) => people[j]);
            window.bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(cancel, ok);

        content.append(header, body, footer);
        dialog.appendChild(content);
        modalEl.appendChild(dialog);
        document.body.appendChild(modalEl);
        modalEl.addEventListener("hidden.bs.modal", () => {
            modalEl.remove();
            resolve(result);
        });
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
}

/**
 * Work out who goes to which seat for a group dropped on `targetDz`:
 * the empty seats of that role first (the hovered one first), asking who
 * takes lead / assistant seats when there are more people than seats; then
 * the location's other empty member seats in order.
 *
 * @param {HTMLElement} targetDz
 * @param {HTMLElement[]} people
 * @returns {Promise<{ plan: Array<{ pill: HTMLElement, dz: HTMLElement }>, spare: HTMLElement[],
 *                     leftover: HTMLElement[] }|null>} null when cancelled
 */
async function _planSeats(targetDz, people) {
    const block = targetDz.closest(".sched-shift-block");
    const role = roleOfDz(targetDz);
    if (!block || !role) return { plan: [], spare: [], leftover: people };

    const sameRole = _emptySeats(block, (d) => d.dataset.roleId === String(role.id));
    // The hovered seat first when it is empty.
    sameRole.sort((a, b) => (a === targetDz ? -1 : b === targetDz ? 1 : 0));
    const others = _emptySeats(block, (d) => d.dataset.roleId !== String(role.id) && d.dataset.roleTier === "member");

    /** @type {Array<{ pill: HTMLElement, dz: HTMLElement }>} */
    const plan = [];
    let rest = [...people];
    if (role.tier !== "member" && sameRole.length && people.length > sameRole.length) {
        const chosen = await _askWhoTakesSeats(role, sameRole, people);
        if (!chosen) return null;
        chosen.forEach((pill, i) => plan.push({ pill, dz: sameRole[i] }));
        rest = people.filter((p) => !chosen.includes(p));
    } else {
        const n = Math.min(sameRole.length, rest.length);
        for (let i = 0; i < n; i++) plan.push({ pill: rest[i], dz: sameRole[i] });
        rest = rest.slice(n);
    }
    const n = Math.min(others.length, rest.length);
    for (let i = 0; i < n; i++) plan.push({ pill: rest[i], dz: others[i] });
    // Seats nobody was planned for, used when a planned one gets taken.
    const used = new Set(plan.map((p) => p.dz));
    const spare = [...sameRole, ...others].filter((d) => !used.has(d));
    return { plan, spare, leftover: rest.slice(n) };
}

/**
 * Place the selected people starting at `targetDz` (pool names are copied
 * into seats; seated names move). One undo step.
 *
 * @param {HTMLElement} targetDz  The seat the group was dropped on.
 * @returns {Promise<void>}
 */
async function _placeGroup(targetDz) {
    if (_busy) return;
    const people = _ordered();
    if (!people.length || !targetDz.classList.contains("scheduler-dropzone")) return;
    _busy = true;
    try {
        const planned = await _planSeats(targetDz, people);
        if (!planned) return;
        const { plan, spare, leftover } = planned;
        /** @type {string[]} */
        const skipped = [];
        let placed = 0;
        beginBatch(`Place ${plan.length} people`);
        const batch = { remaining: 0, decisions: new Map() };
        try {
            for (let i = 0; i < plan.length; i++) {
                let { pill, dz } = plan[i];
                if (!pill.isConnected) continue;
                // A box earlier on (e.g. "a lower seat") may have used this seat.
                if (dz.querySelector(".name-pill")) {
                    const free = spare.findIndex((d) => !d.querySelector(".name-pill"));
                    if (free < 0) {
                        leftover.push(pill);
                        continue;
                    }
                    dz = spare.splice(free, 1)[0];
                }
                batch.remaining = plan.length - i - 1;
                const moved = putPillInSeat(pill, dz);
                if (moved.fromDz) {
                    document.dispatchEvent(new CustomEvent("scheduler:slotUnassigned", {
                        detail: { pill: moved.pill, fromDz: moved.fromDz, record: false },
                    }));
                }
                const res = await placeOnSeat({ pill: moved.pill, dz, record: true, fromDz: moved.fromDz, batch });
                if (res.placed) placed++;
                else skipped.push(pillFirstLast(pill));
            }
        } finally {
            endBatch();
        }
        const parts = [`${placed} placed`];
        if (skipped.length) parts.push(`${skipped.length} not placed (${skipped.join(", ")})`);
        if (leftover.length) {
            parts.push(`${leftover.length} didn't fit (${leftover.map((p) => pillFirstLast(p)).join(", ")})`);
        }
        showToast(parts.join(" · "), skipped.length || leftover.length ? "info" : "success");
    } finally {
        _busy = false;
        clearSelection();
    }
}

/**
 * Return every selected seated name to the pool. One undo step.
 *
 * @returns {Promise<void>}
 */
async function _returnGroup() {
    if (_busy) return;
    const people = _ordered().filter((p) => _kindOf(p) === "seated");
    if (!people.length) return;
    _busy = true;
    let done = 0;
    beginBatch(`Return ${people.length} to the pool`);
    try {
        for (const pill of people) {
            if (await unplacePill(pill)) done++;
        }
    } finally {
        endBatch();
        _busy = false;
        clearSelection();
    }
    showToast(`${done} returned to the pool.`);
}

// ─────────────────────────────────────────────
//  Selection menu (right-click a selected name)
// ─────────────────────────────────────────────

/**
 * One volunteer id per selected person (a person can be selected once in
 * the pool, or in several seats).
 *
 * @returns {Array<{ id: number, name: string, pill: HTMLElement }>}
 */
function _people() {
    /** @type {Map<number, { id: number, name: string, pill: HTMLElement }>} */
    const byId = new Map();
    for (const pill of _ordered()) {
        const id = Number(pill.dataset.id);
        if (id && !byId.has(id)) byId.set(id, { id, name: pillFirstLast(pill), pill });
    }
    return [...byId.values()];
}

/**
 * Highlight every selected person's shifts (spotlight on the first).
 *
 * @returns {void}
 */
function _highlightGroup() {
    const people = _people();
    if (!people.length) return;
    document.querySelectorAll(".scheduler-calendar .fix-target").forEach((el) => {
        el.classList.remove("fix-target", "fix-target-pulse");
    });
    const ids = new Set(people.map((p) => String(p.id)));
    const pills = [...document.querySelectorAll(".scheduler-calendar .scheduler-dropzone .name-pill")]
        .filter((p) => ids.has(p.getAttribute("data-id") || ""))
        .sort((a, b) =>
            Number(a.closest(".scheduler-dropzone")?.getAttribute("data-shift-start-mins") || 0) -
            Number(b.closest(".scheduler-dropzone")?.getAttribute("data-shift-start-mins") || 0));
    if (!pills.length) {
        showToast("None of them are placed on this day yet.", "info");
        return;
    }
    if (people.length === 1) {
        highlightVolunteer(people[0].id);
        return;
    }
    const blocks = [...new Set(pills.map((p) => p.closest(".sched-shift-block")).filter(Boolean))];
    if (window.FixHandoff?.highlight) {
        window.FixHandoff.highlight([...pills, ...blocks], document.getElementById("schedulerMain"));
    }
}

/**
 * Copy the selected names, one per line.
 *
 * @returns {Promise<void>}
 */
async function _copyNames() {
    const text = _people().map((p) => p.name).join("\n");
    try {
        await navigator.clipboard.writeText(text);
        showToast(`Copied ${_people().length} names.`);
    } catch {
        showToast("Couldn't copy the names.", "danger");
    }
}

/**
 * Send each selected person their schedule (one confirm, then one request
 * each; a summary at the end). People without a phone / email are left out.
 *
 * @param {"sms"|"email"} channel
 * @returns {Promise<void>}
 */
async function _sendSchedules(channel) {
    const how = channel === "sms" ? "text" : "email";
    const field = channel === "sms" ? "phone" : "email";
    const people = _people();
    const reachable = people.filter((p) => p.pill.dataset[field]);
    const missing = people.length - reachable.length;
    if (!reachable.length) {
        showToast(`None of them have ${channel === "sms" ? "a phone number" : "an email address"}.`, "info");
        return;
    }
    const note = missing ? ` (${missing} without ${channel === "sms" ? "a phone" : "an email"} left out)` : "";
    if (!window.confirm(`Send ${reachable.length} people their schedule by ${how}${note}?`)) return;
    const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    let sent = 0;
    /** @type {string[]} */
    const failed = [];
    for (const p of reachable) {
        try {
            const res = await fetch(`/api/volunteer-schedule/${p.id}/send`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "CSRF-Token": csrf },
                body: JSON.stringify({ channel }),
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.success !== false) sent++;
            else failed.push(p.name);
        } catch {
            failed.push(p.name);
        }
    }
    showToast(
        `Schedules sent by ${how}: ${sent}` + (failed.length ? ` · not sent: ${failed.join(", ")}` : ""),
        failed.length ? "info" : "success",
    );
}

/**
 * Put the selected pool people on a crew (POST /api/crews/batch/:crewId,
 * crews.assign), chosen in a small box.
 *
 * @returns {Promise<void>}
 */
async function _addToCrew() {
    const people = _people();
    const crewId = await _askCrew(people.length);
    if (!crewId) return;
    const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    try {
        const res = await fetch(`/api/crews/batch/${crewId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "CSRF-Token": csrf },
            body: JSON.stringify({ volunteerIds: people.map((p) => p.id), value: true }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.success === false) throw new Error(data?.message || data?.error || `server error ${res.status}`);
        noteCrewAdded(people.map((p) => p.id), crewId);
        const crew = getCrews().find((c) => c.id === crewId);
        showToast(`${people.length} added to ${crew?.name || "the crew"}.`);
    } catch (err) {
        showToast(`Couldn't add them to the crew: ${err instanceof Error ? err.message : err}`, "danger");
    }
}

/**
 * Ask which crew to add the selected people to.
 *
 * @param {number} count
 * @returns {Promise<number|null>} The crew id, or null when cancelled.
 */
function _askCrew(count) {
    return new Promise((resolve) => {
        let result = /** @type {number|null} */ (null);
        const modalEl = document.createElement("div");
        modalEl.className = "modal fade";
        modalEl.tabIndex = -1;
        modalEl.setAttribute("aria-labelledby", "schedCrewPickTitle");
        const dialog = document.createElement("div");
        dialog.className = "modal-dialog modal-dialog-centered modal-sm";
        const content = document.createElement("div");
        content.className = "modal-content";
        const header = document.createElement("div");
        header.className = "modal-header";
        const title = document.createElement("h5");
        title.className = "modal-title";
        title.id = "schedCrewPickTitle";
        title.textContent = `Add ${count} to a crew`;
        const close = document.createElement("button");
        close.type = "button";
        close.className = "btn-close";
        close.setAttribute("data-bs-dismiss", "modal");
        close.setAttribute("aria-label", "Close");
        header.append(title, close);
        const body = document.createElement("div");
        body.className = "modal-body";
        const label = document.createElement("label");
        label.className = "form-label small";
        label.htmlFor = "schedCrewPick";
        label.textContent = "Crew";
        const select = document.createElement("select");
        select.className = "form-select form-select-sm";
        select.id = "schedCrewPick";
        for (const crew of getCrews()) {
            const opt = document.createElement("option");
            opt.value = String(crew.id);
            opt.textContent = crew.name;
            select.appendChild(opt);
        }
        body.append(label, select);
        const footer = document.createElement("div");
        footer.className = "modal-footer";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "btn btn-outline-secondary";
        cancel.textContent = "Cancel";
        cancel.setAttribute("data-bs-dismiss", "modal");
        const ok = document.createElement("button");
        ok.type = "button";
        ok.className = "btn btn-primary";
        ok.textContent = "Add to crew";
        ok.addEventListener("click", () => {
            result = Number(select.value) || null;
            window.bootstrap.Modal.getInstance(modalEl)?.hide();
        });
        footer.append(cancel, ok);
        content.append(header, body, footer);
        dialog.appendChild(content);
        modalEl.appendChild(dialog);
        document.body.appendChild(modalEl);
        modalEl.addEventListener("hidden.bs.modal", () => {
            modalEl.remove();
            resolve(result);
        });
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
}

/**
 * The items of the menu for a selection (schedulerContextMenu.js draws
 * them), or null when the pill isn't part of a selection of two or more.
 *
 * @param {HTMLElement} pill  The pill right-clicked.
 * @returns {{ title: string, items: Array<{ icon: string, label: string, danger?: boolean,
 *            action: () => void }> }|null}
 */
export function selectionMenu(pill) {
    if (!isSelected(pill) || selectionSize() < 2) return null;
    const n = _people().length;
    const seated = _kind === "seated";
    /** @type {Array<{ icon: string, label: string, danger?: boolean, action: () => void }>} */
    const items = [];
    if (seated) {
        items.push({ icon: "fa-solid fa-arrow-rotate-left", label: `Return all to pool (${selectionSize()})`, danger: true, action: () => { _returnGroup(); } });
    }
    items.push({ icon: "fa-solid fa-eye", label: "Highlight on Grid", action: _highlightGroup });
    items.push({ icon: "fa-regular fa-copy", label: `Copy names (${n})`, action: () => { _copyNames(); } });
    if (canMessagePeople()) {
        items.push({ icon: "fa-solid fa-envelope-open-text", label: `Message these people (${n})…`, action: () => { openInNewTab(messagePeopleHref(_people().map((p) => p.id))); } });
    }
    if (can("schedules.sendToVolunteer")) {
        items.push({ icon: "fa-solid fa-comment-sms", label: "Text their schedules…", action: () => { _sendSchedules("sms"); } });
        items.push({ icon: "fa-solid fa-envelope", label: "Email their schedules…", action: () => { _sendSchedules("email"); } });
    }
    if (!seated && can("crews.assign")) {
        items.push({ icon: "fa-solid fa-people-group", label: "Add to crew…", action: () => { _addToCrew(); } });
    }
    items.push({ icon: "fa-solid fa-xmark", label: "Clear selection", action: clearSelection });
    return { title: `${n} ${seated ? "placed " : ""}selected`, items };
}

// ─────────────────────────────────────────────
//  Wiring
// ─────────────────────────────────────────────

/**
 * Turn select mode on or off.
 *
 * @param {boolean} on
 * @returns {void}
 */
function _setSelectMode(on) {
    _selectMode = on;
    _paintBar();
}

/**
 * Set up multi-select: clicks on names, the pool's Select bar, Escape, day
 * changes and group drags.
 *
 * @returns {void}
 */
export function initSelection() {
    // Capture phase, so a selecting click never reaches other handlers.
    document.addEventListener("click", (e) => {
        const target = /** @type {HTMLElement} */ (e.target);
        const pill = /** @type {HTMLElement|null} */ (target.closest?.(".name-pill"));
        if (!pill || _busy) return;
        const kind = _kindOf(pill);
        if (!kind) return;
        const mod = e.ctrlKey || e.metaKey;
        if (e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            _range(pill);
        } else if (mod || (_selectMode && kind === "pool")) {
            e.preventDefault();
            e.stopPropagation();
            _toggle(pill);
        }
    }, true);

    // Shift + click shouldn't select page text.
    document.addEventListener("mousedown", (e) => {
        if (e.shiftKey && /** @type {HTMLElement} */ (e.target).closest?.(".name-pill")) e.preventDefault();
    });

    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && _selected.size) clearSelection();
    });
    document.addEventListener("scheduler:dayChange", () => clearSelection());

    document.getElementById("schedSelectToggle")?.addEventListener("click", () => _setSelectMode(!_selectMode));
    document.getElementById("schedSelectAll")?.addEventListener("click", _selectAllShown);
    document.getElementById("schedSelectClear")?.addEventListener("click", clearSelection);

    setGroupDragHandlers({
        isGroup: (pill) => !_busy && isSelected(pill) && selectionSize() > 1,
        count: () => _people().length,
        onSeat: (_pill, dz) => { _placeGroup(/** @type {HTMLElement} */ (dz)); },
        onPool: () => { _returnGroup(); },
    });

    _paintBar();
}
