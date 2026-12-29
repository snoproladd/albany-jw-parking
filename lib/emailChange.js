/**
 * @file lib/emailChange.js
 * @description Confirming a new email address on My Account (3.25.1). The
 * old address stays until the person opens a link sent to the new one and
 * clicks Confirm, so a typo can't hand their account to a stranger.
 *
 * The link carries the person, the new address, a fingerprint of the old one
 * and an expiry, signed with the site's session secret. Nothing is stored:
 * once the address has changed the fingerprint no longer fits, so a link
 * works once, and any earlier link dies with it.
 *
 * The link alone changes nothing: the person must also be signed in, since a
 * mistyped address may belong to someone else.
 */

import crypto from "crypto";
import sql from "mssql";
import { exec } from "./dbSync.js";
import { withScope } from "./sql.js";
import { emailKey } from "./contactChecks.js";

/** How long a confirmation link works. */
export const EMAIL_CHANGE_HOURS = 24;

/** @type {string|null} Set once at startup. */
let _secret = null;

/**
 * Give this module the site's session secret (index.js, at startup).
 *
 * @param {string} secret
 * @returns {void}
 */
export function initEmailChangeSecret(secret) {
    _secret = secret;
}

/**
 * @param {string} text
 * @returns {string}
 */
function sign(text) {
    if (!_secret) throw new Error("Email change secret not initialized.");
    return crypto.createHmac("sha256", _secret).update(`email-change|${text}`).digest("base64url");
}

/**
 * A fingerprint of the address being replaced.
 *
 * @param {string|null|undefined} email
 * @returns {string}
 */
function fingerprint(email) {
    return sign(`old|${emailKey(email)}`).slice(0, 22);
}

/**
 * The token for a confirmation link.
 *
 * @param {{ volunteerId: number, newEmail: string, oldEmail: string|null }} change
 * @returns {string}
 */
export function makeEmailChangeToken({ volunteerId, newEmail, oldEmail }) {
    const payload = Buffer.from(JSON.stringify({
        v: volunteerId,
        e: emailKey(newEmail),
        o: fingerprint(oldEmail),
        x: Date.now() + EMAIL_CHANGE_HOURS * 60 * 60 * 1000,
    })).toString("base64url");
    return `${payload}.${sign(payload)}`;
}

/**
 * Read a confirmation link's token.
 *
 * @param {unknown} token
 * @returns {{ volunteerId: number, newEmail: string, oldFingerprint: string }|null}
 *          null when it was altered or is too old.
 */
export function readEmailChangeToken(token) {
    const [payload, signature, extra] = String(token || "").split(".");
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!(data.x > Date.now())) return null;
        return { volunteerId: Number(data.v), newEmail: String(data.e), oldFingerprint: String(data.o) };
    } catch {
        return null;
    }
}

/**
 * Whether a link still fits the address on file (it hasn't been used, and
 * the address hasn't changed some other way).
 *
 * @param {{ oldFingerprint: string }} change
 * @param {string|null} currentEmail
 * @returns {boolean}
 */
export function isEmailChangeCurrent(change, currentEmail) {
    return change.oldFingerprint === fingerprint(currentEmail);
}

/**
 * Put the new address in, unless the old one has changed or someone else has
 * the new one by now. Also cancels a set-password link sent to the old one.
 *
 * @param {number} volunteerId
 * @param {string|null} oldEmail
 * @param {string} newEmail
 * @returns {Promise<boolean>} Whether it was changed.
 */
export async function applyEmailChange(volunteerId, oldEmail, newEmail) {
    const result = await withScope("system", () => exec(
        `UPDATE v
         SET    email              = @new,
                pending_pass_reset = 0,
                pending_pass_hash  = NULL,
                last_updated       = SYSUTCDATETIME(),
                edited_by          = @editedBy
         OUTPUT inserted.id
         FROM   dbo.volunteer_in v
         WHERE  v.id = @id
           AND  LOWER(ISNULL(v.email, N'')) = @old
           AND  v.registration_status <> 'archived'
           AND  NOT EXISTS (SELECT 1 FROM dbo.volunteer_in o
                            WHERE o.id <> @id AND LOWER(o.email) = @new
                              AND o.registration_status <> 'archived');`,
        (req) => {
            req.input("id", sql.Int, volunteerId);
            req.input("old", sql.NVarChar(255), emailKey(oldEmail));
            req.input("new", sql.NVarChar(255), emailKey(newEmail));
            req.input("editedBy", sql.NVarChar(50), "email confirmed");
        },
    ));
    return (result.recordset || []).length > 0;
}
