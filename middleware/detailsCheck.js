/**
 * @file middleware/detailsCheck.js
 * @description The yearly details check (3.27.0): signed-in people who haven't
 * confirmed their details for the active convention year are sent to
 * /check-details from whatever page they open, and on to that page afterwards.
 *
 * 3.29.0: so are people whose congregation isn't on this year's list, once it
 * is in, even if they had checked before.
 *
 * Only pages are redirected, never data requests or saves. My Account stays
 * open so they can correct something; it shows a line about the check from
 * `res.locals.detailsCheck`. Shared counting accounts and the demo site are
 * left alone. If the check can't be read, the page opens as usual.
 *
 * Must be mounted after the session, the department and permissions.
 */

import { getActiveYear } from "../lib/conventionYear.js";
import { isCongregationListPending } from "../lib/congregations.js";
import { needsDetailsCheck } from "../lib/detailsCheck.js";
import { isCountingAccount } from "../lib/positions.js";

/** Pages that open without the check. */
const OPEN_PATHS = [
    "/check-details", "/my-account", "/confirm-email", "/login", "/logout", "/auth",
    "/reset-password", "/invite", "/rv", "/privacy", "/terms", "/health", "/account", "/webhook",
    "/internal", "/api", "/js", "/styles", "/vendor", "/images", "/fonts",
];

/**
 * Whether a path is one of OPEN_PATHS or under it.
 *
 * @param {string} path
 * @returns {boolean}
 */
function isOpen(path) {
    return OPEN_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

/**
 * @param {import("express").Request}      req
 * @param {import("express").Response}     res
 * @param {import("express").NextFunction} next
 * @returns {Promise<void>}
 */
export async function detailsCheckMiddleware(req, res, next) {
    res.locals.detailsCheck = null;
    const isPage = req.method === "GET" && String(req.headers.accept || "").includes("text/html");
    const userId = req.session?.userId;
    if (!isPage || !userId || req.isDemo || isCountingAccount(req.session)) return next();

    try {
        const year = await getActiveYear();
        const listReady = !(await isCongregationListPending());
        // Asked again when the list comes in: theirs may not be on it.
        const checked = `${year}|${listReady ? "list" : "no list"}`;
        if (req.session.detailsChecked === checked) return next();
        if (!(await needsDetailsCheck(userId, year, listReady))) {
            req.session.detailsChecked = checked;
            return next();
        }
        res.locals.detailsCheck = { year };
    } catch (err) {
        console.error(`[${new Date().toISOString()}] [middleware/detailsCheck.js]`, "Could not read the details check:", err);
        return next();
    }

    if (isOpen(req.path)) return next();
    req.session.afterDetailsCheck = req.originalUrl;
    return res.redirect("/check-details");
}
