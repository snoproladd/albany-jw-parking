/**
 * @file todoDates.js
 * @description Due dates as people say them, for the To-Do List and its
 * dashboard card (3.34.0). Dates are YYYY-MM-DD and "today" is the
 * convention's, so nothing here depends on the reader's time zone.
 */

/**
 * How a due date reads beside today.
 *
 * @param {string|null} due
 * @param {string} today
 * @returns {{ text: string, tone: "late"|"soon"|"later" }|null} null without a due date.
 */
export function dueLabel(due, today) {
    if (!due) return null;
    const days = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);
    const date = new Date(`${due}T00:00:00Z`).toLocaleDateString("en-US", {
        month: "short", day: "numeric", timeZone: "UTC",
        ...(due.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }),
    });
    if (days < 0) return { text: `Overdue: ${date}`, tone: "late" };
    if (days === 0) return { text: "Due today", tone: "soon" };
    if (days === 1) return { text: "Due tomorrow", tone: "soon" };
    return { text: `Due ${date}`, tone: days <= 7 ? "soon" : "later" };
}
