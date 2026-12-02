/**
 * @file schedulerChains.js
 * @description Back-to-back shifts and long stretches on the Scheduler grid
 * (3.12.0, TODO #1). The rules are in shiftChains.js (shared with Schedule
 * Analysis); this module draws them:
 *   - badges on a placed person's pills: "back-to-back" (another of their
 *     shifts at a different location or crew starts or ends within the
 *     department's back-to-back gap), "stays on" (same crew and location,
 *     no gap — quiet) and "long stretch" (a run longer than the crews'
 *     limit);
 *   - a short note when someone is dropped into a back-to-back shift or a
 *     long stretch (never blocks the drop);
 *   - a day-banner button counting the people with back-to-back shifts and
 *     long stretches; each click steps to the next person (3.12.1), with
 *     ‹ › to go back and forth, and highlights their shifts (spotlight on
 *     the first, fixHandoff.js).
 *
 * Settings and wording come from the page (`#schedulerBackToBackJson`:
 * the department's gap and the custom messages scheduler.back_to_back,
 * scheduler.stays_on, scheduler.long_stretch); each crew's long-stretch
 * limit from schedulerCrews.js.
 */

import {
    BACK_TO_BACK_DEFAULT_GAP,
    LONG_STRETCH_DEFAULT_HOURS,
    linksFor,
    longStretches,
    formatHours,
    formatClock,
    fillTemplate,
} from "./shiftChains.js";
import { placementsOf } from "./schedulerConflicts.js";
import { crewByKey } from "./schedulerCrews.js";
import { showToast } from "./schedulerNav.js";
import { pillFirstLast } from "./schedulerRoles.js";

/** Built-in wording, used only when the page sent none. */
const FALLBACK_MESSAGES = Object.freeze({
    backToBack: "Back-to-back: {other} ({time}) is right {when} this shift, {gap} min apart.",
    staysOn: "Stays on: {other} ({time}) is right {when} this shift, same location.",
    longStretch: "Long stretch: on duty {start} – {end} ({hours} h) with no real break. The limit is {limit} h.",
});

/** Badge classes this module owns (removed and redrawn together). */
const BADGE_CLASSES = ["pill-b2b-badge", "pill-stays-on-badge", "pill-long-stretch-badge"];

/**
 * The page's settings and wording.
 * @type {{ gapMinutes: number, messages: { backToBack: string, staysOn: string, longStretch: string } }}
 */
const _config = (() => {
    let raw = null;
    try {
        raw = JSON.parse(document.getElementById("schedulerBackToBackJson")?.textContent || "null");
    } catch (err) {
        console.error("[scheduler] back-to-back JSON error:", err);
    }
    const gap = Number(raw?.gapMinutes);
    return {
        gapMinutes: Number.isInteger(gap) && gap >= 0 ? gap : BACK_TO_BACK_DEFAULT_GAP,
        messages: {
            backToBack: typeof raw?.messages?.backToBack === "string" ? raw.messages.backToBack : FALLBACK_MESSAGES.backToBack,
            staysOn: typeof raw?.messages?.staysOn === "string" ? raw.messages.staysOn : FALLBACK_MESSAGES.staysOn,
            longStretch: typeof raw?.messages?.longStretch === "string" ? raw.messages.longStretch : FALLBACK_MESSAGES.longStretch,
        },
    };
})();

/**
 * A crew's long-stretch limit in hours (0 = no limit).
 *
 * @param {string} crewKey
 * @returns {number}
 */
function _limitFor(crewKey) {
    const hours = crewByKey(crewKey)?.longStretchHours;
    return Number.isInteger(hours) ? hours : LONG_STRETCH_DEFAULT_HOURS;
}

/**
 * The shift block a drop zone sits in.
 *
 * @param {Element} dz
 * @returns {HTMLElement|null}
 */
function _blockOf(dz) {
    return /** @type {HTMLElement|null} */ (dz.closest(".sched-shift-block"));
}

/**
 * A volunteer's placements for the day as shiftChains.js Placements, with
 * the drop zone as `ref`.
 *
 * @param {number} volId
 * @returns {import("./shiftChains.js").Placement[]}
 */
function _placements(volId) {
    return placementsOf(volId)
        .filter((p) => Number.isFinite(p.shiftStart) && Number.isFinite(p.shiftEnd) && p.shiftEnd > p.shiftStart)
        .map((p) => {
            const block = _blockOf(p.dzEl);
            return {
                start: p.shiftStart,
                end: p.shiftEnd,
                crew: block?.dataset.department || "",
                location: block?.dataset.locationId || null,
                ref: p.dzEl,
            };
        });
}

