/**
 * @file lib/contactChecks.js
 * @description Whether an email address or phone number is already someone
 * else's (3.25.1). The one check behind My Account, the oversight edit page
 * and Create Volunteer; sign-up uses phoneExists() / emailExists() with the
 * same phone rule.
 *
 *   - Email: nobody may share one, because people sign in with it.
 *   - Phone: a volunteer can't take a number in use. Oversight may, after an
 *     alert, for the rare shared phone.
 *
 * Phones are compared by their digits, without a leading 1. Archived records
 * don't count. A value that isn't changing is never questioned, so people who
 * already share a number can still save everything else.
 */

import sql from "mssql";
import { exec, phoneDigitsSql } from "./dbSync.js";
import { withScope } from "./sql.js";

/**
 * A phone number for comparing: digits only, without a leading 1.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function phoneKey(value) {
    const digits = String(value ?? "").replace(/\D+/g, "");
    return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/**
 * An email address for comparing.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function emailKey(value) {
    return String(value ?? "").trim().toLowerCase();
}

/**
 * Whether text looks like an email address people may use here.
 *
 * @param {string} email  From emailKey().
 * @returns {boolean}
 */
export function isUsableEmail(email) {
    return email.length <= 255
        && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        && !email.endsWith("@jwpub.org");
}

/**
 * Who else has an email address or phone number (not archived).
 *
 * @param {{ email?: string|null, phone?: string|null, excludeId?: number|null }} opts
 *        Leave out (or leave empty) what shouldn't be checked.
 * @returns {Promise<{ emailTaken: boolean, phoneHolders: Array<{ id: number, name: string }> }>}
 */
export async function findContactConflicts({ email, phone, excludeId = null }) {
    const wantedEmail = emailKey(email);
    const wantedPhone = phoneKey(phone);
    if (!wantedEmail && !wantedPhone) return { emailTaken: false, phoneHolders: [] };

    // System scope: someone in another department counts too.
    const result = await withScope("system", () => exec(
        `SELECT v.id, v.firstName, v.lastName, v.suffix,
                CAST(CASE WHEN @email <> N'' AND LOWER(v.email) = @email THEN 1 ELSE 0 END AS BIT) AS sameEmail,
                CAST(CASE WHEN @phone <> N'' AND ${phoneDigitsSql("v.phone")} = @phone THEN 1 ELSE 0 END AS BIT) AS samePhone
         FROM   dbo.volunteer_in v
         WHERE  v.registration_status <> 'archived'
           AND  (@excludeId IS NULL OR v.id <> @excludeId)
           AND  ((@email <> N'' AND LOWER(v.email) = @email)
              OR (@phone <> N'' AND ${phoneDigitsSql("v.phone")} = @phone))
         ORDER BY v.lastName, v.firstName;`,
        (req) => {
            req.input("email", sql.NVarChar(255), wantedEmail);
            req.input("phone", sql.NVarChar(50), wantedPhone);
            req.input("excludeId", sql.Int, Number.isInteger(excludeId) ? excludeId : null);
        },
    ));
    const rows = result.recordset || [];
    return {
        emailTaken: rows.some((r) => r.sameEmail),
        phoneHolders: rows.filter((r) => r.samePhone).map((r) => ({
            id: r.id,
            name: [r.firstName, r.lastName, r.suffix].filter(Boolean).join(" ") || `Volunteer ${r.id}`,
        })),
    };
}

/**
 * Compare new contact details with a person's own, and check what changes.
 *
 * @param {number} volunteerId
 * @param {{ email?: string|null, phone?: string|null }} next
 *        undefined: that one isn't changing.
 * @returns {Promise<null | {
 *   current: { firstName: string|null, email: string|null, phone: string|null },
 *   emailChanged: boolean, phoneChanged: boolean,
 *   emailTaken: boolean, phoneHolders: Array<{ id: number, name: string }>,
 * }>} null when the person isn't found.
 */
export async function checkContactChange(volunteerId, next) {
    const found = await withScope("system", () => exec(
        `SELECT firstName, email, phone FROM dbo.volunteer_in WHERE id = @id;`,
        (req) => req.input("id", sql.Int, volunteerId),
    ));
    const current = found.recordset?.[0];
    if (!current) return null;

    const emailChanged = next.email !== undefined && emailKey(next.email) !== emailKey(current.email);
    const phoneChanged = next.phone !== undefined && phoneKey(next.phone) !== phoneKey(current.phone);
    const conflicts = await findContactConflicts({
        email: emailChanged ? next.email : null,
        phone: phoneChanged ? next.phone : null,
        excludeId: volunteerId,
    });
    return { current, emailChanged, phoneChanged, ...conflicts };
}

/**
 * Whether an error is the database refusing a duplicate (someone else saved
 * the same address between the check and the save).
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isDuplicateError(err) {
    const number = err?.originalError?.info?.number || err?.number;
    return number === 2627 || number === 2601;
}
