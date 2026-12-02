/**
 * @file routes/customMessagesRoutes.js
 * @description Customizable messages (3.10.0, TODO #29): the Crew Messages
 * page and the API both message editors use (Crew Messages and Department
 * Settings → Messages). Which messages exist, their built-in text and
 * placeholders: lib/customMessages.js. Rows: dbo.custom_messages
 * (lib/dbSync.js), scoped to the current department by row-level security.
 *
 *   GET  /oversight/tools/crew-messages   Crew Messages page
 *                                         (crews_all or crews_own .messages.manage)
 *   PUT  /api/custom-messages             Save a department's or crew's wording
 *   POST /api/custom-messages/clear       Clear it (falls back a level)
 *
 * Rights (scope_all | scope_own . area . action):
 *   department wording  departments_own.messages.manage
 *   a crew's wording    crews_all.messages.manage, or
 *                       crews_own.messages.manage for a crew the person owns
 *                       (getOwnedCrewIds: lead-tier seat this year, or any
 *                       crew with a department admin position)
 */

import express from "express";
import { requirePermission, sessionCan } from "../middleware/requirePermission.js";
import {
    getSchedulerCategories,
    getCustomMessages,
    saveCustomMessage,
    clearCustomMessage,
    getOwnedCrewIds,
} from "../lib/dbSync.js";
import {
    catalogForClient,
    getMessageDef,
    MESSAGE_BODY_MAX,
} from "../lib/customMessages.js";
import { getActiveYear } from "../lib/conventionYear.js";

/**
 * Permission keys (3.10.0), for the checks inside the handlers. The
 * requirePermission() calls spell the keys out: scripts/auditRoutes.js only
 * reads quoted keys (3.10.1).
 */
const DEPT_KEY = "departments_own.messages.manage";
const CREWS_ALL_KEY = "crews_all.messages.manage";
const CREWS_OWN_KEY = "crews_own.messages.manage";

/**
 * The crews of the current department the person may give their own
 * wording: every crew with crews_all, the crews they own with crews_own,
 * else none. Inactive crews are included (their texts still matter if they
 * are switched back on).
 *
 * @param {import('express').Request} req
 * @returns {Promise<Array<{ id: number, name: string, icon: string|null, active: boolean }>>}
 */
async function editableCrews(req) {
    const crews = await getSchedulerCategories();
    if (sessionCan(req.session, CREWS_ALL_KEY)) return crews;
    if (!sessionCan(req.session, CREWS_OWN_KEY)) return [];
    const owned = new Set(
        await getOwnedCrewIds(req.session.userId, req.departmentId, await getActiveYear()),
    );
    return crews.filter((c) => owned.has(c.id));
}

/**
 * Check a save / clear request: the message key, the crew (if any) and the
 * person's right to change that wording.
 *
 * @param {import('express').Request} req
 * @returns {Promise<{ ok: true, key: string, categoryId: number|null, def: object }
 *   | { ok: false, status: number, error: string }>}
 */
async function checkTarget(req) {
    const key = String(req.body?.key ?? "");
    const def = getMessageDef(key);
    if (!def) return { ok: false, status: 400, error: "Unknown message." };

    const raw = req.body?.categoryId;
    const categoryId = raw == null || raw === "" ? null : Number(raw);
    if (categoryId === null) {
        if (!sessionCan(req.session, DEPT_KEY))
            return { ok: false, status: 403, error: "You can't change the department's messages." };
        return { ok: true, key, categoryId, def };
    }
    if (!Number.isInteger(categoryId) || categoryId <= 0)
        return { ok: false, status: 400, error: "Unknown crew." };
    if (!def.crew)
        return { ok: false, status: 400, error: "That message is set for the whole department, not per crew." };
    const crews = await editableCrews(req);
    if (!crews.some((c) => c.id === categoryId)) {
        const exists = (await getSchedulerCategories()).some((c) => c.id === categoryId);
        return exists
            ? { ok: false, status: 403, error: "You can't change that crew's messages." }
            : { ok: false, status: 404, error: "Unknown crew." };
    }
    return { ok: true, key, categoryId, def };
}

