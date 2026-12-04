/**
 * @file routes/recruitsRoutes.js
 * @description Recruits (3.15.0, TODO #9): this year's requests to serve,
 * department by department, and the Decently log.
 *
 * A person serves in a department for a year only when the department
 * confirms their request. The steps (volunteer_requests.status):
 *   1 requested             → the department approves or declines
 *   2 department_ok         → the convention (Volunteer Services) approves or declines
 *   3 sent_to_congregation  → the congregation's answer
 *   4 congregation_ok       → the convention approves or declines
 *   5 convention_ok         → the department confirms (active) or declines
 * Until the app replaces Decently, the department's Decently export (step
 * 2 → 3) and import (→ 5) carry the middle steps; the Volunteer Services
 * view does the same in the app.
 *
 * Page:
 *   GET  /oversight/tools/recruits                 The page (department.approveVolunteers,
 *                                                  departments.approveVolunteers)
 * Department (department.approveVolunteers):
 *   POST /api/recruits/department                  Approve / decline / confirm / send again / re-invite
 * Volunteer Services (departments.approveVolunteers):
 *   POST /api/recruits/convention                  Steps 2–4 for any department (3.16.0:
 *                                                  approve_meeting = step 4's "Approve all
 *                                                  that meet requirements")
 *   POST /api/recruits/standing                    Set or clear a person's standing (3.16.0)
 * Decently log (decently.run, departments.runDecentlyForAll):
 *   GET  /api/recruits/decently-runs               The department's runs for a year
 *   GET  /api/recruits/decently-runs/:runId        One run's people
 *   GET  /api/recruits/decently-runs/:runId/file   The run's own file (3.17.0)
 * Badge:
 *   GET  /api/recruits/waiting                     How many wait on the person asking
 */

import express from "express";
import { requirePermission, sessionCan } from "../middleware/requirePermission.js";
import {
    isRequestChainYear,
    getRecruitsFirstYear,
    getDepartmentRequests,
    getConventionRequests,
    getRequestStatusCounts,
    getUnassignedPool,
    moveVolunteerRequests,
    moveVolunteerRequestsAnyDepartment,
    confirmVolunteerRequests,
    declineVolunteerRequestsFinal,
    countRequestsWaiting,
    getDecentlyRuns,
    getDecentlyRunPeople,
    getDecentlyRunFile,
    getActiveDepartments,
    getDepartmentStandards,
    getRoleStandards,
    getAllDepartmentStandards,
    getFirstConventionDate,
    getStandingForYear,
    setVolunteerStanding,
} from "../lib/dbSync.js";
import { departmentFit, personFromProfile } from "../lib/roleStandards.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { publicSiteBaseUrl } from "../lib/messaging.js";
import { streamDecentlyFileToResponse } from "../lib/blobStorage.js";

/**
 * What the department's buttons do: the statuses a request may be in, and
 * where it goes.
 * @type {Readonly<Record<string, { from: string[], to: string }>>}
 */
const DEPARTMENT_MOVES = Object.freeze({
    approve:    { from: ["requested"], to: "department_ok" },
    deny:       { from: ["requested"], to: "denied_department" },
    send_again: { from: ["denied_convention"], to: "department_ok" },
    reinvite:   { from: ["denied_final", "denied_department"], to: "requested" },
});

/**
 * What Volunteer Services' buttons do (steps 2–4).
 * @type {Readonly<Record<string, { from: string[], to: string }>>}
 */
const CONVENTION_MOVES = Object.freeze({
    approve:              { from: ["department_ok"], to: "sent_to_congregation" },
    deny:                 { from: ["department_ok"], to: "denied_convention" },
    congregation_ok:      { from: ["sent_to_congregation"], to: "congregation_ok" },
    congregation_no:      { from: ["sent_to_congregation"], to: "denied_congregation" },
    approve_final:        { from: ["congregation_ok"], to: "convention_ok" },
    deny_final:           { from: ["congregation_ok"], to: "denied_convention" },
});

/**
 * Add each request's fit against its department's role standards (3.16.0)
 * and drop the raw profile (dates of birth never reach the page).
 * Departments never see standing: for them a standing condition counts as
 * met (Volunteer Services checks it). Volunteer Services sees standing; at
 * step 4 it is checked, before that it is "to confirm".
 *
 * @param {any[]} requests
 * @param {(r: any) => { ways: any[], roles: any[] }} standardsOf
 * @param {Date|null} firstDay
 * @param {{ standing?: Map<number, { standing: string }>|null }} [opts]  Volunteer Services only.
 * @returns {any[]}
 */
