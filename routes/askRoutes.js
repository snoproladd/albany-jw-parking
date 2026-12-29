/**
 * @file routes/askRoutes.js
 * @description "What would you like to do?" on the dashboard (3.33.0), when
 * Enter or Ask is pressed. Matches while typing need no request
 * (public/js/dashboardAsk.js).
 *
 *   POST /api/ask        { question } -> { places: [{ id, tip }], steps }
 *                        steps: whether to ask for how-to steps next
 *   POST /api/ask/steps  { question, ids } -> { steps, warning }, or
 *                        { steps: [] } when the guide doesn't cover it
 *
 * Both choose only from what the person can open. Not on the demo site.
 */

import express from "express";
import { signedInRoute } from "../middleware/publicRoute.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { QUESTION_MAX, askEntries, guideFor, pickPages, writeSteps } from "../lib/askSite.js";

/** Questions one person may ask in an hour. */
const PER_HOUR = 20;

/**
 * @param {{ csrfProtection: import("express").RequestHandler, logError?: (...args: any[]) => void }} deps
 * @returns {import("express").Router}
 */
export function askRouter({ csrfProtection, logError = console.error }) {
    const router = express.Router();
    const questions = createRateLimiter({ windowMs: 60 * 60 * 1000, max: PER_HOUR });
    const howTos = createRateLimiter({ windowMs: 60 * 60 * 1000, max: PER_HOUR });

    /**
     * The question, once the person may ask it; otherwise answers the request.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../middleware/rateLimit.js").RateLimiter} limiter
     * @returns {string|null}
     */
    function readQuestion(req, res, limiter) {
        if (!req.session.userId) {
            res.status(401).json({ error: "Please sign in again." });
            return null;
        }
        if (req.isDemo) {
            res.status(404).json({ error: "Not available on the demo site." });
            return null;
        }
        const question = typeof req.body?.question === "string" ? req.body.question.trim().slice(0, QUESTION_MAX) : "";
        if (!question) {
            res.status(400).json({ error: "Type what you'd like to do." });
            return null;
        }
        const { limited, retryAfterSeconds } = limiter.hit(String(req.session.userId));
        if (limited) {
            res.set("Retry-After", String(retryAfterSeconds));
            res.status(429).json({ error: "That's a lot of questions in an hour. Please try again a little later." });
            return null;
        }
        return question;
    }

    router.post("/api/ask", signedInRoute("find a page by what you want to do"), csrfProtection, async (req, res) => {
        const question = readQuestion(req, res, questions);
        if (!question) return undefined;
        try {
            const picked = await pickPages(question, askEntries(res.locals.can, res.locals.hasTools));
            return res.json({
                places: picked.map(({ entry, tip }) => ({ id: entry.id, tip })),
                steps: Boolean(res.locals.hasTools) && guideFor(picked.map((p) => p.entry)) !== "",
            });
        } catch (err) {
            // Never the question itself.
            logError("[POST /api/ask]", err?.name, err?.status || "", err?.message);
            return res.status(503).json({ error: "The AI didn't answer." });
        }
    });

    router.post("/api/ask/steps", signedInRoute("how-to steps from the guide"), csrfProtection, async (req, res) => {
        const question = readQuestion(req, res, howTos);
        if (!question) return undefined;
        if (!res.locals.hasTools) return res.json({ steps: [], warning: "" });
        try {
            const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 3);
            const mine = askEntries(res.locals.can, res.locals.hasTools);
            const entries = ids.map((id) => mine.find((e) => e.id === id)).filter(Boolean);
            return res.json((await writeSteps(question, entries)) || { steps: [], warning: "" });
        } catch (err) {
            logError("[POST /api/ask/steps]", err?.name, err?.status || "", err?.message);
            return res.status(503).json({ error: "The AI didn't answer." });
        }
    });

    return router;
}
