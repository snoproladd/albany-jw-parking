/**
 * @file schedulerRoles.js
 * @description Crew roles on the Scheduler grid (3.4.0).
 *
 * Every seat is a role of the shift's crew — a lead, assistant or member
 * tier underneath, with the department's own name and short label on top.
 * The grid builder (schedulerDomActions.js) writes each seat's role onto
 * its drop zone (data-role-*); everything here reads it back from there, so
 * nothing about Keyman / Keyman Asst / Volunteer is hard-coded.
 *
 * A role may need a permission (through a position or an individual grant)
 * or a position. Volunteers carry what is needed to check that
 * (/api/scheduler/volunteers: `rolePermissions`, `positionIds`); the server
 * checks the same thing when a seat is saved.
 *
 * Role standards (3.16.0): a role may have standards (its own, or the
 * department's) — who may serve in it, as ways in
 * (roleStandardsCore.js). The page's #schedulerStandardsJson block has
 * each role's standards in force; volunteers carry `standards` (date of
 * birth, gender, stamina, assignments). Standing isn't checked here.
 *
 * Also the volunteer name formats the Scheduler shows (3.4.0: "Last, First").
 */

import { fitWays, ageOn } from "./roleStandardsCore.js";

/**
 * @typedef {object} SeatRequirement
 * @property {'permission'|'position'} kind
 * @property {string|null} permissionKey
 * @property {number|null} positionId
 * @property {string} label  The permission's label or the position's name.
 */

/**
 * @typedef {object} SeatRole
 * @property {number} id
 * @property {string} name
 * @property {string} shortLabel
 * @property {'lead'|'assistant'|'member'} tier
 * @property {SeatRequirement|null} requirement
 */

/** Sort rank of each tier: leads first. @type {Readonly<Record<string, number>>} */
export const TIER_RANK = Object.freeze({ lead: 0, assistant: 1, member: 2 });

/**
 * The role of a drop zone, from its data-role-* attributes.
 *
 * @param {Element|null|undefined} dz
 * @returns {SeatRole|null}
 */
export function roleOfDz(dz) {
  const d = /** @type {HTMLElement|null|undefined} */ (dz)?.dataset;
  if (!d?.roleId) return null;
  /** @type {SeatRequirement|null} */
  let requirement = null;
  if (d.reqKind === "permission" || d.reqKind === "position") {
    requirement = {
      kind: d.reqKind,
      permissionKey: d.reqKey || null,
      positionId: d.reqPositionId ? Number(d.reqPositionId) : null,
      label: d.reqLabel || "",
    };
  }
  return {
    id: Number(d.roleId),
    name: d.roleName || "",
    shortLabel: d.roleShort || "",
    tier: /** @type {'lead'|'assistant'|'member'} */ (d.roleTier || "member"),
    requirement,
  };
}

/**
 * Whether a volunteer meets a role's requirement (no requirement: yes).
 *
 * @param {{ rolePermissions?: string[], positionIds?: number[] }|null|undefined} vol
 * @param {SeatRequirement|null} requirement
 * @returns {boolean}
 */
export function meetsRequirement(vol, requirement) {
  if (!requirement) return true;
  if (!vol) return false;
  if (requirement.kind === "permission") {
    return (vol.rolePermissions || []).includes(requirement.permissionKey || "");
  }
  return (vol.positionIds || []).includes(Number(requirement.positionId));
}

/**
 * The first empty seat at the same location as `dz` of a lower role the
 * volunteer qualifies for (assistant, then members) — or, for a member
 * seat, of another member role. Seats are checked in grid order.
 *
 * @param {Element} dz
 * @param {{ rolePermissions?: string[], positionIds?: number[] }|null|undefined} vol
 * @returns {HTMLElement|null}
 */
export function findLowerSeat(dz, vol) {
  const role = roleOfDz(dz);
  const area = dz.closest(".sched-dropzone-area");
  if (!role || !area) return null;
  const rank = TIER_RANK[role.tier] ?? 2;
  for (const seat of area.querySelectorAll(".scheduler-dropzone[data-role-id]")) {
    if (seat === dz || seat.querySelector(".name-pill")) continue;
    const other = roleOfDz(seat);
    if (!other || other.id === role.id) continue;
    const otherRank = TIER_RANK[other.tier] ?? 2;
    const lower = otherRank > rank || (otherRank === rank && other.tier === "member");
    if (lower && meetsRequirement(vol, other.requirement)) {
      return /** @type {HTMLElement} */ (seat);
    }
  }
  return null;
}

/**
 * The first empty seat of the same role at the same location as `dz`
 * (drops on a taken seat go there).
 *
 * @param {Element} dz
 * @returns {HTMLElement|null}
 */
export function findEmptySeatOfRole(dz) {
  const area = dz.closest(".sched-dropzone-area");
  const roleId = /** @type {HTMLElement} */ (dz).dataset?.roleId;
  if (!area || !roleId) return null;
  for (const seat of area.querySelectorAll(
    `.scheduler-dropzone[data-role-id="${CSS.escape(roleId)}"]`,
  )) {
    if (!seat.querySelector(".name-pill")) return /** @type {HTMLElement} */ (seat);
  }
  return null;
}

