/**
 * @file routes/conventionYearRoutes.js
 * @description Endpoints behind the "Has the next convention year begun?"
 * prompt shown to convention admins on or after September 1 (a department's
 * ADMIN / ASSISTANT_ADMIN may not close the year for every department —
 * lib/departmentAccess.js canStartConventionYear, multi-department phase 2d).
 *
 *   GET  /api/convention-year/rollover-context
 *        Data the prompt needs (active/next year, the active year's dates
 *        for reference) plus a CSRF token, since the prompt can appear on
 *        pages that were not rendered with one.
 *
 *   POST /api/convention-year/snooze
 *        "Not yet" — hide the prompt for the rest of this session.
 *
 *   GET  /api/convention-year/rollover-access
 *        Who can carry their access into the next year (phase 3d-7f):
 *        per department, people in Oversight-tier or higher positions and
 *        department admins, with those positions and their individual
 *        grants; plus how many counting accounts will be archived.
 *
 *   POST /oversight/tools/start-year
 *        Close the active year and start the next one (see
 *        startConventionYear in lib/dbSync.js for exactly what it does).
 */

import express from "express";
import { getActiveYear, invalidateYearCache } from "../lib/conventionYear.js";
import { getConventionDays, startConventionYear } from "../lib/dbSync.js";
import { withScope } from "../lib/sql.js";
import { canStartConventionYear } from "../lib/departmentAccess.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { getRolloverAccessCandidates } from "../lib/positions.js";
import { purgeDecentlyYear } from "../lib/decentlyFiles.js";

/** Most convention days that can be created in one rollover. */
const MAX_ROLLOVER_DATES = 14;

/** SQL error numbers raised on purpose by startConventionYear(). */
const ROLLOVER_CONFLICT_ERRORS = new Set([50001, 50002]);

/**
 * Validate the picked dates: ISO "YYYY-MM-DD", real calendar dates, all in
 * `year`, no duplicates, 1..MAX_ROLLOVER_DATES of them.
 *
 * @param {unknown} dates
 * @param {number} year
 * @returns {{ ok: true, dates: string[] } | { ok: false, error: string }}
 */
function validateRolloverDates(dates, year) {
    if (!Array.isArray(dates) || dates.length === 0) {
        return { ok: false, error: "Select at least one convention date." };
    }
    if (dates.length > MAX_ROLLOVER_DATES) {
        return { ok: false, error: `Select no more than ${MAX_ROLLOVER_DATES} dates.` };
    }
    const clean = new Set();
    for (const d of dates) {
        if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) {
            return { ok: false, error: "Invalid date format." };
        }
        const parsed = new Date(`${d}T12:00:00Z`);
        if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== d) {
            return { ok: false, error: `${d} is not a real date.` };
        }
        if (Number(d.slice(0, 4)) !== year) {
            return { ok: false, error: `${d} is not in ${year}.` };
        }
        clean.add(d);
    }
    return { ok: true, dates: [...clean].sort() };
}

/**
 * Keep only the carry-over picks that are real candidates, so a crafted
 * request can't keep a Keyman position or someone else's grant.
 *
 * @param {unknown} rawPositions  [{ volunteerId, positionId }]
 * @param {unknown} rawGrants     [{ volunteerId, departmentId, key }]
 * @param {Awaited<ReturnType<typeof getRolloverAccessCandidates>>} candidates
 * @returns {{ keepPositions: Array<{ volunteerId: number, positionId: number }>,
 *             keepGrants: Array<{ volunteerId: number, departmentId: number, key: string }> }}
 */
function filterKeepLists(rawPositions, rawGrants, candidates) {
    const allowedPositions = new Set();
    const allowedGrants = new Set();
    for (const d of candidates.departments) {
        for (const p of d.people) {
            for (const item of p.items) {
                if (item.type === "position") allowedPositions.add(`${p.volunteerId}:${item.positionId}`);
                else allowedGrants.add(`${p.volunteerId}:${d.id}:${item.key}`);
            }
        }
    }
    const keepPositions = (Array.isArray(rawPositions) ? rawPositions : [])
        .map((x) => ({ volunteerId: Number(x?.volunteerId), positionId: Number(x?.positionId) }))
        .filter((x) => allowedPositions.has(`${x.volunteerId}:${x.positionId}`));
    const keepGrants = (Array.isArray(rawGrants) ? rawGrants : [])
        .map((x) => ({ volunteerId: Number(x?.volunteerId), departmentId: Number(x?.departmentId), key: String(x?.key ?? "") }))
        .filter((x) => allowedGrants.has(`${x.volunteerId}:${x.departmentId}:${x.key}`));
    return { keepPositions, keepGrants };
}

/**
 * Build the convention-year router.
 *
 * @param {{
 *   csrfProtection: import("express").RequestHandler,
 *   logError?:      Function,
 * }} deps
 * @returns {import("express").Router}
 */
