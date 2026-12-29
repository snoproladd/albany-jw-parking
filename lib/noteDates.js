/**
 * @file lib/noteDates.js
 * @description Dates in volunteers' notes and texts (3.33.0). AI doesn't know
 * which year or days the convention is, and guessed ("July 2" came back as a
 * Sunday). It is now told the convention's days, and gives any calendar date
 * it read back as a date; which weekday that is, is worked out here.
 */

import { getConventionDays } from "./dbSync.js";
import { getActiveYear } from "./conventionYear.js";
import { normalizeDate } from "./conventionTime.js";

/** @typedef {{ year: number, days: Array<{ date: string, label: string }> }} ConventionDates */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * The weekday of a date.
 *
 * @param {string} date  "YYYY-MM-DD"
 * @returns {string|null} null when there is no such date.
 */
export function weekdayOf(date) {
    const d = new Date(`${date}T00:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date ? null : WEEKDAYS[d.getUTCDay()];
}

/**
 * The active year's convention days.
 *
 * @returns {Promise<ConventionDates|null>} null when they can't be read.
 */
export async function getConventionDates() {
    try {
        const year = await getActiveYear();
        const days = (await getConventionDays(year))
            .map((d) => ({ date: normalizeDate(d.convention_date), label: d.label }))
            .filter((d) => d.date);
        return { year, days };
    } catch (err) {
        console.error("[noteDates] Convention days not read:", err.message);
        return null;
    }
}

/**
 * What AI is told about dates, added to its instructions.
 *
 * @param {ConventionDates|null} dates
 * @returns {string}
 */
export function datePrompt(dates) {
    if (!dates) return "";
    const days = dates.days.length
        ? `The convention days are:\n${dates.days.map((d) => `- ${weekdayOf(d.date)} ${d.date} (${d.label})`).join("\n")}`
        : "The convention's days haven't been entered yet.";
    return `

Dates:
- The convention year is ${dates.year}. A date without a year is in ${dates.year}.
- ${days}
- Never work out which weekday a calendar date is. In the summary, descriptions and action items, write a calendar date as the volunteer did, with a weekday only if it is in the list above or the volunteer gave it.
- Add "date" to every item of suggestedBlackouts: "YYYY-MM-DD" when the volunteer gave a calendar date for it ("July 2", "7/2", "the 2nd"), otherwise null. Use one item for each date.`;
}

/**
 * Suggested blackouts with the weekday of the date the volunteer gave.
 *
 * @param {unknown} blackouts  As AI answered.
 * @param {ConventionDates|null} dates
 * @returns {object[]} dayHint is null for a date that isn't a convention day.
 */
export function withRealWeekdays(blackouts, dates) {
    if (!Array.isArray(blackouts)) return [];
    return blackouts.map((b) => {
        const weekday = typeof b?.date === "string" ? weekdayOf(b.date) : null;
        if (!weekday || !dates) return b;
        const isDay = dates.days.length ? dates.days.some((d) => d.date === b.date) : b.date.startsWith(`${dates.year}-`);
        return { ...b, dayHint: isDay ? weekday : null };
    });
}
