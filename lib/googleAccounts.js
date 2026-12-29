/**
 * @file lib/googleAccounts.js
 * @description Which Google account belongs to which person (3.25.0):
 * reads and writes dbo.volunteer_google_accounts
 * (scripts/migrations/google_accounts.sql).
 *
 * Signing in looks across departments, and with row-level security a
 * convention admin may not see their own row in the department they work in,
 * so every query here runs in system scope.
 */

import sql from "mssql";
import { exec, updateUserPassword } from "./dbSync.js";
import { withScope } from "./sql.js";
import { NO_PASSWORD_ALGO, makeUnusablePasswordHash } from "./passwordVer.js";

/**
 * @typedef {object} SignInPerson
 * @property {number} id
 * @property {string|null} email
 * @property {string|null} firstName
 * @property {string|null} lastName
 * @property {string|null} registration_status
 * @property {string|null} account_status
 * @property {string|null} accountType
 * @property {boolean} hasPassword   Any password hash, usable or not.
 * @property {string|null} googleSub The Google account they are connected to.
 */

/** The columns of a SignInPerson. */
const PERSON_COLUMNS = `
    v.id, v.email, v.firstName, v.lastName, v.registration_status,
    v.account_status, v.accountType,
    CAST(CASE WHEN v.passwordHash IS NULL THEN 0 ELSE 1 END AS BIT) AS hasPassword,
    g.google_sub AS googleSub`;

/**
 * The person a Google account is connected to. Archived records don't count,
 * as with an email address: the person may register again.
 *
 * @param {string} sub
 * @returns {Promise<SignInPerson|null>}
 */
export async function findPersonByGoogleSub(sub) {
    const result = await withScope("system", () => exec(
        `SELECT TOP (1) ${PERSON_COLUMNS}
         FROM   dbo.volunteer_google_accounts g
         JOIN   dbo.volunteer_in v ON v.id = g.volunteer_id
         WHERE  g.google_sub = @sub
           AND  v.registration_status <> 'archived';`,
        (req) => req.input("sub", sql.VarChar(255), sub),
    ));
    return result.recordset?.[0] || null;
}

/**
 * The person registered with an email address (not archived).
 *
 * @param {string} email
 * @returns {Promise<SignInPerson|null>}
 */
export async function findPersonByEmail(email) {
    const wanted = String(email || "").trim().toLowerCase();
    if (!wanted) return null;
    const result = await withScope("system", () => exec(
        `SELECT TOP (1) ${PERSON_COLUMNS}
         FROM   dbo.volunteer_in v
         LEFT JOIN dbo.volunteer_google_accounts g ON g.volunteer_id = v.id
         WHERE  LOWER(v.email) = @email
           AND  v.registration_status <> 'archived'
         ORDER BY CASE WHEN v.registration_status = 'draft' THEN 1 ELSE 0 END, v.id;`,
        (req) => req.input("email", sql.NVarChar(255), wanted),
    ));
    return result.recordset?.[0] || null;
}

/**
 * One person, by ID (not archived).
 *
 * @param {number} volunteerId
 * @returns {Promise<SignInPerson|null>}
 */
export async function findPersonById(volunteerId) {
    const result = await withScope("system", () => exec(
        `SELECT TOP (1) ${PERSON_COLUMNS}
         FROM   dbo.volunteer_in v
         LEFT JOIN dbo.volunteer_google_accounts g ON g.volunteer_id = v.id
         WHERE  v.id = @id
           AND  v.registration_status <> 'archived';`,
        (req) => req.input("id", sql.Int, volunteerId),
    ));
    return result.recordset?.[0] || null;
}

/**
 * What My Account shows about someone's Google sign-in.
 *
 * @param {number} volunteerId
 * @returns {Promise<{ email: string|null, connectedAt: Date, passwordOff: boolean }|null>}
 *          null when no Google account is connected.
 */
export async function getGoogleConnection(volunteerId) {
    const result = await withScope("system", () => exec(
        `SELECT g.google_email AS email, g.connected_at AS connectedAt,
                CAST(CASE WHEN v.passwordAlgo = @noPassword THEN 1 ELSE 0 END AS BIT) AS passwordOff
         FROM   dbo.volunteer_google_accounts g
         JOIN   dbo.volunteer_in v ON v.id = g.volunteer_id
         WHERE  g.volunteer_id = @id;`,
        (req) => {
            req.input("id", sql.Int, volunteerId);
            req.input("noPassword", sql.NVarChar(100), NO_PASSWORD_ALGO);
        },
    ));
    return result.recordset?.[0] || null;
}

