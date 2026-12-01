/**
 * @file lib/crewRoleText.js
 * @description How a seat's crew role is written in texts, emails and
 * printed schedules (3.4.0). One place, so publish texts, the "send my
 * schedule" text, shift reminders and the schedules agree.
 *
 * A seat (an assignment row) carries, from the queries in lib/dbSync.js
 * (seatRoleSelectSql()):
 *   role_name, role_short, role_tier ('lead'|'assistant'|'member'),
 *   member_roles (how many member roles its location has), duty.
 *
 * Tag rule (Jake, 12/1): lead and assistant seats are always tagged; a
 * member seat only when its location has more than one member role — plain
 * volunteers stay untagged, as before 3.4.0.
 */

/**
 * @typedef {object} SeatRole
 * @property {string|null} [role_name]
 * @property {string|null} [role_short]
 * @property {string|null} [role_tier]
 * @property {number|null} [member_roles]
 * @property {string|null} [duty]
 */

/**
 * Whether a seat's role is named in texts (the tag rule above).
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {boolean}
 */
export function showRoleTag(seat) {
    if (!seat?.role_short && !seat?.role_name) return false;
    if (seat.role_tier === 'lead' || seat.role_tier === 'assistant') return true;
    return Number(seat.member_roles) > 1;
}

/**
 * Whether a seat leads its location (lead or assistant tier) — those people
 * always get the publish notice and are the contacts on schedules.
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {boolean}
 */
export function isLeaderSeat(seat) {
    return seat?.role_tier === 'lead' || seat?.role_tier === 'assistant';
}

/**
 * Short tag for texts, e.g. " [K]", or "" (tag rule above).
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {string}
 */
export function smsRoleTag(seat) {
    if (!showRoleTag(seat)) return '';
    return ` [${seat.role_short || seat.role_name}]`;
}

/**
 * Full-name tag for emails, e.g. " [Keyman]", or "" (tag rule above).
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {string}
 */
export function emailRoleTag(seat) {
    if (!showRoleTag(seat)) return '';
    return ` [${seat.role_name || seat.role_short}]`;
}

/**
 * The seat's duty for an email or page line, e.g. " — East entrance", or "".
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {string}
 */
export function dutySuffix(seat) {
    const duty = String(seat?.duty || '').trim();
    return duty ? ` — ${duty}` : '';
}

/**
 * The seat's duty for a text, e.g. " - East entrance", or "". Uses a plain
 * hyphen so the text stays in GSM-7 (an em dash makes Twilio send every
 * segment as UCS-2, at less than half the length).
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {string}
 */
export function smsDutySuffix(seat) {
    const duty = String(seat?.duty || '').trim();
    return duty ? ` - ${duty}` : '';
}

/**
 * The role words for a T-15 or reminder text's {role} placeholder, e.g.
 * " as Keyman", or "" when the tag rule leaves the seat untagged.
 *
 * @param {SeatRole|null|undefined} seat
 * @returns {string}
 */
export function smsRolePhrase(seat) {
    if (!showRoleTag(seat)) return '';
    return ` as ${seat.role_name || seat.role_short}`;
}