/**
 * "Crew · Shift at Location" for a placement, as {other} in the messages.
 *
 * @param {import("./shiftChains.js").Placement} p
 * @returns {{ other: string, crew: string, shiftType: string, location: string }}
 */
function _describe(p) {
    const block = _blockOf(p.ref);
    const crew = crewByKey(p.crew)?.name || p.crew || "";
    const shiftType = block?.querySelector(".sched-shift-header")?.textContent?.trim() || "";
    const location = block?.dataset.locationName || "";
    const other = [crew, shiftType].filter(Boolean).join(" · ") + (location ? ` at ${location}` : "");
    return { other, crew, shiftType, location };
}

/**
 * What a volunteer's placements say, per drop zone: back-to-back and
 * stays-on lines, and the long stretches each is part of.
 *
 * @param {number} volId
 * @returns {Map<Element, { backToBack: string[], staysOn: string[], longStretch: string[] }>}
 */
function _notesFor(volId) {
    const placements = _placements(volId);
    /** @type {Map<Element, { backToBack: string[], staysOn: string[], longStretch: string[] }>} */
    const notes = new Map();
    const entry = (dz) => {
        if (!notes.has(dz)) notes.set(dz, { backToBack: [], staysOn: [], longStretch: [] });
        return notes.get(dz);
    };

    for (const p of placements) {
        for (const link of linksFor(p, placements, _config.gapMinutes)) {
            const d = _describe(link.other);
            const values = {
                ...d,
                when: link.side,
                time: `${formatClock(link.other.start)} – ${formatClock(link.other.end)}`,
                gap: link.gap,
            };
            if (link.kind === "stays_on") {
                const text = fillTemplate(_config.messages.staysOn, values).trim();
                if (text) entry(p.ref).staysOn.push(text);
            } else {
                const text = fillTemplate(_config.messages.backToBack, values).trim();
                if (text) entry(p.ref).backToBack.push(text);
            }
        }
    }

    for (const st of longStretches(placements, _config.gapMinutes, _limitFor)) {
        const text = fillTemplate(_config.messages.longStretch, {
            start: formatClock(st.start),
            end: formatClock(st.end),
            hours: formatHours(st.minutes),
            limit: st.limitHours,
            shifts: st.members.length,
        }).trim();
        if (!text) continue;
        for (const m of st.members) entry(m.ref).longStretch.push(text);
    }
    return notes;
}

/**
 * The pill's badge row, created when missing (same row the conflict badges
 * use).
 *
 * @param {HTMLElement} pill
 * @returns {HTMLElement}
 */
function _badgeRow(pill) {
    let row = /** @type {HTMLElement|null} */ (pill.querySelector(".pill-badge-row"));
    if (!row) {
        row = document.createElement("div");
        row.classList.add("pill-badge-row");
        pill.appendChild(row);
    }
    return row;
}

/**
 * Add one badge to a pill.
 *
 * @param {HTMLElement} pill
 * @param {string} cls       Badge class
 * @param {string} icon      Font Awesome icon name
 * @param {string[]} lines   Tooltip lines
 * @returns {void}
 */
function _addBadge(pill, cls, icon, lines) {
    const badge = document.createElement("span");
    badge.classList.add(cls);
    const i = document.createElement("i");
    i.className = `fa-solid ${icon}`;
    i.setAttribute("aria-hidden", "true");
    badge.appendChild(i);
    const title = lines.join("\n");
    badge.title = title;
    badge.setAttribute("aria-label", title);
    _badgeRow(pill).appendChild(badge);
}

/**
 * Redraw the back-to-back, stays-on and long-stretch badges on every placed
 * pill of one volunteer. Call after the conflict badges are redrawn (they
 * share the badge row).
 *
 * @param {number} volId
 * @returns {void}
 */
export function applyChainBadges(volId) {
    const notes = _notesFor(volId);
    document
        .querySelectorAll(`.scheduler-calendar .name-pill[data-id="${volId}"]`)
        .forEach((node) => {
            const pill = /** @type {HTMLElement} */ (node);
            BADGE_CLASSES.forEach((cls) => pill.querySelector(`.${cls}`)?.remove());
            const dz = pill.parentElement;
            if (!dz?.classList.contains("scheduler-dropzone")) return;
            const n = notes.get(dz);
            if (!n) return;
            if (n.backToBack.length) _addBadge(pill, "pill-b2b-badge", "fa-person-running", n.backToBack);
            if (n.longStretch.length) _addBadge(pill, "pill-long-stretch-badge", "fa-hourglass-half", n.longStretch);
            if (n.staysOn.length) _addBadge(pill, "pill-stays-on-badge", "fa-link", n.staysOn);
        });
    _scheduleSummary();
}

