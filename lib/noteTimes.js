/**
 * @file lib/noteTimes.js
 * @description Times in volunteers' notes and texts (3.33.5). AI copies the
 * words ("200", "3", "2:30pm", "noon") and this works out the time, with the
 * day's shifts deciding between AM and PM. When both fit, it says so instead
 * of guessing. No database access here, so it can be tested by itself.
 */

/** @typedef {{ start: number, end: number }} Window  Minutes from midnight. */
/** @typedef {{ at?: string|null, from?: string|null, until?: string|null }} Said */

const NOON = 720;
const DAY = 1440;

/** The hours a day runs when it has no shifts yet: 6 AM to 10 PM. */
const USUAL = Object.freeze({ start: 360, end: 1320 });

/**
 * The times some words can mean.
 *
 * @param {unknown} words  Such as "200", "2:00", "2 pm", "1400" or "noon".
 * @returns {number[]} Minutes from midnight: one when it is clear, two when it
 *   could be AM or PM, none when it isn't a time.
 */
export function readClock(words) {
    if (typeof words !== "string" && typeof words !== "number") return [];
    const text = String(words).toLowerCase().replace(/\./g, "");
    if (/\bnoon\b/.test(text)) return [NOON];
    if (/\bmidnight\b/.test(text)) return [DAY];

    const found = text.match(/(?<!\d)(\d{1,2})\s*[:h]\s*(\d{2})(?!\d)\s*([ap])?m?\b/)
        || text.match(/(?<!\d)(\d{1,2})(\d{2})(?!\d)\s*([ap])?m?\b/)
        || text.match(/(?<!\d)(\d{1,2})()(?!\d)\s*([ap])?m?/);
    if (!found) return [];
    const hour = Number(found[1]);
    const minutes = Number(found[2] || 0);
    if (hour > 23 || minutes > 59) return [];

    // 13:00 and 0900 are on a 24-hour clock.
    if (hour > 12 || found[1].startsWith("0")) return [hour * 60 + minutes];
    const am = (hour % 12) * 60 + minutes;
    if (found[3]) return [found[3] === "p" ? am + NOON : am];
    return [am, am + NOON];
}

/**
 * The start and end of what someone said they can't do.
 *
 * @param {Said|null|undefined} said
 * @param {Window[]} windows  The day's shifts; empty when unknown.
 * @param {string|null} [part]  "morning", "afternoon" or "evening", when they said so.
 * @returns {{ startMins: number|null, endMins: number|null, unclear: boolean }|null}
 *   null when no time was given. unclear: AM and PM both fit. An end that
 *   wasn't given and can't be told stays null.
 */
export function readTimes(said, windows, part = null) {
    const at = readClock(said?.at);
    const from = at.length ? [] : readClock(said?.from);
    const until = at.length ? [] : readClock(said?.until);
    if (!at.length && !from.length && !until.length) return null;

    const span = windows.length
        ? { start: Math.min(...windows.map((w) => w.start)), end: Math.max(...windows.map((w) => w.end)) }
        : USUAL;

    /**
     * The one of two times that fits the day, or both when that doesn't settle it.
     *
     * @param {number[]} times
     * @returns {number[]}
     */
    const fitting = (times) => {
        if (times.length < 2) return times;
        if (part) return [part === "morning" ? times[0] : times[1]];
        const inside = times.filter((t) => t >= span.start && t <= span.end);
        return inside.length ? inside : times;
    };
    const unclear = { startMins: null, endMins: null, unclear: true };

    if (at.length) {
        // One of the two that is exactly when a shift starts is the one meant.
        const starting = at.filter((t) => windows.some((w) => w.start === t));
        const times = at.length > 1 && !part && starting.length === 1 ? starting : fitting(at);
        if (times.length > 1) return unclear;
        // The shortest shift starting then: enough to overlap every one that
        // does, and it leaves the later ones open.
        const ends = windows.filter((w) => w.start === times[0]).map((w) => w.end);
        return { startMins: times[0], endMins: ends.length ? Math.min(...ends) : null, unclear: false };
    }

    const starts = from.length ? fitting(from) : [0];
    const ends = until.length ? fitting(until) : [DAY];
    const pairs = starts.flatMap((s) => ends.map((e) => [s, e])).filter(([s, e]) => s < e);
    if (pairs.length === 1) return { startMins: pairs[0][0], endMins: pairs[0][1], unclear: false };
    return unclear;
}
