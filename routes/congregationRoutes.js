/**
 * @file routes/congregationRoutes.js
 * @description The Congregations page (3.26.0): the list of congregations
 * attending the convention, which sign-up, My Account, Edit Volunteer and
 * Create Volunteer offer. Convention admins only
 * (convention.manageCongregations).
 *
 *   GET  /oversight/tools/congregations              The page
 *   GET  /oversight/tools/congregations/download     The list as CSV
 *   POST /api/convention/congregations/add           { name, state }
 *   POST /api/convention/congregations/rename        { from, to }
 *   POST /api/convention/congregations/attending     { name, state, attending }
 *   POST /api/convention/congregations/delete        { name, state }
 *   POST /api/convention/congregations/preview       The CSV file as the body
 *   POST /api/convention/congregations/import        { rows, markMissing }
 *
 * Reading a file is lib/congregationCsv.js; the database is lib/congregations.js.
 */

import express from "express";
import { requirePermission } from "../middleware/requirePermission.js";
import { rebindRequestContext } from "../middleware/demoContext.js";
import {
    checkCongregation,
    congregationKey,
    congregationLabel,
    congregationsToCsv,
    decodeCsv,
    parseCongregations,
    MAX_ROWS,
} from "../lib/congregationCsv.js";
import {
    listCongregations,
    addCongregation,
    renameCongregation,
    setCongregationAttending,
    deleteCongregation,
    previewCongregations,
    importCongregations,
    isSameCongregationError,
} from "../lib/congregations.js";

/** Largest file taken. */
const MAX_FILE = "512kb";

/**
 * @param {{ csrfProtection: import("csurf").RequestHandler, logError?: (...args: any[]) => void }} deps
 * @returns {import("express").Router}
 */
