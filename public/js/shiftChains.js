/**
 * @file shiftChains.js
 * @description Back-to-back shifts and long stretches (3.12.0, TODO #1).
 * Pure functions with no DOM access, shared by the Scheduler page
 * (schedulerDomActions.js) and the server (lib/scheduleAnalyzer.js imports
 * this file), so both decide the same way.
 *
 * Terms:
 *   - Back-to-back: two of a person's placements on one day that don't
 *     overlap, the second starting at most `gap` minutes after the first
 *     ends (the department's back-to-back gap, Department Settings).
 *   - Stays on: a back-to-back pair on the same crew and location with no
 *     gap at all — the person simply carries on. Shown quietly, not a
 *     finding.
 *   - Long stretch: a run of two or more placements, each touching,
 *     overlapping or back-to-back with the run so far, longer than the
 *     crews' long-stretch limit (Crews form, hours; 0 = no limit).
 *
 * Times are minutes from midnight. Shifts never run past midnight (Timelines
 * refuses end <= start), so no day wrap is handled.
 */

/** Department default for the back-to-back gap, in minutes. */
export const BACK_TO_BACK_DEFAULT_GAP = 15;

/** Crew default for the long-stretch limit, in hours. */
export const LONG_STRETCH_DEFAULT_HOURS = 6;

/**
 * @typedef {object} Placement
 * @property {number} start                 Minutes from midnight
 * @property {number} end                   Minutes from midnight
 * @property {string} crew                  Crew key (scheduler_categories.dept_key)
 * @property {number|string|null} location  Location id (locations_tasks.id), null when unknown
 * @property {*} [ref]                      Caller's own reference (a drop zone, a shift row …)
 */

/**
 * @typedef {object} Link
 * @property {Placement} other
 * @property {"back_to_back"|"stays_on"} kind
 * @property {number} gap                   Minutes between the two
 * @property {"before"|"after"} side        Where `other` sits relative to the target
 */

/**
 * @typedef {object} Stretch
 * @property {number} start
 * @property {number} end
 * @property {number} minutes               end - start
 * @property {number} limitHours            The limit that was exceeded
 * @property {Placement[]} members          In start order
 */

/**
 * Whether a value is a whole number of minutes the back-to-back gap allows.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidGapMinutes(value) {
    return Number.isInteger(value) && value >= 0 && value <= 60;
}

/**
 * Whether a value is a whole number of hours the long-stretch limit allows
 * (0 = no limit).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidLongStretchHours(value) {
    return Number.isInteger(value) && value >= 0 && value <= 24;
}

/**
 * How placement `b` follows placement `a`, or null when it doesn't: they
 * overlap, `b` starts before `a` ends, or the gap is wider than allowed.
 *
 * @param {Placement} a  The earlier placement
 * @param {Placement} b  The later placement
 * @param {number} gapMinutes
 * @returns {{ kind: "back_to_back"|"stays_on", gap: number }|null}
 */
export function linkBetween(a, b, gapMinutes) {
    if (b.start < a.end) return null;
    const gap = b.start - a.end;
    if (gap > gapMinutes) return null;
    const sameSpot =
        gap === 0 &&
        a.crew === b.crew &&
        a.location != null &&
        String(a.location) === String(b.location);
    return { kind: sameSpot ? "stays_on" : "back_to_back", gap };
}

/**
 * The placements that come right before or right after `target`.
 *
 * @param {Placement} target
 * @param {Placement[]} others  The person's other placements that day
 * @param {number} gapMinutes
 * @returns {Link[]}
 */
export function linksFor(target, others, gapMinutes) {
    /** @type {Link[]} */
    const out = [];
    for (const other of others) {
        if (other === target) continue;
        if (other.end <= target.start) {
            const link = linkBetween(other, target, gapMinutes);
            if (link) out.push({ other, ...link, side: "before" });
        } else if (other.start >= target.end) {
            const link = linkBetween(target, other, gapMinutes);
            if (link) out.push({ other, ...link, side: "after" });
        }
    }
    return out.sort((x, y) => x.other.start - y.other.start);
}

/**
 * Runs of placements longer than their crews allow. A run is two or more
 * placements, each starting no later than `gap` minutes after the run so
 * far ends. Its limit is the highest of its crews' limits; a crew with no
 * limit (0) anywhere in the run means the run has none.
 *
 * @param {Placement[]} placements  One person's placements on one day
 * @param {number} gapMinutes
 * @param {(crew: string) => number} limitHoursFor  A crew's limit in hours (0 = none)
 * @returns {Stretch[]}
 */
export function longStretches(placements, gapMinutes, limitHoursFor) {
    const sorted = [...placements].sort((a, b) => a.start - b.start || a.end - b.end);
    /** @type {Array<{ start: number, end: number, members: Placement[] }>} */
    const runs = [];
    for (const p of sorted) {
        const run = runs[runs.length - 1];
        if (run && p.start <= run.end + gapMinutes) {
            run.members.push(p);
            run.end = Math.max(run.end, p.end);
        } else {
            runs.push({ start: p.start, end: p.end, members: [p] });
        }
    }
    /** @type {Stretch[]} */
    const out = [];
    for (const run of runs) {
        if (run.members.length < 2) continue;
        const limits = run.members.map((m) => Number(limitHoursFor(m.crew)) || 0);
        if (limits.some((h) => h <= 0)) continue;
        const limitHours = Math.max(...limits);
        const minutes = run.end - run.start;
        if (minutes > limitHours * 60) {
            out.push({ start: run.start, end: run.end, minutes, limitHours, members: run.members });
        }
    }
    return out;
}

/**
 * Hours as written in a message: whole hours plain ("8"), others to one
 * decimal ("7.5").
 *
 * @param {number} minutes
 * @returns {string}
 */
export function formatHours(minutes) {
    const hours = minutes / 60;
    return Number.isInteger(hours) ? String(hours) : hours.toFixed(1);
}

/**
 * A time as "h:mm AM/PM".
 *
 * @param {number} minutes  Minutes from midnight
 * @returns {string}
 */
export function formatClock(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/**
 * Fill a message's {placeholders} (same rule as lib/customMessages.js
 * fillTemplate: null / undefined fill as "", unknown names stay as typed).
 *
 * @param {string} body
 * @param {Record<string, string|number|null|undefined>} values
 * @returns {string}
 */
export function fillTemplate(body, values) {
    return String(body ?? "").replace(/\{(\w+)\}/g, (whole, name) =>
        Object.prototype.hasOwnProperty.call(values, name) ? String(values[name] ?? "") : whole,
    );
}