/** The page's role standards, read once. @type {{ firstDay: string|null, roles: Record<string, any[]>, canEditStandards: boolean }|null|undefined} */
let _standards;

/**
 * The page's role standards (3.16.0).
 *
 * @returns {{ firstDay: string|null, roles: Record<string, any[]>, canEditStandards: boolean }}
 */
function standardsData() {
  if (_standards === undefined) {
    try {
      _standards = JSON.parse(document.getElementById("schedulerStandardsJson")?.textContent || "null");
    } catch {
      _standards = null;
    }
  }
  return _standards || { firstDay: null, roles: {}, canEditStandards: false };
}

/**
 * Whether a volunteer meets a role's standards (3.16.0; no standards: yes).
 * Standing is not checked on the Scheduler.
 *
 * @param {{ standards?: { dobirth: string|null, gender: string|null, stamina: number|null, assignments: string[] } }|null|undefined} vol
 * @param {number} roleId
 * @returns {{ fits: boolean, misses: string[] }}
 */
export function fitsRoleStandards(vol, roleId) {
  const data = standardsData();
  const ways = data.roles?.[String(roleId)] || [];
  if (!ways.length) return { fits: true, misses: [] };
  const s = vol?.standards;
  const person = {
    age: ageOn(s?.dobirth ?? null, data.firstDay),
    gender: s?.gender ?? null,
    stamina: s?.stamina ?? null,
    assignments: s?.assignments ?? [],
    standing: null,
  };
  const r = fitWays(ways, person, { ignoreStanding: true });
  return { fits: r.fits, misses: r.misses };
}

/**
 * Whether the signed-in person may set role standards (department.manage):
 * the standards box then offers "Add a role".
 *
 * @returns {boolean}
 */
export function canEditStandards() {
  return standardsData().canEditStandards === true;
}

/**
 * Empty seats at the same location as `dz`, one per role, of roles the
 * volunteer fits (standards and requirement), in grid order (3.16.0: the
 * standards box's "Put them in …").
 *
 * @param {Element} dz
 * @param {any} vol
 * @returns {HTMLElement[]}
 */
export function findFitSeats(dz, vol) {
  const area = dz.closest(".sched-dropzone-area");
  const own = roleOfDz(dz);
  if (!area) return [];
  /** @type {Map<number, HTMLElement>} */
  const byRole = new Map();
  for (const seat of area.querySelectorAll(".scheduler-dropzone[data-role-id]")) {
    if (seat === dz || seat.querySelector(".name-pill")) continue;
    const role = roleOfDz(seat);
    if (!role || role.id === own?.id || byRole.has(role.id)) continue;
    if (meetsRequirement(vol, role.requirement) && fitsRoleStandards(vol, role.id).fits) {
      byRole.set(role.id, /** @type {HTMLElement} */ (seat));
    }
  }
  return [...byRole.values()];
}

/**
 * Whether the signed-in person may give people positions (positions.assign;
 * the page's body data-can-assign-positions) — the role box's Upgrade.
 *
 * @returns {boolean}
 */
export function canAssignPositions() {
  return document.body?.dataset.canAssignPositions === "true";
}

/**
 * "First Last" for a pill (for sentences in boxes and messages).
 *
 * @param {HTMLElement|null|undefined} pill
 * @returns {string}
 */
export function pillFirstLast(pill) {
  const d = pill?.dataset;
  const name = [d?.firstName, d?.lastName, d?.suffix].filter(Boolean).join(" ").trim();
  return name || "This volunteer";
}

/**
 * "Last, First" for a pill in the pool (3.4.0).
 *
 * @param {{ firstName?: string, lastName?: string, suffix?: string|null }} v
 * @returns {string}
 */
export function lastFirst(v) {
  const last = [v.lastName, v.suffix].filter(Boolean).join(" ");
  return [last, v.firstName].filter(Boolean).join(", ");
}

/**
 * The short name on a pill in a seat (3.4.0): "Last, F." — the seat is
 * narrow, and the last name is what people scan for.
 *
 * @param {HTMLElement} pill
 * @returns {string}
 */
export function seatName(pill) {
  const d = pill.dataset;
  const last = [d.lastName, d.suffix].filter(Boolean).join(" ");
  const initial = d.firstName ? `${d.firstName.charAt(0)}.` : "";
  return [last, initial].filter(Boolean).join(", ") || pillFirstLast(pill);
}

/**
 * Show a seat's duty on a pill: kept in data-duty, shown in its tooltip and
 * marked with .has-duty (3.4.0).
 *
 * @param {HTMLElement} pill
 * @param {string|null|undefined} duty
 * @returns {void}
 */
export function setPillDuty(pill, duty) {
  const text = String(duty || "").trim();
  if (text) {
    pill.dataset.duty = text;
    pill.title = `Duty: ${text}`;
    pill.classList.add("has-duty");
  } else {
    delete pill.dataset.duty;
    pill.removeAttribute("title");
    pill.classList.remove("has-duty");
  }
}