/**
 * After a drop: a short note when the new placement is back-to-back with
 * another of the person's shifts or part of a long stretch. Never blocks.
 *
 * @param {number} volId
 * @param {Element} dz        The drop zone just filled
 * @param {string} volName    "First Last"
 * @returns {void}
 */
export function noteDrop(volId, dz, volName) {
    const n = _notesFor(volId).get(dz);
    if (!n) return;
    const lines = [...n.backToBack, ...n.longStretch];
    if (!lines.length) return;
    showToast(`${volName}: ${lines.join(" ")}`, "info");
}

// ── Day banner summary ─────────────────────────────────────────────────────

/** Pending summary redraw. @type {number|null} */
let _summaryFrame = null;

/**
 * Redraw the banner summary once per frame (badges are redrawn once per
 * person while a day loads).
 *
 * @returns {void}
 */
function _scheduleSummary() {
    if (_summaryFrame !== null) return;
    _summaryFrame = window.requestAnimationFrame(() => {
        _summaryFrame = null;
        refreshChainSummary();
    });
}

/** Classes of the badges the banner steps through. */
const FLAGGED = ["pill-b2b-badge", "pill-long-stretch-badge"];

/**
 * Stepping state (3.12.1): the people the banner steps through, in order,
 * and which one is shown (-1 = none yet).
 * @type {{ people: string[], index: number }}
 */
const _step = { people: [], index: -1 };

/**
 * Placed pills with a back-to-back or long-stretch badge.
 *
 * @returns {HTMLElement[]}
 */
function _flaggedPills() {
    const selector = FLAGGED.map((c) => `.scheduler-calendar .name-pill .${c}`).join(", ");
    const pills = [...document.querySelectorAll(selector)]
        .map((badge) => /** @type {HTMLElement|null} */ (badge.closest(".name-pill")))
        .filter(Boolean);
    return [...new Set(pills)];
}

/**
 * Start time of the shift a pill sits in (minutes), for ordering.
 *
 * @param {HTMLElement} pill
 * @returns {number}
 */
function _startOf(pill) {
    return Number(pill.closest(".scheduler-dropzone")?.getAttribute("data-shift-start-mins")) || 0;
}

/**
 * The flagged people in order: earliest flagged shift first, then name.
 *
 * @param {HTMLElement[]} pills
 * @returns {string[]} Volunteer ids
 */
function _orderPeople(pills) {
    /** @type {Map<string, { start: number, name: string }>} */
    const first = new Map();
    for (const pill of pills) {
        const id = pill.getAttribute("data-id");
        if (!id) continue;
        const start = _startOf(pill);
        const seen = first.get(id);
        if (!seen || start < seen.start) first.set(id, { start, name: pillFirstLast(pill) });
    }
    return [...first.entries()]
        .sort((a, b) => a[1].start - b[1].start || a[1].name.localeCompare(b[1].name))
        .map(([id]) => id);
}

/**
 * Make a small banner button.
 *
 * @param {string} cls
 * @param {string} label   Text, or "" for an icon-only button
 * @param {string} title
 * @param {() => void} onClick
 * @param {string} [icon]  Font Awesome icon name
 * @returns {HTMLButtonElement}
 */
function _navButton(cls, label, title, onClick, icon) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cls;
    btn.title = title;
    btn.setAttribute("aria-label", title);
    if (icon) {
        const i = document.createElement("i");
        i.className = `fa-solid ${icon}`;
        i.setAttribute("aria-hidden", "true");
        btn.appendChild(i);
    }
    if (label) btn.append(label);
    btn.addEventListener("click", onClick);
    return btn;
}

/**
 * Show or update the banner's stepper: "N back-to-back · M long stretches"
 * before the first click, then "Name · 2 of N", with ‹ › around it.
 *
 * @returns {void}
 */