/**
 * Factory: build the custom messages router.
 *
 * @param {{
 *   csrfProtection: import('express').RequestHandler,
 *   logError:       (...args: any[]) => void,
 * }} deps
 * @returns {import('express').Router}
 */
export function customMessagesRouter({ csrfProtection, logError }) {
    const router = express.Router();

    /**
     * GET /oversight/tools/crew-messages
     * Crew Messages: pick a crew you may edit (?crew=<id>) and give it its
     * own wording of the shift texts.
     */
    router.get(
        "/oversight/tools/crew-messages",
        requirePermission("crews_all.messages.manage", "crews_own.messages.manage"),
        csrfProtection,
        async (req, res) => {
            try {
                const [crews, rows] = await Promise.all([editableCrews(req), getCustomMessages()]);
                const wanted = Number(req.query.crew);
                const selected = crews.find((c) => c.id === wanted) || crews.find((c) => c.active) || crews[0] || null;
                return res.render("crewMessages", {
                    csrfToken: req.csrfToken(),
                    crews: crews.map((c) => ({ id: c.id, name: c.name, icon: c.icon || null, active: !!c.active })),
                    selectedCrew: selected ? { id: selected.id, name: selected.name } : null,
                    editorData: {
                        catalog: catalogForClient().filter((m) => m.crew),
                        rows,
                        categoryId: selected ? selected.id : null,
                        scopeName: selected ? selected.name : "",
                        bodyMax: MESSAGE_BODY_MAX,
                    },
                });
            } catch (err) {
                logError("[GET /oversight/tools/crew-messages]", err);
                return res.errorPage(500, "Server error");
            }
        },
    );

    /**
     * PUT /api/custom-messages
     * Save the department's (categoryId null) or a crew's wording of a message.
     * Body: { key: string, categoryId?: number|null, body: string }
     * A line message (e.g. "t15.before") may be blank — it is then left out.
     * Answers { success, rows } with every custom_messages row of the department.
     */
    router.put(
        "/api/custom-messages",
        requirePermission("departments_own.messages.manage", "crews_all.messages.manage", "crews_own.messages.manage"),
        csrfProtection,
        async (req, res) => {
            try {
                const target = await checkTarget(req);
                if (!target.ok) return res.status(target.status).json({ success: false, error: target.error });

                const body = String(req.body?.body ?? "").replace(/\r\n/g, "\n").trim();
                if (body.length > MESSAGE_BODY_MAX)
                    return res.status(400).json({ success: false, error: `${MESSAGE_BODY_MAX} characters at most.` });
                if (!body && !target.def.line)
                    return res.status(400).json({ success: false, error: "The message can't be empty. Use Clear to go back to the default." });

                await saveCustomMessage({
                    categoryId: target.categoryId,
                    key: target.key,
                    body,
                    updatedBy: Number(req.session.userId) || null,
                });
                return res.json({ success: true, rows: await getCustomMessages() });
            } catch (err) {
                logError("[PUT /api/custom-messages]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /api/custom-messages/clear
     * Clear the department's or a crew's wording, so the next level's applies.
     * Body: { key: string, categoryId?: number|null }
     * Answers { success, rows }.
     */
    router.post(
        "/api/custom-messages/clear",
        requirePermission("departments_own.messages.manage", "crews_all.messages.manage", "crews_own.messages.manage"),
        csrfProtection,
        async (req, res) => {
            try {
                const target = await checkTarget(req);
                if (!target.ok) return res.status(target.status).json({ success: false, error: target.error });
                await clearCustomMessage({ categoryId: target.categoryId, key: target.key });
                return res.json({ success: true, rows: await getCustomMessages() });
            } catch (err) {
                logError("[POST /api/custom-messages/clear]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    return router;
}
