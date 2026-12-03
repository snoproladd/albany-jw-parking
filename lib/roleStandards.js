/**
 * @file lib/roleStandards.js
 * @description Role standards on the server (3.16.0, TODO #9): which of a
 * department's roles a person fits, for the Recruits page, the Scheduler's
 * seat check and Schedule Analysis. The rules themselves live in
 * public/js/roleStandardsCore.js so the browser checks the same way.
 *
 * A person who fits no role is only flagged. The app never tells them; the
 * department does.
 */

import { fitWays, roleWays, ageOn, profileLine } from "../public/js/roleStandardsCore.js";

/**
 * A person for the check, from a stored profile.
 *
 * @param {{ dobirth: Date|string|null, gender: string|null, stamina: number|null,
 *           assignments: string[] }} profile
 * @param {Date|null} firstDay  First convention day (ages are counted on it); null = today.
 * @param {'good'|'exemplary'|null} [standing=null]
 * @returns {{ age: number|null, gender: string|null, stamina: number|null,
 *            assignments: string[], standing: 'good'|'exemplary'|null }}
 */
export function personFromProfile(profile, firstDay, standing = null) {
    return {
        age: ageOn(profile?.dobirth ?? null, firstDay),
        gender: profile?.gender ?? null,
        stamina: profile?.stamina ?? null,
        assignments: profile?.assignments ?? [],
        standing,
    };
}

/**
 * @typedef {object} DepartmentFit
 * @property {boolean} hasStandards  The department or a role has standards.
 * @property {boolean} fits          Fits at least one active role (or the department's
 *                                   standards when it has no roles).
 * @property {string[]} roles        Names of the active roles they fit.
 * @property {string[]} misses       What they miss of the closest way in, when they fit nothing.
 * @property {boolean} standingToConfirm  Fits only once standing is confirmed (standing ignored).
 * @property {boolean} expectedExemplary  Elder or ministerial servant (still confirmed through Decently).
 * @property {boolean} under18       Under 18 on the first convention day (a note, not a block).
 * @property {string} profile        "34 · Brother · stamina 4 · Ministerial servant".
 */

/**
 * Which of a department's roles a person fits.
 *
 * @param {{ ways: any[], roles: Array<{ name: string, active: boolean,
 *           useDepartmentStandards: boolean, ways: any[] }> }} standards
 * @param {ReturnType<typeof personFromProfile>} person
 * @param {{ ignoreStanding?: boolean }} [opts]  ignoreStanding for departments,
 *        who never see standing.
 * @returns {DepartmentFit}
 */
export function departmentFit(standards, person, opts = {}) {
    const roles = (standards.roles || []).filter((r) => r.active);
    const departmentWays = standards.ways || [];
    const hasStandards = departmentWays.length > 0
        || roles.some((r) => !r.useDepartmentStandards && r.ways.length > 0);
    const base = {
        hasStandards,
        expectedExemplary: (person.assignments || []).some((k) => k === "elder" || k === "minServ"),
        under18: person.age !== null && person.age < 18,
        profile: profileLine(person),
    };

    if (!roles.length) {
        const r = fitWays(departmentWays, person, opts);
        return { ...base, fits: r.fits, roles: [], misses: r.misses, standingToConfirm: r.standingToConfirm };
    }

    const fitNames = [];
    let standingToConfirm = false;
    /** @type {string[]|null} */
    let closest = null;
    for (const role of roles) {
        const r = fitWays(roleWays(departmentWays, role), person, opts);
        if (r.fits) {
            fitNames.push(role.name);
            if (r.standingToConfirm) standingToConfirm = true;
        } else if (!closest || r.misses.length < closest.length) {
            closest = r.misses;
        }
    }
    return {
        ...base,
        fits: fitNames.length > 0,
        roles: [...new Set(fitNames)],
        misses: fitNames.length ? [] : closest || [],
        standingToConfirm,
    };
}

/**
 * Whether a person fits one role (the Scheduler seat check; standing is
 * not checked there: whoever is scheduled was confirmed already).
 *
 * @param {any[]} departmentWays
 * @param {{ useDepartmentStandards: boolean, ways: any[] }} role
 * @param {ReturnType<typeof personFromProfile>} person
 * @returns {{ fits: boolean, misses: string[] }}
 */
export function roleFit(departmentWays, role, person) {
    const r = fitWays(roleWays(departmentWays, role), person, { ignoreStanding: true });
    return { fits: r.fits, misses: r.misses };
}