export function refreshChainSummary() {
    const banner = document.querySelector("#schedulerBannerSlot .scheduler-day-banner");
    if (!banner) return;
    const pills = _flaggedPills();
    const b2b = new Set();
    const long = new Set();
    for (const pill of pills) {
        const id = pill.getAttribute("data-id");
        if (pill.querySelector(".pill-b2b-badge")) b2b.add(id);
        if (pill.querySelector(".pill-long-stretch-badge")) long.add(id);
    }

    // Keep showing the same person if they are still flagged.
    const current = _step.index >= 0 ? _step.people[_step.index] : null;
    _step.people = _orderPeople(pills);
    _step.index = current ? _step.people.indexOf(current) : -1;

    let nav = /** @type {HTMLElement|null} */ (banner.querySelector(".sched-chain-nav"));
    if (!_step.people.length) {
        nav?.remove();
        return;
    }
    if (!nav) {
        nav = document.createElement("span");
        nav.className = "sched-chain-nav";
        const findings = banner.querySelector(".sched-findings-link");
        if (findings) findings.before(nav);
        else banner.appendChild(nav);
    }

    const parts = [];
    if (b2b.size) parts.push(`${b2b.size} back-to-back`);
    if (long.size) parts.push(`${long.size} long stretch${long.size === 1 ? "" : "es"}`);
    const counts = parts.join(" · ");
    const n = _step.people.length;

    let label = counts;
    if (_step.index >= 0) {
        const id = _step.people[_step.index];
        const pill = pills.find((p) => p.getAttribute("data-id") === id);
        label = `${pill ? pillFirstLast(pill) : "Volunteer"} · ${_step.index + 1} of ${n}`;
    }

    const main = _navButton(
        "sched-chain-summary",
        label,
        `${counts} today. Click to go to the next person and highlight their shifts.`,
        () => _go(1),
        "fa-person-running",
    );
    main.querySelector("i")?.classList.add("me-1");
    const children = [main];
    if (n > 1) {
        children.unshift(_navButton("sched-chain-step", "", "Previous person", () => _go(-1), "fa-chevron-left"));
        children.push(_navButton("sched-chain-step", "", "Next person", () => _go(1), "fa-chevron-right"));
    }
    nav.replaceChildren(...children);
}

/**
 * Step to the next (1) or previous (-1) person and highlight them.
 *
 * @param {1|-1} dir
 * @returns {void}
 */
function _go(dir) {
    const n = _step.people.length;
    if (!n) return;
    _step.index = _step.index < 0
        ? (dir > 0 ? 0 : n - 1)
        : (_step.index + dir + n) % n;
    _highlightPerson(_step.people[_step.index]);
    refreshChainSummary();
    // Keep the keyboard where it was (the buttons are redrawn).
    const nav = document.querySelector("#schedulerBannerSlot .sched-chain-nav");
    const again = nav?.querySelector(dir > 0 && n > 1 ? ".sched-chain-step:last-child" : ".sched-chain-summary");
    /** @type {HTMLElement|null} */ (again)?.focus({ preventScroll: true });
}

/**
 * Highlight one person's back-to-back and long-stretch pills and their
 * shift blocks.
 *
 * @param {string} volId
 * @returns {void}
 */
function _highlightPerson(volId) {
    highlightVolunteer(volId, { onlyFlagged: true });
}

/**
 * Highlight a person's placed pills and their shift blocks on the grid
 * (3.12.1; also the name menu's Highlight on Grid): the pill outline is
 * drawn inside the pill, the block outline is never clipped, and the
 * spotlight (fixHandoff.js) lands on their earliest shift. Earlier
 * highlights are cleared first.
 *
 * @param {string|number} volId
 * @param {{ onlyFlagged?: boolean }} [options]
 *        onlyFlagged: just their back-to-back / long-stretch pills.
 * @returns {boolean} False when the person has nothing on the grid.
 */
export function highlightVolunteer(volId, options = {}) {
    document.querySelectorAll(".scheduler-calendar .fix-target").forEach((el) => {
        el.classList.remove("fix-target", "fix-target-pulse");
    });
    const id = String(volId);
    const source = options.onlyFlagged
        ? _flaggedPills()
        : [...document.querySelectorAll(`.scheduler-calendar .name-pill[data-id="${id}"]`)];
    const pills = source
        .filter((p) => p.getAttribute("data-id") === id && p.closest(".scheduler-dropzone"))
        .sort((a, b) => _startOf(a) - _startOf(b));
    if (!pills.length) return false;
    const blocks = [...new Set(pills.map((p) => p.closest(".sched-shift-block")).filter(Boolean))];
    const targets = [...pills, ...blocks];
    const container = document.getElementById("schedulerMain");
    if (window.FixHandoff?.highlight) {
        window.FixHandoff.highlight(targets, container);
    } else {
        pills[0].scrollIntoView({ block: "center", inline: "center" });
    }
    return true;
}
