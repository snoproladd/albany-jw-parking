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
import { exec, forgetConventionSetting, getConventionSetting } from "./dbSync.js";
import { withScope } from "./sql.js";
import { checkCongregation, congregationKey, congregationLabel, likelyMatch } from "./congregationCsv.js";

/** @typedef {import("./congregationCsv.js").Congregation} Congregation */

/**
 * @typedef {Congregation & { attending: boolean, lastAttending: boolean,
 *                            thisYear: number, volunteers: number,
 *                            updatedAt: Date|null, updatedBy: string|null }} CongregationRow
 */

/**
 * Set whether the new list is waited for, inside a transaction.
 *
 * @param {"0"|"1"} value
 * @returns {string} SQL.
 */
const settingSql = (value) => `
         MERGE dbo.convention_settings AS t
         USING (SELECT N'congregations.list_pending' AS setting_key) AS s ON t.setting_key = s.setting_key
         WHEN MATCHED THEN UPDATE SET setting_value = N'${value}', updated_at = SYSUTCDATETIME(), updated_by = NULL
         WHEN NOT MATCHED THEN INSERT (setting_key, setting_value) VALUES (s.setting_key, N'${value}');`;

/** Once the list is ready: volunteers' records get its capitals (3.29.0). */
const LIST_SPELLING_SQL = `
         UPDATE v
         SET    congregation = CONCAT(c.Congregation, N', ', c.State)
         FROM   dbo.volunteer_in v
         JOIN   dbo.congregations c ON v.congregation = CONCAT(c.Congregation, N', ', c.State)
         WHERE  v.assignedToConv = 1 AND c.attending = 1
           AND  v.congregation COLLATE Latin1_General_BIN2
                <> CAST(CONCAT(c.Congregation, N', ', c.State) AS VARCHAR(100)) COLLATE Latin1_General_BIN2;`;

/**
 * SQL: whether someone is one of this convention year's volunteers (3.30.1):
 * they confirmed their details for it, are active in a department, or have a
 * request to serve that wasn't turned down. After a rollover nobody is, until
 * they come back.
 *
 * @param {string} v  Alias of volunteer_in.
 * @returns {string} A condition.
 */
const thisYearSql = (v) => {
    const year = "(SELECT MAX(year) FROM dbo.convention_years WHERE status = 'active')";
    return `(${v}.details_checked_year = ${year}
             OR EXISTS (SELECT 1 FROM dbo.department_members ym
                        WHERE ym.volunteer_id = ${v}.id AND ym.active_current_year = 1)
             OR EXISTS (SELECT 1 FROM dbo.volunteer_requests yr
                        WHERE yr.volunteer_id = ${v}.id AND yr.year = ${year}
                          AND yr.status NOT LIKE N'denied%'))`;
};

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
 * Every congregation, with how many volunteers have it: this year's, and
 * everyone on file. Archived and deleted people aren't counted.
 *
 * @returns {Promise<CongregationRow[]>}
 */
export async function listCongregations() {
    const result = await withScope("system", () => exec(
        `SELECT c.Congregation AS name, ISNULL(c.State, N'') AS state,
                c.attending, c.last_attending AS lastAttending, c.updated_at AS updatedAt, c.updated_by AS updatedBy,
                ISNULL(n.thisYear, 0) AS thisYear, ISNULL(n.onFile, 0) AS volunteers
         FROM   dbo.congregations c
         LEFT JOIN (
             SELECT x.congregation, COUNT(*) AS onFile, SUM(x.thisYear) AS thisYear
             FROM (SELECT v.congregation, CASE WHEN ${thisYearSql("v")} THEN 1 ELSE 0 END AS thisYear
                   FROM   dbo.volunteer_in v
                   WHERE  v.assignedToConv = 1 AND v.registration_status NOT IN ('archived', 'deleted')) x
             GROUP BY x.congregation
         ) n ON n.congregation = CONCAT(c.Congregation, N', ', c.State)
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
 * deletes. The list then counts as ready (3.27.0).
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
         ${settingSql("0")}
         ${LIST_SPELLING_SQL}
         COMMIT TRANSACTION;
         SELECT @added AS added, @again AS again, @gone AS notAttending;`,
        (req) => {
            req.input("rows", sql.NVarChar(sql.MAX), JSON.stringify(rows.map(({ name, state }) => ({ name, state }))));
            req.input("markMissing", sql.Bit, markMissing ? 1 : 0);
            req.input("by", sql.NVarChar(100), by);
        },
    ));
    forgetConventionSetting(PENDING_KEY);
    return result.recordset[0];
}