function withFit(requests, standardsOf, firstDay, opts = {}) {
    return requests.map(({ profile, ...r }) => {
        const standing = opts.standing ? opts.standing.get(r.volunteerId)?.standing ?? null : null;
        const person = personFromProfile(profile, firstDay, /** @type {any} */ (standing));
        const fit = departmentFit(standardsOf(r), person, {
            ignoreStanding: !opts.standing || r.status !== "congregation_ok",
        });
        const out = { ...r, fit };
        if (opts.standing) out.standing = standing;
        else delete out.fit.expectedExemplary;
        return out;
    });
}

/**
 * Clean a list of ids from a request body.
 *
 * @param {unknown} value
 * @returns {number[]}
 */
function idList(value) {
    return Array.isArray(value)
        ? value.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 2000)
        : [];
}

/**
 * Who did it, for status_by.
 *
 * @param {import("express").Request} req
 * @returns {string}
 */
function actor(req) {
    return String(req.session.userEmail || req.session.userName || `volunteer ${req.session.userId || "?"}`).slice(0, 200);
}

/**
 * Factory: build the Recruits router.
 *
 * @param {{
 *   csrfProtection: import("express").RequestHandler,
 *   logError: (...args: any[]) => void,
 * }} deps
 * @returns {import("express").Router}
 */