export function conventionYearRouter({ csrfProtection, logError }) {
    const router = express.Router();

    /**
     * JSON guard: signed in, holding convention.startYear (convention
     * admins), not on the demo site. requirePermission() after it marks the
     * same key for the route audit.
     *
     * @param {import("express").Request}      req
     * @param {import("express").Response}     res
     * @param {import("express").NextFunction} next
     * @returns {void}
     */
    function requireRolloverRole(req, res, next) {
        if (!req.session?.userId) {
            res.status(401).json({ success: false, error: "Not signed in." });
            return;
        }
        if (!canStartConventionYear(req.session) || req.isDemo) {
            res.status(403).json({ success: false, error: "Not allowed." });
            return;
        }
        next();
    }

    /**
     * Format a convention_date (Date or string) as "YYYY-MM-DD".
     *
     * @param {Date|string} d
     * @returns {string}
     */
    function isoDate(d) {
        return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
    }

    /**
     * GET /api/convention-year/rollover-context
     * Returns the years involved, the active year's convention dates (shown
     * in the prompt for reference) and a fresh CSRF token.
     */
    router.get(
        "/api/convention-year/rollover-context",
        requireRolloverRole,
        requirePermission("convention.startYear"),
        csrfProtection,
        async (req, res) => {
            try {
                const activeYear = await getActiveYear();
                const days = await getConventionDays(activeYear);
                const currentDates = days
                    .filter((d) => d.convention_date)
                    .map((d) => ({ date: isoDate(d.convention_date), label: d.label }))
                    .sort((a, b) => a.date.localeCompare(b.date));

                res.json({
                    success: true,
                    activeYear,
                    nextYear: activeYear + 1,
                    currentDates,
                    csrfToken: req.csrfToken(),
                });
            } catch (err) {
                (logError || console.error)("rollover-context GET error:", err);
                res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * GET /api/convention-year/rollover-access
     * Carry-over candidates for the rollover prompt's "Who keeps their
     * access?" step (phase 3d-7f).
     */
    router.get(
        "/api/convention-year/rollover-access",
        requireRolloverRole,
        requirePermission("convention.startYear"),
        async (req, res) => {
            try {
                const candidates = await withScope("convention", () => getRolloverAccessCandidates());
                res.json({ success: true, ...candidates });
            } catch (err) {
                (logError || console.error)("rollover-access GET error:", err);
                res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /api/convention-year/snooze
     * Hide the prompt for the rest of this session. Stored against the
     * active year so it reappears if the year changes underneath.
     */
    router.post(
        "/api/convention-year/snooze",
        requireRolloverRole,
        requirePermission("convention.startYear"),
        csrfProtection,
        async (req, res) => {
            try {
                req.session.rolloverSnoozedFor = await getActiveYear();
                res.json({ success: true });
            } catch (err) {
                (logError || console.error)("rollover snooze POST error:", err);
                res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /oversight/tools/start-year
     * Body: { year, dates: string[], carryLocations, carryStructure, resetSigns,
     *         keepPositions?: [{ volunteerId, positionId }],
     *         keepGrants?: [{ volunteerId, departmentId, key }] }
     * `year` must be exactly the active year + 1.
     */
    router.post(
        "/oversight/tools/start-year",
        requireRolloverRole,
        requirePermission("convention.startYear"),
        csrfProtection,
        async (req, res) => {
            const body = req.body || {};
            try {
                const fromYear = await getActiveYear();
                const toYear = Number(body.year);

                if (toYear !== fromYear + 1) {
                    return res.status(400).json({
                        success: false,
                        error: `Only ${fromYear + 1} can be started right now.`,
                    });
                }

                const checked = validateRolloverDates(body.dates, toYear);
                if (!checked.ok) {
                    return res.status(400).json({ success: false, error: checked.error });
                }

                // Carry-over picks (phase 3d-7f), limited to real candidates.
                const candidates = await withScope("convention", () => getRolloverAccessCandidates());
                const { keepPositions, keepGrants } = filterKeepLists(body.keepPositions, body.keepGrants, candidates);

                const s = req.session;
                // Convention years are shared by every department, so the
                // rollover snapshots and copies all of them ("convention"
                // scope sees every department under row-level security).
                const summary = await withScope("convention", () => startConventionYear({
                    fromYear,
                    toYear,
                    dates: checked.dates,
                    carryLocations: body.carryLocations === true,
                    carryStructure: body.carryStructure === true,
                    resetSigns: body.resetSigns === true,
                    startedBy: s.userId,
                    editedBy: s.userEmail || "admin",
                    keepPositions,
                    keepGrants,
                }));

                invalidateYearCache();
                await getActiveYear(); // re-prime so SharePoint paths switch immediately
                delete req.session.rolloverSnoozedFor;

                // 3.17.0: the closed year's Decently files and the people in
                // its runs go (counts stay). After the transaction, never
                // blocking it; failures are logged by lib/decentlyFiles.js.
                purgeDecentlyYear(fromYear).catch((err) =>
                    (logError || console.error)("start-year Decently purge error:", err));

                return res.json({ success: true, fromYear, toYear, summary });
            } catch (err) {
                if (ROLLOVER_CONFLICT_ERRORS.has(err?.number)) {
                    invalidateYearCache();
                    return res.status(409).json({ success: false, error: err.message });
                }
                (logError || console.error)("start-year POST error:", err);
                return res.status(500).json({
                    success: false,
                    error: "Starting the new year failed. Nothing was changed.",
                });
            }
        },
    );

    return router;
}
