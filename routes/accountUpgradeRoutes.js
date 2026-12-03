/**
 * @file routes/accountUpgradeRoutes.js
 * @description Accounts to upgrade (3.14.0, TODO #9): the home page card
 * that shows oversight who in their department still has a Standard
 * account (no password) and is needed this year, and sends them a link
 * to finish it.
 *
 *   GET  /api/accounts-to-upgrade                     The list (volunteers.view)
 *   POST /api/accounts-to-upgrade/:volunteerId/send   Send a finish-your-account
 *                                                     link by email and/or text
 *                                                     (volunteers.sendSignInLinks)
 *
 * Everything is the current department's (row-level security).
 */

import express from "express";
import { requirePermission } from "../middleware/requirePermission.js";
import {
    getAccountsToUpgrade,
    getScheduleRequiresAccount,
    getDepartmentDisplay,
} from "../lib/dbSync.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { sendFinishAccountLink } from "../lib/accountMessages.js";

/**
 * Factory: build the Accounts to upgrade router.
 *
 * @param {{
 *   csrfProtection: import('express').RequestHandler,
 *   logError: (...args: any[]) => void,
 *   senders: import('../lib/accountMessages.js').AccountSenders,
 * }} deps
 * @returns {import('express').Router}
 */
export function accountUpgradeRouter({ csrfProtection, logError, senders }) {
    const router = express.Router();

    /**
     * GET /api/accounts-to-upgrade
     * People in the department with no password who are active this year or
     * answered Yes or Maybe to this year's recruitment, whether the
     * department's Scheduler needs a full account, and whether the person
     * asking may send links.
     *
     * Response: { success, year, requiresAccount, canSend, people: Array }
     */
    router.get(
        "/api/accounts-to-upgrade",
        requirePermission("volunteers.view"),
        async (req, res) => {
            try {
                const year = await getActiveYear();
                const [people, requiresAccount] = await Promise.all([
                    getAccountsToUpgrade(year),
                    getScheduleRequiresAccount(req.departmentId),
                ]);
                return res.json({
                    success: true,
                    year,
                    requiresAccount,
                    canSend: res.locals.can?.("volunteers.sendSignInLinks") === true,
                    people: people.map((p) => ({
                        id: p.id,
                        firstName: p.firstName,
                        lastName: p.lastName,
                        suffix: p.suffix,
                        hasEmail: Boolean(p.email),
                        canText: p.canText,
                        active: p.active,
                        answer: p.answer,
                        lastSentAt: p.lastSentAt,
                    })),
                });
            } catch (err) {
                logError("[GET /api/accounts-to-upgrade]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * POST /api/accounts-to-upgrade/:volunteerId/send
     * Send one person a finish-your-account link (a one-time set-password
     * page). Only for someone on the list above.
     *
     * Response: { success, sent: string[] } or { success: false, error }
     */
    router.post(
        "/api/accounts-to-upgrade/:volunteerId/send",
        requirePermission("volunteers.sendSignInLinks"),
        csrfProtection,
        async (req, res) => {
            const volunteerId = Number(req.params.volunteerId);
            if (!Number.isInteger(volunteerId) || volunteerId <= 0)
                return res.status(400).json({ success: false, error: "Invalid volunteer." });
            try {
                const year = await getActiveYear();
                const person = (await getAccountsToUpgrade(year)).find((p) => p.id === volunteerId);
                if (!person)
                    return res.status(404).json({
                        success: false,
                        error: "They're not on the list any more (they may have finished their account).",
                    });
                const display = await getDepartmentDisplay(req.departmentId).catch(() => null);
                const result = await sendFinishAccountLink({
                    volunteer: {
                        id: person.id,
                        firstName: person.firstName,
                        email: person.email,
                        phone: person.phone,
                        canText: person.canText,
                    },
                    departmentId: req.departmentId,
                    departmentName: display?.name || req.session.departmentName || "",
                    senders,
                });
                if (!result.sent.length)
                    return res.status(422).json({ success: false, error: result.error || "Nothing could be sent." });
                return res.json({ success: true, sent: result.sent });
            } catch (err) {
                logError("[POST /api/accounts-to-upgrade/:volunteerId/send]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    return router;
}
