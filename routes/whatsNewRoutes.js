/**
 * @file routes/whatsNewRoutes.js
 * @description What's New (3.28.0).
 *
 *   GET  /whats-new            The page: every release with something for the
 *                              person reading. Opening it clears the notice.
 *   POST /api/whats-new/seen   Dismiss on the dashboard notice.
 */

import express from "express";
import { signedInRoute } from "../middleware/publicRoute.js";
import { compareVersions, markNewsSeen, newsFor } from "../lib/whatsNew.js";
import { getOwnVolunteerRecord } from "../lib/dbSync.js";

/**
 * @param {{ csrfProtection: import("express").RequestHandler, logError?: (...args: any[]) => void }} deps
 * @returns {import("express").Router}
 */
export function whatsNewRouter({ csrfProtection, logError = console.error }) {
    const router = express.Router();

    router.get("/whats-new", signedInRoute("what changed on the site"), csrfProtection, async (req, res) => {
        if (!req.session.userId) return res.redirect("/login");
        try {
            const person = await getOwnVolunteerRecord(req.session.userId);
            const seen = person?.last_seen_version || null;
            const releases = newsFor(res.locals.can).map((r) => ({
                ...r,
                isNew: !seen || compareVersions(r.version, seen) > 0,
            }));
            res.render("whatsNew", { csrfToken: req.csrfToken(), releases });
            // The page is on its way; a failure only leaves the notice up.
            await markNewsSeen(req.session.userId).catch((err) => logError("[GET /whats-new] mark seen", err));
        } catch (err) {
            logError("[GET /whats-new]", err);
            if (!res.headersSent) res.errorPage(500, "Could not load the page.");
        }
    });

    router.post("/api/whats-new/seen", signedInRoute("dismiss the update notice"), csrfProtection, async (req, res) => {
        if (!req.session.userId) return res.status(401).json({ success: false });
        try {
            await markNewsSeen(req.session.userId);
            return res.json({ success: true });
        } catch (err) {
            logError("[POST /api/whats-new/seen]", err);
            return res.status(500).json({ success: false });
        }
    });

    return router;
}
