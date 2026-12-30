/**
 * @file schedulerContextMenu.js
 * @description Right-click context menu for volunteer name pills in the scheduler.
 *
 * Context-sensitive behaviour:
 *  - Pill in pool  → Edit volunteer · Open schedule · Text / Email schedule
 *                    (3.6.0) · Today's Assignments · Highlight · Copy Name ·
 *                    Manage Blackouts
 *  - Pill in DZ    → Remove from Slot (top) · Move to <other role> · Set duty…
 *                    (3.4.0) · meet-up point · divider · all pool items
 *  - Shift block or its drop zone (not on a pill) → meet-up point, and
 *    (3.6.0) Edit shift / Edit seats in Timelines, Crew roles, Copy crew list
 *  - Crew column header (3.6.0) → Crew roles · Crew Assignments for the
 *    crew · Shift alerts · Hide this column
 *
 * Links to other pages open in a new tab (schedulerNav.js) and only show
 * when the person holds the permission the page needs.
 *
 * Meet-up point items say "Add" or "View / edit" from the day's meet-up
 * points (preloaded on each day change) and follow rendezvous.manage
 * (public/js/permissions.js): without it a point can only be viewed.
 *
 * All assignment data is read directly from the live grid DOM so this
 * module requires no extra API calls.
 *
 * Depends on:
 *  - schedulerDraggable.js  (unbindDraggable only — no longer needs full pool ops)
 */

import { unbindDraggable, movePillToSeat } from './schedulerDraggable.js';
import { roleOfDz, findEmptySeatOfRole, pillFirstLast, lastFirst, setPillDuty } from './schedulerRoles.js';
import { trackAssign, untrackBlackout, getConflicts } from './schedulerConflicts.js';
import {
    openRendezvousPanel,
    dismissRendezvousPanel,
    getCachedRendezvous,
    preloadRendezvousForDay,
} from './rendezvous.js';
import { openNotePanel, closeNotePanel } from './schedulerNotePanel.js';
import { crewByKey } from './schedulerCrews.js';
import { highlightVolunteer } from './schedulerChains.js';
import { selectionMenu } from './schedulerSelection.js';
import { openConstraintPanel, closeConstraintPanel } from './schedulerConstraintPanel.js';
import BlackoutTimeline from './blackoutTimeline.js';
import {
    can,
    openInNewTab,
    timelinesShiftHref,
    crewRolesHref,
    crewAssignmentsHref,
    canMessagePeople,
    messagePeopleHref,
    sendSchedule,
    showToast,
} from './schedulerNav.js';

// ─────────────────────────────────────────────
//  Module state
// ─────────────────────────────────────────────

/** @type {HTMLElement|null} Active context menu element. */
let _menuEl = null;

/**
 * Whether the Scheduler shows a closed year (3.18.0, body data-read-only):
 * the menu then leaves out the items that change a seat (Remove, Move to,
 * duty, blackouts). Saves are refused anyway (pastYearLock.js, closedYearGuard.js).
 *
 * @returns {boolean}
 */
function _isReadOnly() {
    return document.body.dataset.readOnly === 'true';
}

/** @type {number|null} Currently selected convention day ID. */
let _currentDayId = null;

/** @type {HTMLElement|null} Active assignments panel element. */
let _panelEl = null;

/** @type {{ x:number, y:number }|null} Position of last right-click. */
let _lastPos = null;

/** @type {((e: KeyboardEvent) => void)|null} Active ESC key handler for the blackout overlay. */
let _overlayKeyHandler = null;

// ─────────────────────────────────────────────
//  Initialisation
// ─────────────────────────────────────────────

/**
 * Wire up the contextmenu listener for the scheduler page.
 * Call once after DOMContentLoaded.
 *
 * @returns {void}
 */
export function initContextMenu() {
    document.addEventListener('contextmenu', _onContextMenu);

    // Track current day for the Manage Blackouts panel
    document.addEventListener('scheduler:dayChange', (e) => {
        _currentDayId = e.detail?.dayId || null;
        // Know which shifts have a meet-up point, for the menu's labels.
        if (_currentDayId) preloadRendezvousForDay(_currentDayId);
    });

    // Dismiss menu (not panel) on outside click
    document.addEventListener('mousedown', (e) => {
        if (_menuEl  && !_menuEl.contains(e.target))  _dismissMenu();
        if (_panelEl && !_panelEl.contains(e.target)) _dismissPanel();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { _dismissMenu(); _dismissPanel(); dismissRendezvousPanel(); closeNotePanel(); closeConstraintPanel(); }
    });
}

// ─────────────────────────────────────────────
//  Context menu trigger
// ─────────────────────────────────────────────

/**
 * @param {MouseEvent} e
 * @returns {void}
 */
