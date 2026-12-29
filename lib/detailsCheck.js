/**
 * @file lib/detailsCheck.js
 * @description The yearly details check (3.27.0): once a convention year,
 * everyone with an account confirms that their details are still right
 * (volunteer_in.details_checked_year, scripts/migrations/details_check.sql).
 * middleware/detailsCheck.js sends people to the page and
 * routes/detailsCheckRoutes.js saves the answer. A new sign-up counts as
 * checked (markDraftCompleted() in lib/dbSync.js).
 */

import sql from "mssql";
import { exec } from "./dbSync.js";
import { withScope } from "./sql.js";

/**
 * Whether someone still has to check their details for a year, or has to
 * choose their congregation again because it isn't on the list now that the
 * list is in (3.29.0). People whose
 * sign-up isn't finished are not asked: they are still filling them in.
 *
 * @param {number} volunteerId
 * @param {number} year       The active convention year.
 * @param {boolean} listReady  This year's congregation list is in.
 * @returns {Promise<boolean>}
 */
export async function needsDetailsCheck(volunteerId, year, listReady) {
    const result = await withScope("system", () => exec(
        `SELECT 1 AS needed FROM dbo.volunteer_in
         WHERE  id = @id AND registration_status = 'completed'
           AND  (ISNULL(details_checked_year, 0) < @year
                 OR (@listReady = 1 AND assignedToConv = 1 AND LTRIM(RTRIM(ISNULL(congregation, ''))) <> ''
                     AND EXISTS (SELECT 1 FROM dbo.congregations WHERE attending = 1)
                     AND NOT EXISTS (SELECT 1 FROM dbo.congregations c
                                     WHERE c.attending = 1
                                       AND volunteer_in.congregation = CONCAT(c.Congregation, N', ', c.State))));`,
        (req) => {
            req.input("id", sql.Int, volunteerId);
            req.input("year", sql.Int, year);
            req.input("listReady", sql.Bit, listReady ? 1 : 0);
        },
    ));
    return (result.recordset || []).length > 0;
}

/**
 * Record that someone's details were checked. Runs in the caller's scope, so
 * oversight reaches only the people in their own department.
 *
 * @param {number} volunteerId
 * @param {number} year
 * @param {string} by  Who confirmed.
 * @param {string|null} [congregation]  "Name, State" chosen on the check page;
 *   left out, their congregation stays as it is.
 * @returns {Promise<boolean>} false when there is no such volunteer.
 */
export async function markDetailsChecked(volunteerId, year, by, congregation = null) {
    const result = await exec(
        `UPDATE dbo.volunteer_in
         SET    details_checked_year = @year,
                details_checked_at   = SYSUTCDATETIME(),
                details_checked_by   = @by,
                congregation   = COALESCE(@congregation, congregation),
                assignedToConv = CASE WHEN @congregation IS NULL THEN assignedToConv ELSE 1 END
         WHERE  id = @id AND registration_status = 'completed';
         SELECT @@ROWCOUNT AS n;`,
        (req) => {
            req.input("id", sql.Int, volunteerId);
            req.input("year", sql.Int, year);
            req.input("by", sql.NVarChar(100), String(by).slice(0, 100));
            req.input("congregation", sql.NVarChar(100), congregation);
        },
    );
    return (result.recordset?.[0]?.n || 0) > 0;
}

/**
 * Whether someone has to choose their congregation before confirming: they
 * have none, or theirs isn't on the new list. While the new list isn't in
 * (or can't be read), what they have is accepted.
 *
 * @param {{ assignedToConv?: boolean|null, congregation?: string|null }} person
 * @param {string[]} congregations  The ones attending, "Name, State".
 * @param {boolean} listPending
 * @returns {boolean}
 */
export function mustChooseCongregation(person, congregations, listPending) {
    const own = (person.congregation || "").trim().toLowerCase();
    if (!own) return listPending || congregations.length > 0;
    if (!person.assignedToConv || listPending || !congregations.length) return false;
    return !congregations.some((c) => c.trim().toLowerCase() === own);
}