export function congregationRouter({ csrfProtection, logError = console.error }) {
    const router = express.Router();

    /**
     * Who to record a change under.
     *
     * @param {import("express").Request} req
     * @returns {string}
     */
    function changedBy(req) {
        return String(req.session.userEmail || `volunteer ${req.session.userId}`).slice(0, 100);
    }

    /**
     * A congregation already on the list, as the page sent it back: its text
     * exactly, since older rows may not pass today's checks.
     *
     * @param {any} input
     * @returns {import("../lib/congregationCsv.js").Congregation|null}
     */
    function listed(input) {
        const name = typeof input?.name === "string" ? input.name.slice(0, 255) : "";
        const state = typeof input?.state === "string" ? input.state.slice(0, 50) : "";
        return name.trim() ? { name, state } : null;
    }

    /**
     * Run a handler; anything unexpected becomes a 500 with a plain message.
     *
     * @param {(req: import("express").Request, res: import("express").Response) => Promise<any>} fn
     * @returns {import("express").RequestHandler}
     */
    function answer(fn) {
        return async (req, res) => {
            try {
                await fn(req, res);
            } catch (err) {
                logError(`[congregations] ${req.method} ${req.path}`, err);
                res.status(500).json({ error: "Something went wrong and nothing was saved. Please try again." });
            }
        };
    }

    // ── Page and download ────────────────────────────────────────────────

    router.get("/oversight/tools/congregations", requirePermission("convention.manageCongregations"), csrfProtection, async (req, res) => {
        try {
            res.render("authentication_and_accounts/congregations", {
                csrfToken: req.csrfToken(),
                congregations: await listCongregations(),
            });
        } catch (err) {
            logError("[GET /oversight/tools/congregations]", err);
            res.errorPage(500, "Could not load the congregations.");
        }
    });

    router.get("/oversight/tools/congregations/download", requirePermission("convention.manageCongregations"), async (req, res) => {
        try {
            const csv = congregationsToCsv(await listCongregations());
            res.set("Content-Type", "text/csv; charset=utf-8");
            res.set("Content-Disposition", 'attachment; filename="congregations.csv"');
            res.send(csv);
        } catch (err) {
            logError("[GET /oversight/tools/congregations/download]", err);
            res.errorPage(500, "Could not make the file.");
        }
    });

    // ── One at a time ────────────────────────────────────────────────────

    router.post("/api/convention/congregations/add", requirePermission("convention.manageCongregations"), csrfProtection, answer(async (req, res) => {
        const { value, error } = checkCongregation(req.body || {});
        if (error) return res.status(400).json({ error });
        try {
            await addCongregation(value, changedBy(req));
        } catch (err) {
            if (!isSameCongregationError(err)) throw err;
            return res.status(409).json({ error: `${congregationLabel(value)} is already on the list.` });
        }
        return res.json({ success: true, message: `Added ${congregationLabel(value)}.` });
    }));

    router.post("/api/convention/congregations/rename", requirePermission("convention.manageCongregations"), csrfProtection, answer(async (req, res) => {
        const from = listed(req.body?.from);
        if (!from) return res.status(400).json({ error: "Which congregation?" });
        const { value: to, error } = checkCongregation(req.body?.to || {});
        if (error) return res.status(400).json({ error });
        try {
            const result = await renameCongregation(from, to, changedBy(req));
            if (!result.found) {
                return res.status(404).json({ error: "That congregation has changed. Reload the page and try again." });
            }
            const people = result.volunteers;
            return res.json({
                success: true,
                message: `Saved ${congregationLabel(to)}.${people ? ` ${people} volunteer${people === 1 ? "'s record was" : "s' records were"} updated.` : ""}`,
            });
        } catch (err) {
            if (!isSameCongregationError(err)) throw err;
            return res.status(409).json({ error: `${congregationLabel(to)} is already on the list.` });
        }
    }));

    router.post("/api/convention/congregations/attending", requirePermission("convention.manageCongregations"), csrfProtection, answer(async (req, res) => {
        const c = listed(req.body);
        if (!c || typeof req.body.attending !== "boolean") return res.status(400).json({ error: "Which congregation?" });
        if (!(await setCongregationAttending(c, req.body.attending, changedBy(req)))) {
            return res.status(404).json({ error: "That congregation has changed. Reload the page and try again." });
        }
        return res.json({ success: true });
    }));

    router.post("/api/convention/congregations/delete", requirePermission("convention.manageCongregations"), csrfProtection, answer(async (req, res) => {
        const c = listed(req.body);
        if (!c) return res.status(400).json({ error: "Which congregation?" });
        if (!(await deleteCongregation(c))) {
            return res.status(409).json({
                error: "It wasn't deleted: a volunteer has it (perhaps an archived one). Mark it as not attending instead.",
            });
        }
        return res.json({ success: true, message: `Deleted ${congregationLabel(c)}.` });
    }));

    // ── Upload ───────────────────────────────────────────────────────────

    router.post(
        "/api/convention/congregations/preview",
        requirePermission("convention.manageCongregations"),
        csrfProtection,
        express.raw({ type: () => true, limit: MAX_FILE }),
        // Reading the body loses the request's context, as with multer.
        rebindRequestContext,
        answer(async (req, res) => {
            let parsed;
            try {
                parsed = parseCongregations(decodeCsv(req.body));
            } catch (err) {
                return res.status(400).json({ error: err.message });
            }
            return res.json({
                rows: parsed.rows,
                problems: parsed.problems,
                ...(await previewCongregations(parsed.rows)),
            });
        }),
    );

    router.post("/api/convention/congregations/import", requirePermission("convention.manageCongregations"), csrfProtection, answer(async (req, res) => {
        const input = req.body?.rows;
        if (!Array.isArray(input) || !input.length || input.length > MAX_ROWS) {
            return res.status(400).json({ error: "There are no congregations to save." });
        }
        /** @type {Map<string, import("../lib/congregationCsv.js").Congregation>} */
        const rows = new Map();
        for (const row of input) {
            const { value, error } = checkCongregation(row || {});
            if (error) return res.status(400).json({ error: "The file changed since the preview. Please choose it again." });
            rows.set(congregationKey(value), value);
        }
        const result = await importCongregations([...rows.values()], {
            markMissing: req.body.markMissing === true,
            by: changedBy(req),
        });
        const parts = [`${result.added} added`];
        if (result.again) parts.push(`${result.again} attending again`);
        if (result.notAttending) parts.push(`${result.notAttending} marked not attending`);
        return res.json({ success: true, message: `The list was saved: ${parts.join(", ")}.` });
    }));

    // A file over the limit, or one that can't be read.
    router.use("/api/convention/congregations", (err, _req, res, next) => {
        if (err?.type === "entity.too.large") {
            return res.status(413).json({ error: "That file is too big. A congregation list should be under 512 KB." });
        }
        return next(err);
    });

    return router;
}
