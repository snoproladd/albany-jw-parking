/**
 * @file public/js/roleStandardsCore.js
 * @description Role standards (3.16.0): who may serve in a role, as "ways
 * in". Shared by the server (lib/roleStandards.js) and the browser (the
 * Department Settings Roles tab and the Scheduler), so both check people
 * the same way.
 *
 * Standards are a list of ways in. A way in is a set of conditions that
 * must all hold; a person qualifies through any one way in. An empty list
 * means anyone.
 *
 * A way in:
 *   {
 *     gender:      'male' | 'female' | null,   brother / sister
 *     minAge:      number | null,              age on the first convention day
 *     maxAge:      number | null,
 *     assignments: string[],                   any one of ASSIGNMENT keys
 *     minStamina:  number | null,              1–5
 *     standing:    'good' | 'exemplary' | null
 *   }
 *
 * A person:
 *   {
 *     age:         number | null,
 *     gender:      'male' | 'female' | null,
 *     stamina:     number | null,
 *     assignments: string[],                   the ASSIGNMENT keys they hold
 *     standing:    'good' | 'exemplary' | null
 *   }
 *
 * Nothing here talks to anyone: a person who doesn't fit is only flagged.
 */

/**
 * Spiritual assignments, by their volunteer_in column name.
 * @type {ReadonlyArray<{ key: string, label: string }>}
 */
export const ASSIGNMENTS = Object.freeze([
    Object.freeze({ key: "elder", label: "Elder" }),
    Object.freeze({ key: "minServ", label: "Ministerial servant" }),
    Object.freeze({ key: "regPioneer", label: "Regular pioneer" }),
    Object.freeze({ key: "auxPioneer", label: "Auxiliary pioneer" }),
    Object.freeze({ key: "specPioneer", label: "Special pioneer" }),
    Object.freeze({ key: "sfs", label: "SFS" }),
]);

/** Standing labels and rank (higher meets lower). */
export const STANDINGS = Object.freeze({
    good: Object.freeze({ label: "Good standing", rank: 1 }),
    exemplary: Object.freeze({ label: "Exemplary", rank: 2 }),
});

/** Stamina labels, as asked at sign-up. */
export const STAMINA_LABELS = Object.freeze(["Poor", "Fair", "Average", "Good", "Excellent"]);

/** At most this many ways in per set of standards. */
export const MAX_WAYS = 10;

/**
 * Whole number in a range, or null when empty.
 *
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {number|null|undefined}  undefined when given but invalid.
 */
function wholeOrNull(value, min, max) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) return undefined;
    return n;
}

/**
 * Check and tidy a list of ways in (from a form or the database).
 *
 * @param {unknown} input
 * @returns {{ ok: true, ways: object[] } | { ok: false, error: string }}
 */
export function normalizeWays(input) {
    if (input === null || input === undefined) return { ok: true, ways: [] };
    if (!Array.isArray(input)) return { ok: false, error: "Standards must be a list of ways in." };
    if (input.length > MAX_WAYS) return { ok: false, error: `At most ${MAX_WAYS} ways in.` };
    const keys = new Set(ASSIGNMENTS.map((a) => a.key));
    const ways = [];
    for (let i = 0; i < input.length; i++) {
        const w = /** @type {any} */ (input[i]) || {};
        const n = i + 1;
        const gender = w.gender === "male" || w.gender === "female" ? w.gender : null;
        if (w.gender && !gender) return { ok: false, error: `Way in ${n}: brother or sister only.` };
        const minAge = wholeOrNull(w.minAge, 0, 120);
        const maxAge = wholeOrNull(w.maxAge, 0, 120);
        if (minAge === undefined || maxAge === undefined) return { ok: false, error: `Way in ${n}: ages are whole numbers from 0 to 120.` };
        if (minAge !== null && maxAge !== null && minAge > maxAge) return { ok: false, error: `Way in ${n}: the minimum age is above the maximum.` };
        const minStamina = wholeOrNull(w.minStamina, 1, 5);
        if (minStamina === undefined) return { ok: false, error: `Way in ${n}: stamina is 1 to 5.` };
        const standing = w.standing === "good" || w.standing === "exemplary" ? w.standing : null;
        if (w.standing && !standing) return { ok: false, error: `Way in ${n}: standing is good standing or exemplary.` };
        const list = Array.isArray(w.assignments) ? w.assignments.map(String) : [];
        if (list.some((k) => !keys.has(k))) return { ok: false, error: `Way in ${n}: unknown assignment.` };
        const assignments = ASSIGNMENTS.map((a) => a.key).filter((k) => list.includes(k));
        const way = { gender, minAge, maxAge, assignments, minStamina, standing };
        if (!gender && minAge === null && maxAge === null && !assignments.length && minStamina === null && !standing)
            return { ok: false, error: `Way in ${n} has no conditions. Add one, or remove the way in.` };
        ways.push(way);
    }
    return { ok: true, ways };
}