// ── A new list every convention year (3.27.0) ───────────────────────────

/** Setting: '1' from the moment the list is started over until it is ready. */
const PENDING_KEY = "congregations.list_pending";

/**
 * Whether this year's list still has to be put in. Until it is, people choose
 * from every congregation the site knows, or type one. Never throws.
 *
 * @returns {Promise<boolean>}
 */
export async function isCongregationListPending() {
    return (await getConventionSetting(PENDING_KEY)) === "1";
}

/**
 * Mark everything not attending, remembering which ones were, and wait for a
 * new list. The rollover does the same (startConventionYear() in dbSync.js).
 *
 * @param {string} by
 * @returns {Promise<number>} How many were attending.
 */
export async function startNewCongregationList(by) {
    const result = await withScope("system", () => exec(
        `SET XACT_ABORT ON;
         DECLARE @cleared INT = 0;
         BEGIN TRANSACTION;
         IF EXISTS (SELECT 1 FROM dbo.congregations WHERE attending = 1)
         BEGIN
             SELECT @cleared = COUNT(*) FROM dbo.congregations WHERE attending = 1;
             UPDATE dbo.congregations
             SET    last_attending = attending, attending = 0,
                    updated_at = SYSUTCDATETIME(), updated_by = @by
             WHERE  attending = 1 OR last_attending = 1;
         END
         ${settingSql("1")}
         COMMIT TRANSACTION;
         SELECT @cleared AS cleared;`,
        (req) => { req.input("by", sql.NVarChar(100), by); },
    ));
    forgetConventionSetting(PENDING_KEY);
    return result.recordset[0].cleared;
}

/**
 * Say the list is ready, first bringing back the ones that were attending
 * before when asked.
 *
 * @param {{ useLast: boolean, by: string }} opts
 * @returns {Promise<{ ready: boolean, attending: number }>} ready: false when
 *   nothing would be attending; nothing is changed then.
 */
export async function finishCongregationList({ useLast, by }) {
    const result = await withScope("system", () => exec(
        `SET XACT_ABORT ON;
         DECLARE @attending INT;
         BEGIN TRANSACTION;
         IF @useLast = 1
             UPDATE dbo.congregations
             SET    attending = 1, updated_at = SYSUTCDATETIME(), updated_by = @by
             WHERE  last_attending = 1 AND attending = 0;
         SELECT @attending = COUNT(*) FROM dbo.congregations
         WHERE  attending = 1 AND Congregation IS NOT NULL AND Congregation <> N'';
         IF @attending > 0
         BEGIN
             ${settingSql("0")}
             ${LIST_SPELLING_SQL}
         END
         COMMIT TRANSACTION;
         SELECT @attending AS attending;`,
        (req) => {
            req.input("useLast", sql.Bit, useLast ? 1 : 0);
            req.input("by", sql.NVarChar(100), by);
        },
    ));
    forgetConventionSetting(PENDING_KEY);
    const { attending } = result.recordset[0];
    return { ready: attending > 0, attending };
}

/**
 * Volunteers whose congregation isn't one of those attending, by congregation.
 *
 * @returns {Promise<Array<{ label: string, listed: boolean, people: string[], earlier: string[] }>>}
 *   listed: on the list as not attending. people: this year's (3.30.1);
 *   earlier: everyone else on file. This year's come first.
 */
