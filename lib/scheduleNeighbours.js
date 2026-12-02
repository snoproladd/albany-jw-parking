/**
 * @file lib/scheduleNeighbours.js
 * @description Neighbouring contacts on schedules (3.11.0, TODO #5): turns
 * the raw neighbours of a seat (lib/dbSync.js getNeighbourContacts()) into
 * the groups the schedule pages and the "send my schedule" text show, worded
 * with the "Schedule pages" custom messages (lib/customMessages.js).
 *
 * Groups, in display order:
 *   before  people on the shift at the same location (same crew, same day)
 *           that ends when this one starts — or the first-shift line when
 *           there is no such shift
 *   with    the others at the same location on this shift (leaders are shown
 *           in their own rows already, so members only)
 *   after   people on the shift that starts when this one ends — or the
 *           last-shift line when there is no such shift
 *
 * No database access here.
 */

import { resolveTemplate, fillTemplate } from "./customMessages.js";

/**
 * @typedef {object} NeighbourPerson
 * @property {number}      volunteer_id
 * @property {string}      firstName
 * @property {string}      lastName
 * @property {string|null} phone       null when the person doesn't share it
 * @property {string|null} role_short
 * @property {string|null} role_tier   'lead' | 'assistant' | 'member'
 */

/**
 * @typedef {object} RawNeighbours  getNeighbourContacts() result for one seat
 * @property {boolean} has_prev
 * @property {boolean} has_next
 * @property {NeighbourPerson[]} before
 * @property {NeighbourPerson[]} with
 * @property {NeighbourPerson[]} after
 */

/**
 * @typedef {object} NeighbourGroup  One block under a shift on a schedule page
 * @property {'before'|'with'|'after'|'first'|'last'} kind
 * @property {string} label            Heading (people groups) or the line (first / last)
 * @property {Array<{ name: string, phone: string|null, role_short: string|null,
 *                    role_tier: string|null }>} people  Empty for first / last
 */

/**
 * The groups to show under one shift.
 *
 * @param {RawNeighbours|null|undefined} raw
 * @param {Array<object>} templates  The department's custom_messages rows
 * @param {{ category_id: number|null, location_name?: string|null,
 *           dept_name?: string|null, start_time?: string|null,
 *           end_time?: string|null }} seat  The shift as the page shows it
 *           (times already formatted)
 * @returns {NeighbourGroup[]}  Empty when the crew doesn't list neighbours
 */
export function neighbourGroups(raw, templates, seat) {
    if (!raw) return [];
    const values = {
        location: seat.location_name || "this location",
        shiftType: seat.dept_name || "shift",
        time: seat.start_time || "",
        endTime: seat.end_time || "",
    };
    /**
     * A message's text for this crew, filled.
     * @param {string} key
     * @returns {string}
     */
    const text = (key) =>
        fillTemplate(resolveTemplate(templates, key, seat.category_id ?? null).body, values).trim();
    /**
     * People as the page shows them.
     * @param {NeighbourPerson[]} list
     */
    const people = (list) =>
        (list || []).map((p) => ({
            name: `${p.firstName || ""} ${p.lastName || ""}`.trim(),
            phone: p.phone || null,
            role_short: p.role_short || null,
            role_tier: p.role_tier || null,
        }));

    /** @type {NeighbourGroup[]} */
    const groups = [];
    if (!raw.has_prev) {
        const line = text("page.first_shift");
        if (line) groups.push({ kind: "first", label: line, people: [] });
    } else if (raw.before?.length) {
        groups.push({ kind: "before", label: text("page.before"), people: people(raw.before) });
    }
    if (raw.with?.length) {
        groups.push({ kind: "with", label: text("page.with"), people: people(raw.with) });
    }
    if (!raw.has_next) {
        const line = text("page.last_shift");
        if (line) groups.push({ kind: "last", label: line, people: [] });
    } else if (raw.after?.length) {
        groups.push({ kind: "after", label: text("page.after"), people: people(raw.after) });
    }
    return groups;
}

/**
 * The groups as plain text lines for the "send my schedule" text or email:
 * "Before you: Ann Lee (518-555-0199); Bo Diaz", or the first / last line.
 *
 * @param {NeighbourGroup[]} groups
 * @returns {string[]}
 */
export function neighbourGroupLines(groups) {
    return (groups || []).map((g) => {
        if (!g.people.length) return g.label;
        const names = g.people.map((p) => (p.phone ? `${p.name} (${p.phone})` : p.name)).join("; ");
        return g.label ? `${g.label}: ${names}` : names;
    });
}