/**
 * Parse stored standards (JSON text); bad or empty text = no standards.
 *
 * @param {string|null|undefined} text
 * @returns {object[]}
 */
export function parseWays(text) {
    if (!text) return [];
    try {
        const out = normalizeWays(JSON.parse(text));
        return out.ok ? out.ways : [];
    } catch {
        return [];
    }
}

/**
 * "A or B" / "A, B or C".
 *
 * @param {string[]} items
 * @returns {string}
 */
function orList(items) {
    if (items.length <= 1) return items[0] || "";
    return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/**
 * Lower-case an assignment label inside a sentence ("SFS" stays).
 *
 * @param {string} label
 * @returns {string}
 */
function lower(label) {
    return label === "SFS" ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/**
 * The conditions of a way in, as short labels ("Brother", "Age 20+", …).
 *
 * @param {any} way
 * @returns {string[]}
 */
export function describeWay(way) {
    const out = [];
    if (way.gender === "male") out.push("Brother");
    if (way.gender === "female") out.push("Sister");
    if (way.minAge !== null && way.maxAge !== null) out.push(`Age ${way.minAge}–${way.maxAge}`);
    else if (way.minAge !== null) out.push(`Age ${way.minAge}+`);
    else if (way.maxAge !== null) out.push(`Age up to ${way.maxAge}`);
    if (way.assignments?.length) {
        const labels = way.assignments.map((k) => ASSIGNMENTS.find((a) => a.key === k)?.label || k);
        out.push(orList([labels[0], ...labels.slice(1).map(lower)]));
    }
    if (way.minStamina !== null) out.push(`Stamina ${way.minStamina}+`);
    if (way.standing) out.push(STANDINGS[way.standing].label);
    return out;
}

/**
 * A way in, in words (3.24.0): "a brother aged 20 or over, serving as elder
 * or ministerial servant, exemplary".
 *
 * @param {any} way
 * @returns {string}
 */
export function wayInWords(way) {
    const has = (v) => v !== null && v !== undefined;
    let who = way.gender === "male" ? "a brother" : way.gender === "female" ? "a sister" : "anyone";
    if (has(way.minAge) && has(way.maxAge)) who += ` aged ${way.minAge} to ${way.maxAge}`;
    else if (has(way.minAge)) who += ` aged ${way.minAge} or over`;
    else if (has(way.maxAge)) who += ` aged ${way.maxAge} or under`;
    const parts = [who];
    if (way.assignments?.length) {
        parts.push(`serving as ${orList(way.assignments.map((k) => lower(ASSIGNMENTS.find((a) => a.key === k)?.label || k)))}`);
    }
    if (has(way.minStamina)) parts.push(`with stamina ${way.minStamina} or more`);
    if (way.standing) parts.push(way.standing === "exemplary" ? "exemplary" : "in good standing");
    return parts.join(", ");
}

/**
 * A whole set of standards as a sentence (3.24.0): each way in, joined by
 * "or"; "Anyone." when there are none.
 *
 * @param {any[]} ways
 * @returns {string}
 */
export function waysInWords(ways) {
    if (!ways?.length) return "Anyone.";
    const text = ways.map(wayInWords).join("; or ");
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * What is worth a second look before saving a set of standards (3.24.0):
 * no ways in at all, or ways in that ask for no standing. Allowed, only
 * pointed out.
 *
 * @param {any[]} ways
 * @returns {string[]}  One sentence each; empty when there is nothing to point out.
 */
export function waysToCheck(ways) {
    if (!ways?.length) return ["There are no ways in, so anyone may serve."];
    return ways.flatMap((way, i) => (way.standing ? [] : [`Way in ${i + 1} (${wayInWords(way)}) asks for no standing.`]));
}

/**
 * What a person misses of one way in.
 *
 * @param {any} way
 * @param {any} person
 * @param {{ ignoreStanding?: boolean }} [opts]  ignoreStanding: standing is
 *        not known to the person checking (departments) or is confirmed
 *        later; a standing condition is then "to confirm", not a miss.
 * @returns {{ misses: string[], standingToConfirm: boolean }}
 */
export function checkWay(way, person, opts = {}) {
    const misses = [];
    let standingToConfirm = false;
    if (way.gender) {
        if (!person.gender) misses.push("no gender on file");
        else if (person.gender !== way.gender) misses.push(way.gender === "male" ? "brothers only" : "sisters only");
    }
    if (way.minAge !== null || way.maxAge !== null) {
        if (person.age === null || person.age === undefined) misses.push("no date of birth");
        else if (way.minAge !== null && person.age < way.minAge) misses.push(`under ${way.minAge}`);
        else if (way.maxAge !== null && person.age > way.maxAge) misses.push(`over ${way.maxAge}`);
    }
    if (way.assignments?.length) {
        const held = new Set(person.assignments || []);
        if (!way.assignments.some((k) => held.has(k))) {
            const labels = way.assignments.map((k) => lower(ASSIGNMENTS.find((a) => a.key === k)?.label || k));
            misses.push(`not ${orList(labels)}`);
        }
    }
    if (way.minStamina !== null) {
        if (!person.stamina) misses.push("no stamina rating");
        else if (person.stamina < way.minStamina) misses.push(`stamina under ${way.minStamina}`);
    }
    if (way.standing) {
        if (opts.ignoreStanding) standingToConfirm = true;
        else if (!person.standing) misses.push("standing not set");
        else if (STANDINGS[person.standing].rank < STANDINGS[way.standing].rank) misses.push(`not ${STANDINGS[way.standing].label.toLowerCase()}`);
    }
    return { misses, standingToConfirm };
}

/**
 * Whether a person fits a set of standards, and what they miss of the
 * closest way in when they don't.
 *
 * @param {any[]} ways
 * @param {any} person
 * @param {{ ignoreStanding?: boolean }} [opts]
 * @returns {{ fits: boolean, misses: string[], standingToConfirm: boolean }}
 */
export function fitWays(ways, person, opts = {}) {
    if (!ways || !ways.length) return { fits: true, misses: [], standingToConfirm: false };
    /** @type {{ misses: string[], standingToConfirm: boolean }|null} */
    let closest = null;
    for (const way of ways) {
        const r = checkWay(way, person, opts);
        if (!r.misses.length) return { fits: true, misses: [], standingToConfirm: r.standingToConfirm };
        if (!closest || r.misses.length < closest.misses.length) closest = r;
    }
    return { fits: false, misses: closest ? closest.misses : [], standingToConfirm: false };
}

/**
 * Age in whole years on a day (both as dates; time of day ignored, UTC
 * parts used so a database date stays the same day).
 *
 * @param {Date|string|null|undefined} birth
 * @param {Date|string|null|undefined} onDay
 * @returns {number|null}
 */
export function ageOn(birth, onDay) {
    if (!birth) return null;
    const b = new Date(birth);
    const d = onDay ? new Date(onDay) : new Date();
    if (Number.isNaN(b.getTime()) || Number.isNaN(d.getTime())) return null;
    let age = d.getUTCFullYear() - b.getUTCFullYear();
    if (d.getUTCMonth() < b.getUTCMonth() || (d.getUTCMonth() === b.getUTCMonth() && d.getUTCDate() < b.getUTCDate())) age -= 1;
    return age >= 0 ? age : null;
}

/**
 * A role's standards in force: its own when "Use department standards" is
 * off, otherwise the department's.
 *
 * @param {any[]} departmentWays
 * @param {{ useDepartmentStandards: boolean, ways: any[] }} role
 * @returns {any[]}
 */
export function roleWays(departmentWays, role) {
    return role.useDepartmentStandards ? departmentWays : role.ways;
}

/**
 * A person's short profile line ("34 · Brother · stamina 4 · Ministerial servant").
 *
 * @param {any} person
 * @returns {string}
 */
export function profileLine(person) {
    const bits = [];
    if (person.age !== null && person.age !== undefined) bits.push(String(person.age));
    if (person.gender === "male") bits.push("Brother");
    if (person.gender === "female") bits.push("Sister");
    if (person.stamina) bits.push(`stamina ${person.stamina}`);
    const held = ASSIGNMENTS.filter((a) => (person.assignments || []).includes(a.key)).map((a) => a.label);
    if (held.length) bits.push(held.join(", "));
    return bits.join(" · ");
}
