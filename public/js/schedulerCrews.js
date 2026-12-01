/**
 * @file schedulerCrews.js
 * @description The department's crews for the Scheduler (3.3.0). Read once
 * from the page (`#schedulerCrewsJson`, rendered from getActiveCrews()) so
 * crew names, short labels and colours come from crew setup instead of a
 * fixed list of Parking's six crews.
 *
 * Volunteers' `crews` (from /api/scheduler/volunteers) are crew ids; the
 * grid's columns are keyed by the crew's key (scheduler_categories.dept_key).
 * These helpers translate between the two.
 */

/**
 * @typedef {{ id: number, key: string, name: string, shortLabel: string,
 *             color: string|null, icon: string|null }} Crew
 * `icon` (3.7.0) is a Font Awesome solid icon name, or null.
 */

/** @type {Crew[]} */
const _crews = (() => {
  try {
    const raw = document.getElementById("schedulerCrewsJson")?.textContent || "[]";
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch (err) {
    console.error("[scheduler] crews JSON error:", err);
    return [];
  }
})();

/** @type {Map<number, Crew>} */
const _byId = new Map(_crews.map((c) => [c.id, c]));

/** @type {Map<string, Crew>} */
const _byKey = new Map(_crews.map((c) => [c.key, c]));

/**
 * Every active crew of the department, in display order.
 *
 * @returns {Crew[]}
 */
export function getCrews() {
  return _crews;
}

/**
 * The crew with this id, or null.
 *
 * @param {number|string} id
 * @returns {Crew|null}
 */
export function crewById(id) {
  return _byId.get(Number(id)) || null;
}

/**
 * The crew with this key (a grid column's `data-department`), or null.
 *
 * @param {string|null|undefined} key
 * @returns {Crew|null}
 */
export function crewByKey(key) {
  return (key && _byKey.get(key)) || null;
}

/**
 * Whether a volunteer is on a crew.
 *
 * @param {{ crews?: number[] }|null|undefined} volunteer
 * @param {number} crewId
 * @returns {boolean}
 */
export function isOnCrew(volunteer, crewId) {
  return Array.isArray(volunteer?.crews) && volunteer.crews.includes(Number(crewId));
}

/**
 * Whether the person scheduling may add people to crews (holds
 * crews.assign; the page's body `data-can-assign-crews`).
 *
 * @returns {boolean}
 */
export function canAssignCrews() {
  return document.body?.dataset.canAssignCrews === "true";
}