function _onContextMenu(e) {
    // ── Crew column header (3.6.0) ───────────────────────────────────
    const crewHeader = e.target.closest('.sched-dept-header');
    if (crewHeader && !crewHeader.classList.contains('sched-dept-header--meeting')) {
        e.preventDefault();
        _dismissMenu();
        _dismissPanel();
        _showCrewHeaderMenu(crewHeader, e.clientX, e.clientY);
        return;
    }

    // ── Shift-block right-click (block or its drop zone, not on a pill) ──
    const block = e.target.closest('.sched-shift-block');
    if (block && !e.target.closest('.name-pill')) {
        e.preventDefault();
        _dismissMenu();
        _dismissPanel();
        _showShiftBlockMenu(block, e.clientX, e.clientY);
        return;
    }

    const pill = e.target.closest('.name-pill');
    if (!pill) { _dismissMenu(); return; }

    e.preventDefault();
    _dismissMenu();
    _dismissPanel();

    _lastPos = { x: e.clientX, y: e.clientY };

    // A selected group (3.13.0): the selection's menu instead.
    const group = selectionMenu(pill);
    if (group) {
        _menuEl = _buildSelectionMenu(group);
        document.body.appendChild(_menuEl);
        _positionEl(_menuEl, e.clientX, e.clientY);
        return;
    }

    const inDz    = pill.parentElement?.classList.contains('scheduler-dropzone');
    const volId   = Number(pill.dataset.id);
    // "Last, First" (3.4.0), in full even for a pill in a seat.
    const volName = lastFirst({
        firstName: pill.dataset.firstName,
        lastName:  pill.dataset.lastName,
        suffix:    pill.dataset.suffix,
    }) || 'Volunteer';

    _menuEl = _buildMenu(volId, volName, pill, inDz);
    document.body.appendChild(_menuEl);
    _positionEl(_menuEl, e.clientX, e.clientY);
}

// ─────────────────────────────────────────────
//  Menu builder
// ─────────────────────────────────────────────

/**
 * The menu for a selection of people (3.13.0, schedulerSelection.js
 * selectionMenu()).
 *
 * @param {{ title: string, items: Array<{ icon: string, label: string, danger?: boolean,
 *            action: () => void }> }} group
 * @returns {HTMLElement}
 */
function _buildSelectionMenu(group) {
    const menu = document.createElement('div');
    menu.classList.add('sched-ctx-menu');
    const head = document.createElement('div');
    head.classList.add('sched-ctx-header');
    head.textContent = group.title;
    menu.appendChild(head);
    menu.appendChild(_divider());
    for (const item of group.items) {
        menu.appendChild(_item(item.icon, item.label, item.danger ? ['danger'] : [], item.action));
    }
    return menu;
}

/**
 * @param {number}      volId
 * @param {string}      volName
 * @param {HTMLElement} pill
 * @param {boolean}     inDz
 * @returns {HTMLElement}
 */
