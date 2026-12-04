/**
 * @file lib/decentlyFiles.js
 * @description Decently run files (3.17.0): every Decently export and import
 * keeps the CSV itself in Azure Blob Storage (private container
 * `decently-files`; lib/blobStorage.js), and the run's row in decently_runs
 * points at it (dbSync setDecentlyRunFile). Files are served only through
 * GET /api/recruits/decently-runs/:runId/file.
 *
 * Blob name: `[dev/][demo/]<department id>/<year>/<run id>-<export|import>.csv`.
 * `dev/` outside production (NODE_ENV), so a local or rehearsal database's
 * run ids never land on live's file names in the shared storage account.
 *
 * Retention: when a rollover closes a year, purgeDecentlyYear() deletes that
 * year's files and the people in its runs (decently_run_people); the runs
 * and their counts stay, marked file_removed_at.
 *
 * Saving or purging never throws: a failure is logged and the export,
 * import or rollover goes on.
 */

import { getRequestContext } from "./sql.js";
import { uploadDecentlyFile, deleteDecentlyFileBlob } from "./blobStorage.js";
import { setDecentlyRunFile, getDecentlyFilesForYear, clearDecentlyYear } from "./dbSync.js";

/**
 * Log an error with this module's prefix.
 *
 * @param {...any} args
 * @returns {void}
 */
function logError(...args) {
    console.error("[decentlyFiles]", ...args);
}

/**
 * The blob name for a run's file.
 *
 * @param {{ isDemo: boolean, departmentId: number, year: number, runId: number, kind: 'export'|'import' }} p
 * @returns {string}
 */
export function decentlyBlobName({ isDemo, departmentId, year, runId, kind }) {
    const env = process.env.NODE_ENV === "production" ? "" : "dev/";
    return `${env}${isDemo ? "demo/" : ""}${departmentId}/${year}/${runId}-${kind === "import" ? "import" : "export"}.csv`;
}

/**
 * Store a run's CSV and point the run at it. Call in the run's department
 * (the same context that logged it).
 *
 * @param {{ runId: number|null, kind: 'export'|'import', year: number,
 *           departmentId: number|null, text: string|null }} p
 * @returns {Promise<boolean>} True when the file was stored.
 */
export async function saveDecentlyRunFile({ runId, kind, year, departmentId, text }) {
    if (!Number.isInteger(runId) || !Number.isInteger(departmentId) || typeof text !== "string" || !text.length) {
        return false;
    }
    try {
        const isDemo = getRequestContext()?.isDemo === true;
        const blobName = decentlyBlobName({ isDemo, departmentId, year, runId, kind });
        const bytes = await uploadDecentlyFile(blobName, text);
        await setDecentlyRunFile(runId, blobName, bytes);
        return true;
    } catch (err) {
        logError(`Saving the ${kind} file of run ${runId}:`, err?.message || err);
        return false;
    }
}

/**
 * After a rollover: delete the closed year's files and the people in its
 * runs (every department; system scope inside dbSync).
 *
 * @param {number} year  The year that was closed.
 * @returns {Promise<{ files: number, failed: number }>}
 */
export async function purgeDecentlyYear(year) {
    let files = 0;
    let failed = 0;
    try {
        const runs = await getDecentlyFilesForYear(year);
        /** @type {number[]} */
        const removed = [];
        for (const run of runs) {
            try {
                await deleteDecentlyFileBlob(run.blobName);
                removed.push(run.id);
                files += 1;
            } catch (err) {
                failed += 1;
                logError(`Deleting ${run.blobName}:`, err?.message || err);
            }
        }
        await clearDecentlyYear(year, removed);
    } catch (err) {
        logError(`Purging Decently files for ${year}:`, err?.message || err);
    }
    return { files, failed };
}