/**
 * Connect a Google account to a person. Nothing is replaced: someone already
 * connected to another Google account must disconnect it first.
 *
 * @param {number} volunteerId
 * @param {import("./googleAuth.js").GoogleIdentity} identity
 * @returns {Promise<'connected'|'already'|'taken'|'other'>}
 *          already: it was this one; taken: someone else has this Google
 *          account; other: this person has a different one.
 */
export async function connectGoogleAccount(volunteerId, identity) {
    /**
     * Put the row in when neither side has one, and say who holds what.
     *
     * @returns {Promise<{ added: number, mine: string|null, holder: number|null }>}
     */
    const tryConnect = async () => {
        const result = await withScope("system", () => exec(
            `SET NOCOUNT ON;
             -- An archived record gives its Google account up, as it does its email.
             DELETE g
             FROM   dbo.volunteer_google_accounts g
             JOIN   dbo.volunteer_in v ON v.id = g.volunteer_id
             WHERE  g.google_sub = @sub AND g.volunteer_id <> @id
               AND  v.registration_status = 'archived';

             INSERT INTO dbo.volunteer_google_accounts (volunteer_id, google_sub, google_email, last_used_at)
             SELECT @id, @sub, @email, SYSUTCDATETIME()
             WHERE NOT EXISTS (SELECT 1 FROM dbo.volunteer_google_accounts
                               WHERE volunteer_id = @id OR google_sub = @sub);
             DECLARE @added INT = @@ROWCOUNT;

             SELECT @added AS added,
                    (SELECT google_sub FROM dbo.volunteer_google_accounts WHERE volunteer_id = @id) AS mine,
                    (SELECT volunteer_id FROM dbo.volunteer_google_accounts WHERE google_sub = @sub) AS holder;`,
            (req) => {
                req.input("id", sql.Int, volunteerId);
                req.input("sub", sql.VarChar(255), identity.sub);
                req.input("email", sql.NVarChar(255), identity.email || null);
            },
        ));
        return result.recordset[0];
    };

    let row;
    try {
        row = await tryConnect();
    } catch (err) {
        // Two requests at once: the other one won. Look again.
        if (err?.number !== 2627 && err?.number !== 2601) throw err;
        row = await tryConnect();
    }
    if (row.added > 0) return "connected";
    if (row.mine === identity.sub) return "already";
    return row.holder !== null ? "taken" : "other";
}

/**
 * Note a sign-in, and the address Google gives now.
 *
 * @param {number} volunteerId
 * @param {string} email
 * @returns {Promise<void>}
 */
export async function touchGoogleAccount(volunteerId, email) {
    await withScope("system", () => exec(
        `UPDATE dbo.volunteer_google_accounts
         SET    last_used_at = SYSUTCDATETIME(),
                google_email = COALESCE(@email, google_email)
         WHERE  volunteer_id = @id;`,
        (req) => {
            req.input("id", sql.Int, volunteerId);
            req.input("email", sql.NVarChar(255), email || null);
        },
    ));
}

/**
 * Disconnect a person's Google account.
 *
 * @param {number} volunteerId
 * @returns {Promise<boolean>} Whether there was one.
 */
export async function disconnectGoogleAccount(volunteerId) {
    const result = await withScope("system", () => exec(
        `DELETE FROM dbo.volunteer_google_accounts WHERE volunteer_id = @id;`,
        (req) => req.input("id", sql.Int, volunteerId),
    ));
    return (result.rowsAffected || []).reduce((sum, n) => sum + n, 0) > 0;
}

/**
 * Replace a person's password with one nobody knows, so only Google (or a
 * new password through a set-password link) signs them in. Also makes a
 * Standard account a full one, as setting a password does.
 *
 * @param {number} volunteerId
 * @param {string|null} editedBy
 * @returns {Promise<void>}
 */
export async function turnOffPassword(volunteerId, editedBy) {
    await withScope("system", () =>
        updateUserPassword(volunteerId, makeUnusablePasswordHash(), editedBy));
}