function _buildMenu(volId, volName, pill, inDz) {
    const menu = document.createElement('div');
    menu.classList.add('sched-ctx-menu');

    const header = document.createElement('div');
    header.classList.add('sched-ctx-header');
    header.textContent = volName;
    menu.appendChild(header);

    // ── Contact info ─────────────────────────────────────────────────
    const phone = pill.dataset.phone || '';
    const email = pill.dataset.email || '';
    if (phone || email) {
        const contact = document.createElement('div');
        contact.classList.add('sched-ctx-contact');

        if (phone) {
            const a = document.createElement('a');
            a.classList.add('sched-ctx-contact-row');
            a.href = `tel:${phone.replace(/\D/g, '')}`;
            const ico = document.createElement('i'); ico.className = 'fa-solid fa-phone';
            const txt = document.createElement('span'); txt.textContent = phone;
            a.appendChild(ico); a.appendChild(txt);
            contact.appendChild(a);
        }

        if (email) {
            const a = document.createElement('a');
            a.classList.add('sched-ctx-contact-row');
            a.href = `mailto:${email}`;
            const ico = document.createElement('i'); ico.className = 'fa-solid fa-at';
            const txt = document.createElement('span'); txt.textContent = email;
            a.appendChild(ico); a.appendChild(txt);
            contact.appendChild(a);
        }

        menu.appendChild(contact);
    }

    // ── Remove from Slot (DZ only) ───────────────────────────────────
    if (inDz && !_isReadOnly()) {
        menu.appendChild(_item('fa-solid fa-xmark', 'Remove from Slot', ['danger'], () => {
            _removePillFromSlot(pill);
        }));

        // ── Change role (3.4.0): move to a seat of another role here ──
        for (const item of _changeRoleItems(pill)) menu.appendChild(item);

        // ── Duty (3.4.0) ──────────────────────────────────────────────
        const seatId = Number(pill.parentElement?.dataset.slotDbId);
        menu.appendChild(_item(
            'fa-solid fa-clipboard-list',
            pill.dataset.duty ? 'Edit Duty…' : 'Set Duty…',
            seatId ? [] : ['muted'],
            seatId ? () => { _showDutyModal(pill, seatId); } : null,
        ));
    }

    if (inDz) {

        // ── Conflict list (DZ only) — live conflicts + saved note ─────
        const dzEl    = pill.parentElement;
        const dzStart = Number(dzEl?.dataset.shiftStartMins);
        const dzEnd   = Number(dzEl?.dataset.shiftEndMins);
        const pillNote = pill.dataset.conflictNote || '';

        if (dzStart > 0 && dzEnd > 0) {
            const conflicts = getConflicts(volId, dzStart, dzEnd, dzEl);

            // Use live conflicts if available; fall back to saved note for loaded assignments
            if (conflicts.length > 0) {
                const conflictHdr = document.createElement('div');
                conflictHdr.classList.add('sched-ctx-conflict-header');
                conflictHdr.textContent =
                    `${conflicts.length} conflict${conflicts.length !== 1 ? 's' : ''}`;
                menu.appendChild(conflictHdr);

                for (const c of conflicts) {
                    const timeRange =
                        `${_fmtMins(c.shiftStart)}\u2013${_fmtMins(c.shiftEnd)}`;
                    const row = document.createElement('div');
                    row.classList.add('sched-ctx-conflict-row');
                    if (c.dzEl === null) {
                        row.textContent = c.reason
                            ? `Unavailable ${timeRange} — ${c.reason}`
                            : `Unavailable ${timeRange}`;
                    } else {
                        const name = c.dzEl.closest('.sched-shift-block')
                            ?.querySelector('.sched-shift-header')
                            ?.textContent?.trim() || 'another shift';
                        row.innerHTML =
                            `<i class="fa-solid fa-arrow-right-arrow-left"></i>
                             <span><strong>${name}</strong> · ${timeRange}</span>`;
                    }
                    menu.appendChild(row);
                }
            } else if (pillNote || pill.dataset.blackoutNote) {
                // Loaded from DB — show saved note sections
                const shiftParts    = (pillNote || '').split('; ').filter((p) => !p.startsWith('Blackout'));
                const blackoutParts = (pill.dataset.blackoutNote || '').split('; ').filter(Boolean);

                if (shiftParts.length > 0) {
                    const hdr = document.createElement('div');
                    hdr.classList.add('sched-ctx-conflict-header');
                    hdr.textContent = 'Shift overlap';
                    menu.appendChild(hdr);
                    shiftParts.forEach((p) => {
                        const row = document.createElement('div');
                        row.classList.add('sched-ctx-conflict-row');
                        row.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span>${p}</span>`;
                        menu.appendChild(row);
                    });
                }

          if (blackoutParts.length > 0 || pill.dataset.blackoutNote) {
            const hdr = document.createElement("div");
            hdr.classList.add("sched-ctx-conflict-header");
            hdr.textContent = "Personal constraint";
            menu.appendChild(hdr);

            // pill.dataset.blackoutNote holds the full title (time + reason)
            // blackoutParts holds the time-only segments from the DB note
            const lines = pill.dataset.blackoutNote
              ? pill.dataset.blackoutNote.split("; ")
              : blackoutParts;

            lines.forEach((p) => {
              const row = document.createElement("div");
              row.classList.add("sched-ctx-conflict-row");
              row.innerHTML = `<i class="fa-solid fa-circle-info"></i><span>${p}</span>`;
              menu.appendChild(row);
            });
          }
            }
        }

        // ── This shift's meet-up point ───────────────────────────────
        const pillBlock = pill.closest('.sched-shift-block');
        const meetup = pillBlock ? _meetupItem(pillBlock, _lastPos?.x ?? 0, _lastPos?.y ?? 0) : null;
        if (meetup) menu.appendChild(meetup);

        menu.appendChild(_divider());
    }

    // ── Core actions ─────────────────────────────────────────────────
    const assignments = _getGridAssignments(volId);
    const assignCount = assignments.length;

    // Opens this person's edit page (3.6.0: was the volunteer search).
    if (can('volunteers.view')) {
        menu.appendChild(_item('fa-solid fa-user-pen', 'View / Edit Volunteer', [], () => {
            _dismissMenu();
            openInNewTab(`/editVolunteer/${volId}`);
        }));
    }

    // ── Their schedule (3.6.0) ───────────────────────────────────────
    menu.appendChild(_item('fa-solid fa-calendar-week', 'Open Their Schedule', [], () => {
        _dismissMenu();
        openInNewTab(`/oversight/tools/volunteer-schedule?volunteerId=${volId}`);
    }));
    if (can('schedules.sendToVolunteer')) {
        const firstLast = pillFirstLast(pill) || volName;
        if (pill.dataset.phone) {
            menu.appendChild(_item('fa-solid fa-comment-sms', 'Text Their Schedule…', [], () => {
                _dismissMenu();
                sendSchedule(volId, 'sms', firstLast);
            }));
        }
        if (pill.dataset.email) {
            menu.appendChild(_item('fa-solid fa-envelope', 'Email Their Schedule…', [], () => {
                _dismissMenu();
                sendSchedule(volId, 'email', firstLast);
            }));
        }
    }

    if (pill.dataset.hasNote === '1') {
        const actorId = parseInt(document.body.dataset.actorId || '0', 10);
        menu.appendChild(_item('fa-solid fa-note-sticky', 'View Note', [], () => {
            _dismissMenu();
            openNotePanel({
                volId:   volId,
                volName: volName,
                anchorX: _lastPos?.x ?? 0,
                anchorY: _lastPos?.y ?? 0,
                actorId: actorId,
            });
        }));
    }

    const pendingConstraints = parseInt(pill.dataset.pendingConstraints || '0', 10);
    if (pendingConstraints > 0) {
        menu.appendChild(_item(
            'fa-solid fa-calendar-xmark',
            `Scheduling Constraints (${pendingConstraints})`,
            [],
            () => {
                _dismissMenu();
                openConstraintPanel({
                    volId:   volId,
                    volName: volName,
                    anchorX: _lastPos?.x ?? 0,
                    anchorY: _lastPos?.y ?? 0,
                });
            },
        ));
    }

    menu.appendChild(_item(
        'fa-solid fa-calendar-check',
        assignCount > 0 ? `Today's Assignments (${assignCount})` : "Today's Assignments",
        [],
        () => { _dismissMenu(); _showAssignmentsPanel(volName, assignments); },
    ));

    menu.appendChild(_item('fa-solid fa-eye', 'Highlight on Grid', [], () => {
        _highlightAssignments(volId);
    }));

    menu.appendChild(_item('fa-regular fa-copy', 'Copy Name', [], () => {
        navigator.clipboard?.writeText(pillFirstLast(pill)).catch(() => {});
    }));

    if (!_isReadOnly()) {
        menu.appendChild(_divider());
        const bkItem = _item(
            'fa-solid fa-clock-rotate-left',
            'Manage Blackouts',
            _currentDayId ? [] : ['muted'],
            _currentDayId ? () => { _showBlackoutsPanel(volId, volName); } : null,
        );
        if (!_currentDayId) bkItem.title = 'Select a convention day first';
        menu.appendChild(bkItem);
    }

    return menu;
}

/**
 * @param {string}        icon
 * @param {string}        label
 * @param {string[]}      modifiers
 * @param {Function|null} action
 * @param {boolean}       [soon]
 * @returns {HTMLButtonElement}
 */
function _item(icon, label, modifiers, action, soon = false) {
    const btn = document.createElement('button');
    btn.classList.add('sched-ctx-item');
    modifiers.forEach((m) => btn.classList.add(`sched-ctx--${m}`));
    if (!action) btn.disabled = true;

    const ico = document.createElement('i');
    ico.className = icon;
    btn.appendChild(ico);

    const lbl = document.createElement('span');
    lbl.textContent = label;
    btn.appendChild(lbl);

    if (soon) {
        const badge = document.createElement('span');
        badge.classList.add('sched-ctx-soon');
        badge.textContent = 'soon';
        btn.appendChild(badge);
    }

    if (action) {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            _dismissMenu();
            action();
        });
    }

    return btn;
}

/** @returns {HTMLElement} */
function _divider() {
    const d = document.createElement('div');
    d.classList.add('sched-ctx-divider');
    return d;
}

// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
//  Availability overlay (BlackoutTimeline)
// ─────────────────────────────────────────────

/**
 * Open a centered overlay containing the BlackoutTimeline component for
 * the given volunteer.  Replaces the previous floating add/remove panel.
 *
 * After the user saves, the scheduler conflict tracker for the current day
 * is updated and a `scheduler:blackoutChanged` event is dispatched so the
 * grid can refresh conflict indicators.
 *
 * @param {number} volId   - Volunteer ID.
 * @param {string} volName - Volunteer display name.
 * @returns {Promise<void>}
 */
async function _showBlackoutsPanel(volId, volName) {
    _dismissPanel();

    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';

    // ── Overlay shell ─────────────────────────────────────────────────
    const overlay = document.createElement('div');
    overlay.className = 'bt-sched-overlay';

    const panel = document.createElement('div');
    panel.className = 'bt-sched-overlay-panel';

    const hdr = document.createElement('div');
    hdr.className = 'bt-sched-overlay-header';

    const ttl = document.createElement('span');
    ttl.textContent = `Availability — ${volName}`;

    const closeBtn = document.createElement('button');
    closeBtn.type      = 'button';
    closeBtn.className = 'bt-sched-overlay-close';
    closeBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    closeBtn.addEventListener('click', _dismissPanel);

    hdr.appendChild(ttl);
    hdr.appendChild(closeBtn);
    panel.appendChild(hdr);

    const body = document.createElement('div');
    body.className = 'bt-sched-overlay-body';
    body.innerHTML = `<p class="text-muted small">
        <span class="spinner-border spinner-border-sm me-2"></span>Loading…</p>`;
    panel.appendChild(body);

    overlay.appendChild(panel);

    // Click on backdrop to close
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) _dismissPanel();
    });

    // ESC to close
    _overlayKeyHandler = (e) => {
        if (e.key === 'Escape') _dismissPanel();
    };
    document.addEventListener('keydown', _overlayKeyHandler);

    document.body.appendChild(overlay);
    _panelEl = overlay;

    // ── Fetch data + mount timeline ───────────────────────────────────
    try {
        const res = await fetch(`/api/blackouts/${volId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        // Snapshot initial blackouts for the current day so we can diff after save
        const currentDayId    = _currentDayId;
        const oldDayBlackouts = (data.blackouts || [])
            .filter((b) => b.conventionDayId === currentDayId);

        body.innerHTML = '';

        new BlackoutTimeline(body, data, {
            /**
             * POST the full replaced blackout set, then sync conflict tracking
             * for the current day.
             *
             * Throwing from this callback causes the BlackoutTimeline component
             * to display "Save Failed — Retry" and re-enable the Save button.
             *
             * @param {Array<{conventionDayId:number, startMins:number, endMins:number}>} payload
             * @returns {Promise<void>}
             */
            onSave: async (payload) => {
                const saveRes = await fetch(`/api/blackouts/${volId}`, {
                    method:  'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-CSRF-Token': csrf,
                    },
                    body: JSON.stringify({ blackouts: payload }),
                });
                if (!saveRes.ok) throw new Error(`HTTP ${saveRes.status}`);

                // Untrack old current-day blackouts, track the new set
                for (const b of oldDayBlackouts) {
                    untrackBlackout(volId, b.startMins, b.endMins);
                }
                const newDayBlackouts = payload.filter((b) => b.conventionDayId === currentDayId);
                for (const b of newDayBlackouts) {
                    trackAssign(volId, b.startMins, b.endMins, null);
                }

                document.dispatchEvent(
                    new CustomEvent('scheduler:blackoutChanged', { detail: { volId } })
                );
            },
        });

    } catch (err) {
        body.innerHTML =
            '<p class="text-danger small">Failed to load availability editor.</p>';
        console.error('[schedulerContextMenu] availability overlay error:', err);
    }
}

/**
 * What the meet-up editor needs to know about a shift block, read from the
 * grid: its schedule assignment, label, location (column header), the
 * selected day's date and the shift's start time.
 *
 * @param {HTMLElement} block  .sched-shift-block
 * @returns {{ assignmentId: number, shiftLabel: string, locationName: string,
 *             startTime: string, conventionDate: string }}
 */
function _shiftBlockInfo(block) {
    const assignmentId = Number(block.dataset.assignmentId) || 0;
    const shiftLabel = block.querySelector('.sched-shift-header')?.textContent?.trim() || 'Shift';

    // Read location name from the column header above this block
    const col = block.style.gridColumn?.split('/')[0]?.trim();
    const dept = block.dataset.department || '';
    let locationName = '';
    if (col) {
        const locHeader = document.querySelector(
            `.sched-loc-header[data-dept="${dept}"]`
        );
        if (locHeader) locationName = locHeader.textContent?.trim() || '';
    }

    // Read convention date + start time from DOM
    const dayPicker = document.getElementById('dayPicker');
    const selectedOpt = dayPicker?.selectedOptions?.[0];
    const conventionDate = selectedOpt?.dataset?.date || '';

    const dz = block.querySelector('.scheduler-dropzone');
    const startMins = Number(dz?.dataset.shiftStartMins || 0);
    const startHH = String(Math.floor(startMins / 60)).padStart(2, '0');
    const startMM = String(startMins % 60).padStart(2, '0');

    return { assignmentId, shiftLabel, locationName, startTime: `${startHH}:${startMM}`, conventionDate };
}

/**
 * True when the person may add, edit and delete meet-up points
 * (rendezvous.manage, from public/js/permissions.js). The server checks
 * every change anyway.
 *
 * @returns {boolean}
 */
function _canManageRendezvous() {
    return window.AppPermissions?.can('rendezvous.manage') === true;
}

/**
 * The meet-up point item for a shift block: "Add meet-up point" when it has
 * none (only for people who can manage them), "View / edit meet-up point"
 * or "View meet-up point" when it has one. Null when there is nothing to
 * offer (no schedule assignment yet, or no point and no permission).
 *
 * @param {HTMLElement} block  .sched-shift-block
 * @param {number} x  Where the panel opens
 * @param {number} y
 * @returns {HTMLElement|null}
 */
function _meetupItem(block, x, y) {
    const info = _shiftBlockInfo(block);
    if (!info.assignmentId) return null;
    const canManage = _canManageRendezvous();
    const hasRv = !!getCachedRendezvous(info.assignmentId);
    if (!hasRv && !canManage) return null;

    const label = hasRv
        ? (canManage ? 'View / edit meet-up point' : 'View meet-up point')
        : 'Add meet-up point';
    const icon = hasRv ? 'fa-solid fa-location-dot' : 'fa-solid fa-location-crosshairs';
    return _item(icon, label, [], () => _openRvFromBlock(info, canManage, x, y));
}

/**
 * Show the shift-block menu (right-click on a block or its drop zone, not
 * on a volunteer): the shift's meet-up point.
 *
 * @param {HTMLElement} block  .sched-shift-block
 * @param {number} x
 * @param {number} y
 * @returns {void}
 */
function _showShiftBlockMenu(block, x, y) {
    const info = _shiftBlockInfo(block);

    const menu = document.createElement('div');
    menu.classList.add('sched-ctx-menu');

    const header = document.createElement('div');
    header.classList.add('sched-ctx-header');
    header.textContent = info.shiftLabel;
    menu.appendChild(header);

    const meetup = _meetupItem(block, x, y);
    if (meetup) {
        menu.appendChild(meetup);
    } else if (!info.assignmentId) {
        // A meet-up point belongs to a shift at a location.
        menu.appendChild(_item('fa-solid fa-location-dot', 'Give this shift a location first', ['muted'], null));
    } else {
        menu.appendChild(_item('fa-solid fa-location-dot', 'No meet-up point yet', ['muted'], null));
    }

    // ── Where this shift is set up (3.6.0) ───────────────────────────
    const shiftId = Number(block.dataset.shiftId) || 0;
    const links = [];
    if (can('shifts.manage') && shiftId && _currentDayId) {
        links.push(_item('fa-solid fa-pen', 'Edit Shift in Timelines', [], () => {
            _dismissMenu();
            openInNewTab(timelinesShiftHref({ dayId: _currentDayId, shiftId, open: 'shift' }));
        }));
        if (info.assignmentId) {
            links.push(_item('fa-solid fa-chair', 'Edit Seats in Timelines', [], () => {
                _dismissMenu();
                openInNewTab(timelinesShiftHref({
                    dayId: _currentDayId, shiftId, assignmentId: info.assignmentId, open: 'seats',
                }));
            }));
        }
    }
    const crew = crewByKey(block.dataset.department || '');
    if (can('department.manage') && crew?.id) {
        links.push(_item('fa-solid fa-user-tag', `${crew.name} Roles`, [], () => {
            _dismissMenu();
            openInNewTab(crewRolesHref(crew.id));
        }));
    }
    // Crew list for this location: one line per person, in seat order
    // (leads first), e.g. "K — Sam Smith — 518-555-0142" — for a group
    // text, an email to the lead, or a sign-in sheet.
    const lines = [...block.querySelectorAll('.scheduler-dropzone .name-pill')]
        .map((p) => {
            const dz = p.closest('.scheduler-dropzone');
            const role = dz?.dataset.roleShort || dz?.dataset.roleName || '';
            const name = pillFirstLast(p);
            const phone = p.dataset.phone || '';
            return name ? [role, name, phone].filter(Boolean).join(' — ') : '';
        })
        .filter(Boolean);
    if (lines.length) {
        links.push(_item('fa-regular fa-copy', `Copy Crew List (${lines.length})`, [], () => {
            _dismissMenu();
            navigator.clipboard?.writeText(lines.join('\n'))
                .then(() => showToast(
                    `Copied ${lines.length} ${lines.length === 1 ? 'person' : 'people'} with their roles and phone numbers.`,
                    'info',
                ))
                .catch(() => {});
        }));
    }
    // The same people in Campaign Center (3.36.0); someone in two seats once.
    const seatedIds = [...new Set(
        [...block.querySelectorAll('.scheduler-dropzone .name-pill')].map((p) => Number(p.dataset.id)).filter(Boolean),
    )];
    if (seatedIds.length && canMessagePeople()) {
        links.push(_item('fa-solid fa-envelope-open-text', `Message this crew (${seatedIds.length})…`, [], () => {
            _dismissMenu();
            openInNewTab(messagePeopleHref(seatedIds));
        }));
    }
    if (links.length) {
        menu.appendChild(_divider());
        links.forEach((el) => menu.appendChild(el));
    }

    _menuEl = menu;
    document.body.appendChild(menu);
    _positionEl(menu, x, y);
}

/**
 * Right-click menu for a crew column header (3.6.0): the crew's roles, Crew
 * Assignments for the crew, Shift Alerts, and hiding the column (the same
 * as clicking its button in the column bar).
 *
 * @param {HTMLElement} header  .sched-dept-header
 * @param {number} x
 * @param {number} y
 * @returns {void}
 */
function _showCrewHeaderMenu(header, x, y) {
    const deptKey = header.dataset.dept || '';
    const crew = crewByKey(deptKey);

    const menu = document.createElement('div');
    menu.classList.add('sched-ctx-menu');
    const title = document.createElement('div');
    title.classList.add('sched-ctx-header');
    title.textContent = crew?.name || header.textContent?.trim() || 'Crew';
    menu.appendChild(title);

    if (crew?.id && can('department.manage')) {
        menu.appendChild(_item('fa-solid fa-user-tag', 'Crew Roles', [], () => {
            _dismissMenu();
            openInNewTab(crewRolesHref(crew.id));
        }));
    }
    if (crew?.id && can('crews.assign')) {
        menu.appendChild(_item('fa-solid fa-people-group', 'Who Is on This Crew', [], () => {
            _dismissMenu();
            openInNewTab(crewAssignmentsHref(crew.id));
        }));
    }
    if (can('alerts.manageShiftAlerts')) {
        menu.appendChild(_item('fa-solid fa-bell', 'Shift Alerts', [], () => {
            _dismissMenu();
            openInNewTab('/oversight/tools/shift-alerts');
        }));
    }
    if (menu.children.length > 1) menu.appendChild(_divider());
    menu.appendChild(_item('fa-solid fa-eye-slash', 'Hide This Column', [], () => {
        _dismissMenu();
        document.dispatchEvent(new CustomEvent('scheduler:hideCrew', { detail: { deptKey } }));
    }));

    _menuEl = menu;
    document.body.appendChild(menu);
    _positionEl(menu, x, y);
}

/**
 * Open the meet-up editor for a shift block.
 *
 * @param {{ assignmentId: number, shiftLabel: string, locationName: string,
 *           startTime: string, conventionDate: string }} info  From _shiftBlockInfo
 * @param {boolean} canManage  May add, edit and delete (rendezvous.manage)
 * @param {number} x
 * @param {number} y
 * @returns {void}
 */
function _openRvFromBlock(info, canManage, x, y) {
    openRendezvousPanel({
        assignmentId: info.assignmentId,
        shiftLabel: info.shiftLabel,
        locationName: info.locationName || 'Location',
        startTime: info.startTime,
        conventionDate: info.conventionDate,
        canCreate: canManage,
        canEdit:   canManage,
        canDelete: canManage,
        anchorX:   x,
        anchorY:   y,
        // The editor keeps its own cache current, so the next menu's label
        // ("Add" or "View / edit") is right without a reload.
        onUpdate:  () => {},
    });
}

/**
 * @typedef {{ shiftName:string, dept:string, deptName:string, startMins:number, endMins:number }} GridAssignment
 */

/**
 * @param {number} volId
 * @returns {GridAssignment[]}
 */
function _getGridAssignments(volId) {
    return Array.from(
        document.querySelectorAll(`.scheduler-calendar .name-pill[data-id="${volId}"]`),
    ).map((pill) => {
        const dz    = pill.parentElement;
        const block = dz?.closest('.sched-shift-block');
        return {
            shiftName:  block?.querySelector('.sched-shift-header')?.textContent?.trim() || '—',
            dept:       block?.dataset.department || '',
            deptName:   _deptName(block?.dataset.department),
            startMins:  Number(dz?.dataset.shiftStartMins || 0),
            endMins:    Number(dz?.dataset.shiftEndMins   || 0),
        };
    }).sort((a, b) => a.startMins - b.startMins);
}

/**
 * @param {string}           volName
 * @param {GridAssignment[]} assignments
 * @returns {void}
 */
function _showAssignmentsPanel(volName, assignments) {
    _dismissPanel();

    const panel = document.createElement('div');
    panel.classList.add('sched-assign-panel');

    const hdr = document.createElement('div');
    hdr.classList.add('sched-assign-panel-header');
    const ttl = document.createElement('span');
    ttl.textContent = `Today — ${volName}`;
    const closeBtn = document.createElement('button');
    closeBtn.classList.add('sched-assign-panel-close');
    closeBtn.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); _dismissPanel(); });
    hdr.appendChild(ttl);
    hdr.appendChild(closeBtn);
    panel.appendChild(hdr);

    if (assignments.length === 0) {
        const empty = document.createElement('p');
        empty.classList.add('sched-assign-panel-empty');
        empty.textContent = 'No shifts assigned yet today.';
        panel.appendChild(empty);
    } else {
        const byDept = {};
        for (const a of assignments) (byDept[a.dept] = byDept[a.dept] || []).push(a);

        for (const [dept, shifts] of Object.entries(byDept)) {
            const deptBlock = document.createElement('div');
            deptBlock.classList.add('sched-assign-dept');

            const deptLbl = document.createElement('div');
            deptLbl.classList.add('sched-assign-dept-label');
            deptLbl.textContent = _deptName(dept);
            deptBlock.appendChild(deptLbl);

            for (const s of shifts) {
                const row = document.createElement('div');
                row.classList.add('sched-assign-row');

                const nameEl = document.createElement('span');
                nameEl.classList.add('sched-assign-shift');
                nameEl.textContent = s.shiftName;

                const timeEl = document.createElement('span');
                timeEl.classList.add('sched-assign-time');
                timeEl.textContent = `${_fmtMins(s.startMins)} – ${_fmtMins(s.endMins)}`;

                row.appendChild(nameEl);
                row.appendChild(timeEl);
                deptBlock.appendChild(row);
            }
            panel.appendChild(deptBlock);
        }
    }

    document.body.appendChild(panel);
    _panelEl = panel;
    if (_lastPos) _positionEl(panel, _lastPos.x, _lastPos.y);
}

// ─────────────────────────────────────────────
//  Highlight on grid
// ─────────────────────────────────────────────

/**
 * Highlight a person's shifts on the grid. 3.12.1: the same highlight as
 * Schedule Analysis' Fix links and the back-to-back stepper — outlined
 * pills and shift blocks, scrolled into view, with the spotlight on their
 * earliest shift (schedulerChains.js highlightVolunteer()). The old flash
 * stays as the fallback when fixHandoff.js isn't on the page.
 *
 * @param {number} volId
 * @returns {void}
 */
function _highlightAssignments(volId) {
    if (window.FixHandoff?.highlight) {
        highlightVolunteer(volId);
        return;
    }
    const blocks = new Set(
        Array.from(
            document.querySelectorAll(`.scheduler-calendar .name-pill[data-id="${volId}"]`),
        ).map((p) => p.closest('.sched-shift-block')).filter(Boolean),
    );
    blocks.forEach((block) => {
        block.classList.add('sched-highlight-flash');
        block.addEventListener('animationend', () => block.classList.remove('sched-highlight-flash'), { once: true });
    });
}

// ─────────────────────────────────────────────
//  Remove from slot
// ─────────────────────────────────────────────

/**
 * Remove a slot pill (clone) from its DZ, firing the full unassign pipeline
 * (conflict untrack + DB delete). The original pool pill is untouched.
 *
 * @param {HTMLElement} pill - The clone inside the DZ.
 * @returns {void}
 */
function _removePillFromSlot(pill) {
    const fromDz = pill.parentElement;
    if (!fromDz?.classList.contains('scheduler-dropzone')) return;

    // Clone — just remove it; original pool pill is still in pool
    unbindDraggable(pill);
    pill.remove();

    document.dispatchEvent(new CustomEvent('scheduler:slotUnassigned', {
        detail: { pill, fromDz, record: true },
    }));
}

// ─────────────────────────────────────────────
//  Change role / duty (3.4.0)
// ─────────────────────────────────────────────

/**
 * "Move to <role>" items for a pill in a seat: one per other role at the
 * same location, in grid order. Each moves the pill to that role's first
 * empty seat as if it had been dragged there (movePillToSeat()), so the
 * crew box, role box and conflict box run as usual; a role with no empty
 * seat is shown greyed out.
 *
 * @param {HTMLElement} pill
 * @returns {HTMLButtonElement[]}
 */
function _changeRoleItems(pill) {
    const dz = pill.parentElement;
    const area = dz?.closest('.sched-dropzone-area');
    const current = roleOfDz(dz);
    if (!area || !current) return [];
    /** @type {HTMLButtonElement[]} */
    const items = [];
    for (const group of area.querySelectorAll('.sched-role-group')) {
        const firstSeat = group.querySelector('.scheduler-dropzone');
        const role = roleOfDz(firstSeat);
        if (!role || role.id === current.id) continue;
        const empty = firstSeat ? findEmptySeatOfRole(firstSeat) : null;
        const item = _item(
            'fa-solid fa-user-tag',
            `Move to ${role.name}`,
            empty ? [] : ['muted'],
            empty ? () => { movePillToSeat(pill, empty); } : null,
        );
        if (!empty) item.title = `No empty ${role.name} seat here`;
        items.push(item);
    }
    return items;
}

/**
 * The duty box (3.4.0): set or clear the per-person detail for one seat,
 * e.g. "east entrance" (at most 200 characters). Saved at once; shown on
 * the pill's tooltip (setPillDuty()).
 *
 * @param {HTMLElement} pill
 * @param {number} seatId  shift_slot_assignments.id
 * @returns {void}
 */
function _showDutyModal(pill, seatId) {
    const role = roleOfDz(pill.parentElement);
    const modalEl = document.createElement('div');
    modalEl.className = 'modal fade';
    modalEl.setAttribute('tabindex', '-1');
    modalEl.setAttribute('aria-labelledby', 'sched-duty-title');

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modal-dialog-centered';
    const form = document.createElement('form');
    form.className = 'modal-content';
    form.noValidate = true;

    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('h5');
    title.className = 'modal-title';
    title.id = 'sched-duty-title';
    title.textContent = `Duty — ${pillFirstLast(pill)}`;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn-close';
    close.setAttribute('data-bs-dismiss', 'modal');
    close.setAttribute('aria-label', 'Close');
    header.append(title, close);

    const body = document.createElement('div');
    body.className = 'modal-body';
    const label = document.createElement('label');
    label.className = 'form-label';
    label.htmlFor = 'sched-duty-input';
    label.textContent = role ? `What they do as ${role.name} on this shift` : 'What they do on this shift';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control';
    input.id = 'sched-duty-input';
    input.maxLength = 200;
    input.placeholder = 'e.g. East entrance';
    input.value = pill.dataset.duty || '';
    const help = document.createElement('div');
    help.className = 'form-text';
    help.textContent = 'Leave empty to clear it. Shown with their schedule.';
    const err = document.createElement('div');
    err.className = 'text-danger small mt-2 d-none';
    body.append(label, input, help, err);

    const footer = document.createElement('div');
    footer.className = 'modal-footer';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-outline-secondary';
    cancel.setAttribute('data-bs-dismiss', 'modal');
    cancel.textContent = 'Cancel';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn btn-primary';
    save.textContent = 'Save';
    footer.append(cancel, save);

    form.append(header, body, footer);
    dialog.append(form);
    modalEl.append(dialog);
    document.body.appendChild(modalEl);

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        save.disabled = true;
        err.classList.add('d-none');
        try {
            const res = await fetch(`/api/scheduler/slots/${seatId}/duty`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'csrf-token': document.querySelector('meta[name="csrf-token"]')?.content || '',
                },
                body: JSON.stringify({ duty: input.value }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) throw new Error(data.error || 'Could not save the duty.');
            setPillDuty(pill, data.duty);
            bootstrap.Modal.getInstance(modalEl)?.hide();
        } catch (ex) {
            err.textContent = ex instanceof Error ? ex.message : String(ex);
            err.classList.remove('d-none');
            save.disabled = false;
        }
    });
    modalEl.addEventListener('shown.bs.modal', () => input.focus());
    modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove());
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// ─────────────────────────────────────────────
//  Dismiss helpers
// ─────────────────────────────────────────────

function _dismissMenu()  { _menuEl?.remove();  _menuEl  = null; }
function _dismissPanel() {
  _panelEl?.remove();
  _panelEl = null;
  if (_overlayKeyHandler) {
    document.removeEventListener("keydown", _overlayKeyHandler);
    _overlayKeyHandler = null;
  }
}
// ─────────────────────────────────────────────
//  Utilities
// ─────────────────────────────────────────────

/**
 * @param {HTMLElement} el
 * @param {number}      x
 * @param {number}      y
 */
/**
 * Position a floating panel near a click coordinate, clamping to viewport.
 * Double rAF ensures the browser has completed layout with actual content
 * before measuring — single rAF fires before dynamic content is painted.
 *
 * @param {HTMLElement} el
 * @param {number}      x
 * @param {number}      y
 * @returns {void}
 */
function _positionEl(el, x, y) {
    el.style.position = 'fixed';
    el.style.left     = `${x}px`;
    el.style.top      = `${y}px`;
    el.style.zIndex   = '9999';
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const r  = el.getBoundingClientRect();
        if (r.right  > window.innerWidth  - 8) el.style.left = `${x - r.width}px`;
        if (r.bottom > window.innerHeight - 8) el.style.top  = `${Math.max(8, y - r.height)}px`;
    }));
}

/** @param {number} mins @returns {string} */
function _fmtMins(mins) {
    if (!mins && mins !== 0) return '—';
    const h = Math.floor(mins / 60), m = mins % 60, ap = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ap}`;
}

/**
 * A crew's name from its key, as set on crew setup (3.3.0; was a fixed
 * list that missed Desk).
 *
 * @param {string|undefined} key
 * @returns {string}
 */
function _deptName(key) { return crewByKey(key)?.name || key || 'Unknown crew'; }
