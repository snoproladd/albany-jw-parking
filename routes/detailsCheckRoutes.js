/**
 * @file routes/detailsCheckRoutes.js
 * @description The yearly details check (3.27.0).
 *
 *   GET  /check-details                    Your details, to confirm or change
 *   POST /check-details                    "Everything's right"
 *   POST /edit-volunteer/details-checked   Oversight confirms for someone
 *
 * middleware/detailsCheck.js sends people here; lib/detailsCheck.js saves.
 */

import express from "express";
import { signedInRoute } from "../middleware/publicRoute.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { getCongregations, getOwnVolunteerRecord } from "../lib/dbSync.js";
import { withScope } from "../lib/sql.js";
import { isCongregationListPending, tidyCongregation } from "../lib/congregations.js";
import { markDetailsChecked, mustChooseCongregation } from "../lib/detailsCheck.js";

/**
 * @param {{ csrfProtection: import("express").RequestHandler, logError?: (...args: any[]) => void }} deps
 * @returns {import("express").Router}
 */
export function detailsCheckRouter({ csrfProtection, logError = console.error }) {
    const router = express.Router();

    /**
     * Sign-in check; they come back here afterwards.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     * @returns {void}
     */
    function requireAuth(req, res, next) {
        if (!req.session.userId) {
            req.session.returnTo = "/check-details";
            return res.redirect("/login");
        }
        next();
    }

    /**
     * Draw the page.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {string|null} error
     * @returns {Promise<void>}
     */
    async function render(req, res, error) {
        const [person, congregations, listPending, year] = await Promise.all([
            getOwnVolunteerRecord(req.session.userId),
            getCongregations(),
            isCongregationListPending(),
            getActiveYear(),
        ]);
        if (!person) return res.redirect("/login");
        return res.status(error ? 400 : 200).render("authentication_and_accounts/checkDetails", {
            csrfToken: req.csrfToken(),
            person,
            congregations,
            year,
            error,
            chooseCongregation: mustChooseCongregation(person, congregations, listPending),
        });
    }

    router.get("/check-details", requireAuth, signedInRoute("own yearly details check"), csrfProtection, async (req, res) => {
        try {
            await render(req, res, null);
        } catch (err) {
            logError("[GET /check-details]", err);
            res.errorPage(500, "Could not load your details.");
        }
    });

    router.post("/check-details", requireAuth, signedInRoute("own yearly details check"), csrfProtection, async (req, res) => {
        const id = req.session.userId;
        try {
            const [person, congregations, listPending, year] = await Promise.all([
                getOwnVolunteerRecord(id),
                getCongregations(),
                isCongregationListPending(),
                getActiveYear(),
            ]);
            if (!person) return res.redirect("/login");

            let congregation = null;
            if (mustChooseCongregation(person, congregations, listPending)) {
                const chosen = await tidyCongregation(req.body?.congregation);
                const listed = listPending || congregations.includes(chosen.value);
                if (!chosen.value || !listed) {
                    return await render(req, res, chosen.error || "Please choose your congregation.");
                }
                congregation = chosen.value;
            }
            const by = req.session.userEmail || `volunteer ${id}`;
            await withScope("system", () => markDetailsChecked(id, year, by, congregation));

            req.session.detailsCheckedYear = year;
            const next = req.session.afterDetailsCheck;
            req.session.afterDetailsCheck = null;
            return res.redirect(next || "/");
        } catch (err) {
            logError("[POST /check-details]", err);
            return res.errorPage(500, "Could not save that. Please try again.");
        }
    });

    /** Body (JSON): { targetUserId }. Response: { success, year, message? } */
    router.post(
        "/edit-volunteer/details-checked",
        requireAuth,
        requirePermission("volunteers.edit"),
        csrfProtection,
        async (req, res) => {
            const id = Number(req.body?.targetUserId);
            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({ success: false, message: "No volunteer selected." });
            }
            try {
                const year = await getActiveYear();
                const by = req.session.userEmail || `volunteer ${req.session.userId}`;
                if (!(await markDetailsChecked(id, year, by))) {
                    return res.status(404).json({ success: false, message: "They haven't finished signing up, or aren't in your department." });
                }
                return res.json({ success: true, year });
            } catch (err) {
                logError("[POST /edit-volunteer/details-checked]", err);
                return res.status(500).json({ success: false, message: "Server error." });
            }
        },
    );

    return router;
}
