/**
 * @file lib/congregations.js
 * @description The convention's congregation list (3.26.0): reads and changes
 * dbo.congregations for the Congregations page (routes/congregationRoutes.js).
 * The lists people choose from come from getCongregations() (lib/dbSync.js),
 * which offers only those attending.
 *
 * A volunteer's record holds the text "Name, State" rather than a link here,
 * so correcting a name also corrects it on those volunteers' records. They may
 * be in any department, so everything runs in system scope.
 *
 * A congregation is known by its name and state together
 * (UQ_<schema>_congregations_name_state, scripts/migrations/congregations_manage.sql).
 */

import sql from "mssql";
import { exec } from "./dbSync.js";
import { withScope } from "./sql.js";
import { congregationKey, congregationLabel, likelyMatch } from "./congregationCsv.js";

/** @typedef {import("./congregationCsv.js").Congregation} Congregation */

/**
 * @typedef {Congregation & { attending: boolean, volunteers: number,
 *                            updatedAt: Date|null, updatedBy: string|null }} CongregationRow
 */

/** The congregation a statement is about. */
const THIS_ONE = `Congregation = @name AND ISNULL(State, N'') = @state`;

/**
 * @param {import("mssql").Request} req
 * @param {Congregation} c
 * @param {string} [prefix]  For a second one: "new" → @newName, @newState.
 * @returns {void}
 */
function bind(req, c, prefix = "") {
    const key = (k) => (prefix ? prefix + k[0].toUpperCase() + k.slice(1) : k);
    req.input(key("name"), sql.NVarChar(255), c.name);
    req.input(key("state"), sql.NVarChar(50), c.state);
    req.input(key("label"), sql.NVarChar(400), congregationLabel(c));
}

/**
 * Whether the database refused a second one with the same name and state.
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isSameCongregationError(err) {
    const number = err?.originalError?.info?.number || err?.number;
    return number === 2601 || number === 2627;
}

/**
 * Every congregation, with how many volunteers (not archived) have it.
 *
 * @returns {Promise<CongregationRow[]>}
 */
export async function listCongregations() {
    const result = await withScope("system", () => exec(
        `SELECT c.Congregation AS name, ISNULL(c.State, N'') AS state,
                c.attending, c.updated_at AS updatedAt, c.updated_by AS updatedBy,
                (SELECT COUNT(*) FROM dbo.volunteer_in v
                 WHERE v.assignedToConv = 1 AND v.registration_status <> 'archived'
                   AND v.congregation = CONCAT(c.Congregation, N', ', c.State)) AS volunteers
         FROM   dbo.congregations c
         WHERE  c.Congregation IS NOT NULL AND LTRIM(RTRIM(c.Congregation)) <> N''
         ORDER BY c.Congregation, c.State;`,
    ));
    return result.recordset || [];
}

/**
 * Add one.
 *
 * @param {Congregation} c
 * @param {string} by
 * @returns {Promise<void>}
 * @throws An isSameCongregationError() when it is already on the list.
 */
export async function addCongregation(c, by) {
    await withScope("system", () => exec(
        `INSERT INTO dbo.congregations (Congregation, State, attending, updated_at, updated_by)
         VALUES (@name, @state, 1, SYSUTCDATETIME(), @by);`,
        (req) => {
            bind(req, c);
            req.input("by", sql.NVarChar(100), by);
        },
    ));
}

/**
 * Correct a name or state, here and on every volunteer's record that has it.
 *
 * @param {Congregation} from
 * @param {Congregation} to
 * @param {string} by
 * @returns {Promise<{ found: boolean, volunteers: number }>}
 */
export async function renameCongregation(from, to, by) {
    const result = await withScope("system", () => exec(
        `SET XACT_ABORT ON;
         DECLARE @found INT = 0, @volunteers INT = 0;
         BEGIN TRANSACTION;
         UPDATE dbo.congregations
         SET    Congregation = @newName, State = @newState,
                updated_at = SYSUTCDATETIME(), updated_by = @by
         WHERE  ${THIS_ONE};
         SET @found = @@ROWCOUNT;
         IF @found > 0
         BEGIN
             UPDATE dbo.volunteer_in
             SET    congregation = @newLabel
             WHERE  assignedToConv = 1 AND congregation = @label;
             SET @volunteers = @@ROWCOUNT;
         END
         COMMIT TRANSACTION;
         SELECT @found AS found, @volunteers AS volunteers;`,
        (req) => {
            bind(req, from);
            bind(req, to, "new");
            req.input("by", sql.NVarChar(100), by);
        },
    ));
    const row = result.recordset[0];
    return { found: row.found > 0, volunteers: row.volunteers };
}

/**
 * Offer a congregation to choose from, or stop offering it.
 *
 * @param {Congregation} c
 * @param {boolean} attending
 * @param {string} by
 * @returns {Promise<boolean>} Whether it is on the list.
 */