export function recruitsRouter({ csrfProtection, logError }) {
    const router = express.Router();

    /**
     * Sign-in check (the page is for signed-in oversight).
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     * @returns {void}
     */
    function requireAuth(req, res, next) {
        if (!req.session.userId) return res.redirect("/login");
        next();
    }

    /**
     * GET /oversight/tools/recruits
     * The Recruits page: the department view (steps 1 and 5, declined,
     * Decently export / import / history, the /join link) and, for Volunteer
     * Services, every department's requests waiting on the convention, the
     * unassigned pool and (3.16.5) every department's totals per step.
     */
    router.get(
        "/oversight/tools/recruits",
        requireAuth,
        requirePermission("department.approveVolunteers", "departments.approveVolunteers"),
        csrfProtection,
        async (req, res) => {
            try {
                const year = await getActiveYear();
                const [chain, firstYear] = await Promise.all([isRequestChainYear(year), getRecruitsFirstYear()]);
                const canDepartment = sessionCan(req.session, "department.approveVolunteers");
                const canConvention = sessionCan(req.session, "departments.approveVolunteers");
                const canDecently = sessionCan(req.session, "decently.run");

                const [requests, convention, pool, departments, statusCounts] = await Promise.all([
                    chain && canDepartment ? getDepartmentRequests(year) : [],
                    chain && canConvention ? getConventionRequests(year) : [],
                    chain && canConvention ? getUnassignedPool(year) : [],
                    getActiveDepartments(),
                    // 3.16.5: every department's totals per step, for Volunteer Services' step bar.
                    chain && canConvention ? getRequestStatusCounts(year) : {},
                ]);
                // Role standards (3.16.0): a fit flag on every request.
                const firstDay = chain ? await getFirstConventionDate(year) : null;
                let deptRequests = requests;
                let conventionRequests = convention;
                if (requests.length) {
                    const [ways, roles] = await Promise.all([getDepartmentStandards(), getRoleStandards()]);
                    deptRequests = withFit(requests, () => ({ ways, roles }), firstDay);
                }
                if (convention.length) {
                    const [all, standing] = await Promise.all([
                        getAllDepartmentStandards(),
                        getStandingForYear(year, convention.map((r) => r.volunteerId)),
                    ]);
                    conventionRequests = withFit(convention, (r) => all.get(r.departmentId) || { ways: [], roles: [] }, firstDay, { standing });
                }
                const dept = departments.find((d) => d.id === Number(req.departmentId));
                const joinLink = dept?.slug ? `${publicSiteBaseUrl()}/join/${encodeURIComponent(dept.slug)}` : null;

                return res.render("authentication_and_accounts/recruits", {
                    csrfToken: req.csrfToken(),
                    recruits: {
                        year,
                        chain,
                        firstYear,
                        departmentName: dept?.name || "",
                        joinLink,
                        canDepartment,
                        canConvention,
                        canDecently,
                        requests: deptRequests,
                        convention: conventionRequests,
                        pool,
                        statusCounts,
                    },
                });
            } catch (err) {
                logError("[GET /oversight/tools/recruits]", err);
                return res.errorPage(500, "Server error");
            }
        },
    );

    /**
     * POST /api/recruits/department
     * The department's buttons. Body: { action, ids: number[] (request ids), note? }
     *   approve / deny       step 1
     *   confirm / deny_final step 5 (Confirm skips Maybes)
     *   send_again           after the convention declined
     *   reinvite             reopen a declined request (step 1)
     * Response: { success, moved }
     */
    router.post(
        "/api/recruits/department",
        requireAuth,
        requirePermission("department.approveVolunteers"),
        csrfProtection,
        async (req, res) => {
            const action = String(req.body?.action || "");
            const ids = idList(req.body?.ids);
            const note = req.body?.note ? String(req.body.note).slice(0, 400) : null;
            if (!ids.length) return res.status(400).json({ success: false, error: "Nobody chosen." });
            try {
                const year = await getActiveYear();
                if (!(await isRequestChainYear(year)))
                    return res.status(409).json({ success: false, error: "This year doesn't use requests." });
                let moved = 0;
                if (action === "confirm") {
                    moved = await confirmVolunteerRequests(ids, actor(req));
                } else if (action === "deny_final") {
                    moved = await declineVolunteerRequestsFinal(ids, actor(req), note);
                } else if (DEPARTMENT_MOVES[action]) {
                    const m = DEPARTMENT_MOVES[action];
                    moved = (await moveVolunteerRequests({ ids, from: m.from, to: m.to, by: actor(req), note })).length;
                } else {
                    return res.status(400).json({ success: false, error: "Unknown action." });
                }
                return res.json({ success: true, moved });
            } catch (err) {
                logError("[POST /api/recruits/department]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /api/recruits/convention
     * Volunteer Services' buttons, for any department. Body:
     * { action, ids: number[] (request ids), note? }
     *   approve / deny                     step 2
     *   congregation_ok / congregation_no  step 3 (the congregation's answer)
     *   approve_final / deny_final         step 4
     * Response: { success, moved }
     */
    router.post(
        "/api/recruits/convention",
        requireAuth,
        requirePermission("departments.approveVolunteers"),
        csrfProtection,
        async (req, res) => {
            const action = String(req.body?.action || "");
            const m = CONVENTION_MOVES[action];
            const ids = idList(req.body?.ids);
            const note = req.body?.note ? String(req.body.note).slice(0, 400) : null;
            // Step 4's "Approve all that meet requirements" (3.16.0): the server
            // works out who meets them (standing set and fitting a role).
            if (action === "approve_meeting") {
                try {
                    const year = await getActiveYear();
                    const step4 = (await getConventionRequests(year)).filter((r) => r.status === "congregation_ok");
                    if (!step4.length) return res.json({ success: true, moved: 0 });
                    const firstDay = await getFirstConventionDate(year);
                    const [all, standing] = await Promise.all([
                        getAllDepartmentStandards(),
                        getStandingForYear(year, step4.map((r) => r.volunteerId)),
                    ]);
                    const meeting = withFit(step4, (r) => all.get(r.departmentId) || { ways: [], roles: [] }, firstDay, { standing })
                        .filter((r) => r.standing && r.fit.fits)
                        .map((r) => r.id);
                    if (!meeting.length) return res.json({ success: true, moved: 0 });
                    const moved = await moveVolunteerRequestsAnyDepartment({
                        ids: meeting, from: ["congregation_ok"], to: "convention_ok", by: actor(req), note,
                    });
                    return res.json({ success: true, moved: moved.length });
                } catch (err) {
                    logError("[POST /api/recruits/convention approve_meeting]", err);
                    return res.status(500).json({ success: false, error: "Server error." });
                }
            }
            if (!m) return res.status(400).json({ success: false, error: "Unknown action." });
            if (!ids.length) return res.status(400).json({ success: false, error: "Nobody chosen." });
            try {
                const moved = await moveVolunteerRequestsAnyDepartment({ ids, from: m.from, to: m.to, by: actor(req), note });
                return res.json({ success: true, moved: moved.length });
            } catch (err) {
                logError("[POST /api/recruits/convention]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /api/recruits/standing
     * Set or clear a person's standing for the active year (3.16.0). Only
     * Volunteer Services sees or sets it; departments see only whether
     * someone meets their standards. Nobody is told.
     * Body: { volunteerId: number, standing: 'good'|'exemplary'|null }
     * Response: { success }
     */
    router.post(
        "/api/recruits/standing",
        requireAuth,
        requirePermission("departments.approveVolunteers"),
        csrfProtection,
        async (req, res) => {
            const volunteerId = Number(req.body?.volunteerId);
            const raw = req.body?.standing;
            const standing = raw === "good" || raw === "exemplary" ? raw : null;
            if (!Number.isInteger(volunteerId) || volunteerId <= 0)
                return res.status(400).json({ success: false, error: "Invalid person." });
            if (raw && !standing)
                return res.status(400).json({ success: false, error: "Standing is good standing or exemplary." });
            try {
                const year = await getActiveYear();
                await setVolunteerStanding({ volunteerId, year, standing, source: "manual", by: actor(req) });
                return res.json({ success: true });
            } catch (err) {
                logError("[POST /api/recruits/standing]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * GET /api/recruits/decently-runs?year=
     * The department's Decently exports and imports, newest first (all
     * years when no year is given).
     */
    router.get(
        "/api/recruits/decently-runs",
        requireAuth,
        requirePermission("decently.run", "departments.runDecentlyForAll"),
        async (req, res) => {
            try {
                const y = Number(req.query.year);
                const runs = await getDecentlyRuns(Number.isInteger(y) ? y : null);
                return res.json({ success: true, runs });
            } catch (err) {
                logError("[GET /api/recruits/decently-runs]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * GET /api/recruits/decently-runs/:runId
     * One run's people, with their outcome.
     */
    router.get(
        "/api/recruits/decently-runs/:runId",
        requireAuth,
        requirePermission("decently.run", "departments.runDecentlyForAll"),
        async (req, res) => {
            const runId = Number(req.params.runId);
            if (!Number.isInteger(runId) || runId <= 0)
                return res.status(400).json({ success: false, error: "Invalid run." });
            try {
                const people = await getDecentlyRunPeople(runId);
                return res.json({ success: true, people });
            } catch (err) {
                logError("[GET /api/recruits/decently-runs/:runId]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * GET /api/recruits/decently-runs/:runId/file
     * The run's own CSV as exported or imported (3.17.0), streamed from
     * Blob Storage as a download. Only the department's own runs.
     */
    router.get(
        "/api/recruits/decently-runs/:runId/file",
        requireAuth,
        requirePermission("decently.run", "departments.runDecentlyForAll"),
        async (req, res) => {
            const runId = Number(req.params.runId);
            if (!Number.isInteger(runId) || runId <= 0)
                return res.status(400).json({ success: false, error: "Invalid run." });
            try {
                const file = await getDecentlyRunFile(runId);
                if (!file) return res.status(404).json({ success: false, error: "This run has no file." });
                const name = file.fileName || `decently-${file.kind}-${file.year}-${file.id}.csv`;
                await streamDecentlyFileToResponse(file.blobName, res, name);
            } catch (err) {
                logError("[GET /api/recruits/decently-runs/:runId/file]", err);
                if (!res.headersSent) return res.status(500).json({ success: false, error: "Could not get the file." });
                res.end();
            }
        },
    );

    /**
     * GET /api/recruits/waiting
     * How many requests wait on the person asking (the Tools badge).
     * Response: { success, count }
     */
    router.get(
        "/api/recruits/waiting",
        requireAuth,
        requirePermission("department.approveVolunteers", "departments.approveVolunteers"),
        async (req, res) => {
            try {
                const year = await getActiveYear();
                if (!(await isRequestChainYear(year))) return res.json({ success: true, count: 0 });
                const count = await countRequestsWaiting(year, {
                    department: sessionCan(req.session, "department.approveVolunteers"),
                    convention: sessionCan(req.session, "departments.approveVolunteers"),
                });
                return res.json({ success: true, count });
            } catch (err) {
                logError("[GET /api/recruits/waiting]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    return router;
}