export async function listUnmatchedVolunteers() {
    const result = await withScope("system", () => exec(
        `SELECT v.congregation AS label, v.firstName, v.lastName, v.suffix,
                CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.congregations c
                                       WHERE v.congregation = CONCAT(c.Congregation, N', ', c.State))
                     THEN 1 ELSE 0 END AS BIT) AS listed,
                CAST(CASE WHEN ${thisYearSql("v")} THEN 1 ELSE 0 END AS BIT) AS thisYear
         FROM   dbo.volunteer_in v
         WHERE  v.assignedToConv = 1
           AND  v.registration_status NOT IN ('archived', 'deleted')
           AND  LTRIM(RTRIM(ISNULL(v.congregation, ''))) <> ''
           AND  NOT EXISTS (SELECT 1 FROM dbo.congregations c
                            WHERE c.attending = 1
                              AND v.congregation = CONCAT(c.Congregation, N', ', c.State))
         ORDER BY v.congregation, v.lastName, v.firstName;`,
    ));
    /** @type {Map<string, { label: string, listed: boolean, people: string[], earlier: string[] }>} */
    const groups = new Map();
    for (const r of result.recordset || []) {
        const key = r.label.trim().toLowerCase();
        if (!groups.has(key)) groups.set(key, { label: r.label, listed: !!r.listed, people: [], earlier: [] });
        groups.get(key)[r.thisYear ? "people" : "earlier"].push([r.firstName, r.lastName, r.suffix].filter(Boolean).join(" ") || "(no name)");
    }
    return [...groups.values()].sort((a, b) => Number(b.people.length > 0) - Number(a.people.length > 0));
}

/**
 * Give everyone with one congregation text another congregation, which has to
 * be attending.
 *
 * @param {string} label  As it is on their records.
 * @param {string} to     "Name, State".
 * @returns {Promise<number>} How many were changed.
 */
export async function moveVolunteersToCongregation(label, to) {
    const result = await withScope("system", () => exec(
        `UPDATE dbo.volunteer_in
         SET    congregation = @to
         WHERE  assignedToConv = 1 AND congregation = @label
           AND  EXISTS (SELECT 1 FROM dbo.congregations c
                        WHERE c.attending = 1 AND CONCAT(c.Congregation, N', ', c.State) = @to);
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input("label", sql.NVarChar(400), label);
            req.input("to", sql.NVarChar(100), to);
        },
    ));
    return result.recordset[0].n;
}

/**
 * "Name, State" text as its two parts.
 *
 * @param {string} label
 * @returns {Congregation}
 */
export function splitCongregationLabel(label) {
    const at = label.lastIndexOf(",");
    return at < 0 ? { name: label.trim(), state: "" } : { name: label.slice(0, at).trim(), state: label.slice(at + 1).trim() };
}

/**
 * A congregation as someone gave it, ready to save. While the list is waited
 * for it may be typed, so its state is checked and the spelling already on the
 * list is used when there is one. Otherwise it was chosen, and stays as it is.
 *
 * @param {unknown} text  "Name, State".
 * @returns {Promise<{ value: string|null, error: string|null }>}
 */
export async function tidyCongregation(text) {
    const label = typeof text === "string" ? text.trim() : "";
    if (!label) return { value: null, error: null };
    if (!(await isCongregationListPending())) return { value: label, error: null };

    const { value, error } = checkCongregation(splitCongregationLabel(label));
    const result = await withScope("system", () => exec(
        `SELECT TOP (1) CONCAT(Congregation, N', ', State) AS label
         FROM   dbo.congregations
         WHERE  CONCAT(Congregation, N', ', State) IN (@typed, @tidied);`,
        (req) => {
            req.input("typed", sql.NVarChar(400), label.slice(0, 400));
            req.input("tidied", sql.NVarChar(400), value ? congregationLabel(value) : null);
        },
    ));
    const known = result.recordset?.[0]?.label;
    if (known) return { value: known, error: null };
    return value
        ? { value: congregationLabel(value), error: null }
        : { value: null, error: `Please check your congregation. ${error}` };
}