export async function setCongregationAttending(c, attending, by) {
    const result = await withScope("system", () => exec(
        `UPDATE dbo.congregations
         SET    attending = @attending, updated_at = SYSUTCDATETIME(), updated_by = @by
         OUTPUT inserted.attending
         WHERE  ${THIS_ONE};`,
        (req) => {
            bind(req, c);
            req.input("attending", sql.Bit, attending ? 1 : 0);
            req.input("by", sql.NVarChar(100), by);
        },
    ));
    return (result.recordset || []).length > 0;
}

/**
 * Delete a congregation nobody has. Archived volunteers count here too.
 *
 * @param {Congregation} c
 * @returns {Promise<boolean>} false when a volunteer has it, or it is gone.
 */
export async function deleteCongregation(c) {
    const result = await withScope("system", () => exec(
        `DELETE FROM dbo.congregations
         OUTPUT deleted.Congregation
         WHERE  ${THIS_ONE}
           AND  NOT EXISTS (SELECT 1 FROM dbo.volunteer_in
                            WHERE assignedToConv = 1 AND congregation = @label);`,
        (req) => bind(req, c),
    ));
    return (result.recordset || []).length > 0;
}

/**
 * What an upload would do. Changes nothing.
 *
 * @param {Array<Congregation & { line?: number }>} rows  Checked rows.
 * @returns {Promise<{
 *   added: Array<Congregation & { line?: number, similar: string|null }>,
 *   again: Array<Congregation & { line?: number }>,
 *   same: number,
 *   missing: Array<Congregation & { volunteers: number }>,
 * }>} again: on the list as not attending; missing: attending, not in the file.
 */
export async function previewCongregations(rows) {
    const list = await listCongregations();
    const byKey = new Map(list.map((c) => [congregationKey(c), c]));
    const inFile = new Set(rows.map(congregationKey));
    const notInFile = list.filter((c) => !inFile.has(congregationKey(c)));

    const added = [];
    const again = [];
    let same = 0;
    for (const row of rows) {
        const known = byKey.get(congregationKey(row));
        if (!known) {
            const similar = likelyMatch(row, notInFile);
            added.push({ ...row, similar: similar ? congregationLabel(similar) : null });
        } else if (!known.attending) again.push(row);
        else same++;
    }
    return {
        added,
        again,
        same,
        missing: notInFile.filter((c) => c.attending)
            .map(({ name, state, volunteers }) => ({ name, state, volunteers })),
    };
}

/**
 * Save an upload, all of it or nothing: add the new ones, mark the ones in the
 * file attending and, when asked, the others not attending. Never renames or
 * deletes.
 *
 * @param {Congregation[]} rows  Checked rows, at least one.
 * @param {{ markMissing: boolean, by: string }} opts
 * @returns {Promise<{ added: number, again: number, notAttending: number }>}
 */
export async function importCongregations(rows, { markMissing, by }) {
    if (!rows.length) throw new Error("importCongregations: no rows.");
    const result = await withScope("system", () => exec(
        `SET XACT_ABORT ON;
         DECLARE @added INT, @again INT, @gone INT = 0;
         DECLARE @file TABLE (name NVARCHAR(255) COLLATE DATABASE_DEFAULT NOT NULL,
                              state NVARCHAR(50) COLLATE DATABASE_DEFAULT NOT NULL);
         INSERT INTO @file (name, state)
         SELECT DISTINCT name, state
         FROM   OPENJSON(@rows) WITH (name NVARCHAR(255) '$.name', state NVARCHAR(50) '$.state');

         BEGIN TRANSACTION;
         UPDATE c
         SET    attending = 1, updated_at = SYSUTCDATETIME(), updated_by = @by
         FROM   dbo.congregations c
         JOIN   @file f ON f.name = c.Congregation AND f.state = c.State
         WHERE  c.attending = 0;
         SET @again = @@ROWCOUNT;

         INSERT INTO dbo.congregations (Congregation, State, attending, updated_at, updated_by)
         SELECT f.name, f.state, 1, SYSUTCDATETIME(), @by
         FROM   @file f
         WHERE  NOT EXISTS (SELECT 1 FROM dbo.congregations c WITH (UPDLOCK, HOLDLOCK)
                            WHERE c.Congregation = f.name AND c.State = f.state);
         SET @added = @@ROWCOUNT;

         IF @markMissing = 1
         BEGIN
             UPDATE c
             SET    attending = 0, updated_at = SYSUTCDATETIME(), updated_by = @by
             FROM   dbo.congregations c
             WHERE  c.attending = 1
               AND  c.Congregation IS NOT NULL AND c.Congregation <> N''
               AND  NOT EXISTS (SELECT 1 FROM @file f
                                WHERE f.name = c.Congregation AND f.state = c.State);
             SET @gone = @@ROWCOUNT;
         END
         COMMIT TRANSACTION;
         SELECT @added AS added, @again AS again, @gone AS notAttending;`,
        (req) => {
            req.input("rows", sql.NVarChar(sql.MAX), JSON.stringify(rows.map(({ name, state }) => ({ name, state }))));
            req.input("markMissing", sql.Bit, markMissing ? 1 : 0);
            req.input("by", sql.NVarChar(100), by);
        },
    ));
    return result.recordset[0];
}
