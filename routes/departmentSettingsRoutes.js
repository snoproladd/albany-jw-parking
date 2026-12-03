/**
 * @file routes/departmentSettingsRoutes.js
 * @description Department Settings (3.8.0): the department's name,
 * description and icon, its "combine 15-minute reminders" window (3.9.0),
 * its back-to-back gap (3.12.0),
 * its own wording of the text messages (3.10.0, Messages section, with
 * departments_own.messages.manage — saved through routes/customMessagesRoutes.js),
 * and its setup at a glance.
 *
 *   GET /oversight/tools/department   The page (department.manage)
 *   PUT /api/department               Save name, description and icon (and,
 *                                     still accepted, the two minutes
 *                                     settings) (department.manage)
 *   PUT /api/department/scheduling    Save the reminder window, the
 *                                     back-to-back gap (3.12.1) and whether
 *                                     scheduling needs a full account
 *                                     (3.14.0) (department.manage)
 *   (3.16.1: also the Crews tab — the crew list, saved through the crew
 *   routes in routes/oversightRoutes.js — and the Roles tab as one
 *   accordion of the department's standards, department-wide roles and
 *   each crew's roles.)
 *   PUT /api/department/standards     Save the department's standards (3.16.0,
 *                                     Roles tab) (department.manage)
 *   PUT /api/department/roles/:id/standards
 *                                     Save a role's "Use department standards"
 *                                     switch and its own standards (3.16.0)
 *                                     (department.manage)
 *
 * Everything here is the current department's (req.departmentId, set by
 * middleware/resolveDepartment.js). Convention-wide settings (venue, time
 * zone, System Variables) stay on their own page.
 */

import express from "express";
import { requirePermission, sessionCan } from "../middleware/requirePermission.js";
import { catalogForClient, MESSAGE_BODY_MAX } from "../lib/customMessages.js";
import {
    getDepartmentDisplay,
    updateDepartmentBasics,
    updateDepartmentScheduling,
    getDepartmentSetupSummary,
    normalizeIconName,
    getT15CombineMinutes,
    isValidT15CombineMinutes,
    getBackToBackGapMinutes,
    isValidBackToBackGapMinutes,
    getScheduleRequiresAccount,
    getCustomMessages,
    getDepartmentStandards,
    saveDepartmentStandards,
    getRoleStandards,
    saveRoleStandards,
    getSchedulerCategories,
    getCrewRoles,
    T15_COMBINE_MAX_MINUTES,
    BACK_TO_BACK_MAX_GAP_MINUTES,
} from "../lib/dbSync.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { normalizeWays } from "../public/js/roleStandardsCore.js";

/**
 * Stored ways in, checked again (bad ones are dropped: anyone).
 *
 * @param {unknown} ways
 * @returns {object[]}
 */
function cleanWays(ways) {
    const out = normalizeWays(ways);
    return out.ok ? out.ways : [];
}

/** Longest department name and description the page accepts. */
const NAME_MAX = 100;
const DESCRIPTION_MAX = 255;

/**
 * The setup cards (3.8.0): where each of the department's setup pages
 * lives, who may open it, and the line under its count. `count` reads the
 * summary from getDepartmentSetupSummary().
 *
 * @type {ReadonlyArray<{ id: string, title: string, icon: string, href: string,
 *   permissions: string[], purpose: string,
 *   count: (s: Awaited<ReturnType<typeof getDepartmentSetupSummary>>) => { value: number, label: string } }>}
 */
const SETUP_CARDS = Object.freeze([
    {
        id: "crews",
        title: "Crews & Roles",
        icon: "fa-layer-group",
        href: "/oversight/tools/department#crews",
        permissions: ["department.manage"],
        purpose: "Scheduler columns, crew colours and icons, and the seats on each crew's shifts.",
        count: (s) => ({
            value: s.crews,
            label: `${s.crews} crew${s.crews === 1 ? "" : "s"} · ${s.departmentRoles} department role${s.departmentRoles === 1 ? "" : "s"}`,
        }),
    },
    {
        id: "positions",
        title: "Positions",
        icon: "fa-user-shield",
        href: "/oversight/tools/positions",
        permissions: ["positions.view", "positions.assign", "positions.manage", "departments.assignPositions"],
        purpose: "What each position allows, and who holds it.",
        count: (s) => ({
            value: s.positions,
            label: `${s.positions} position${s.positions === 1 ? "" : "s"} · ${s.peopleWithPositions} ${s.peopleWithPositions === 1 ? "person holds" : "people hold"} one`,
        }),
    },
    {
        id: "structure",
        title: "Layers of Oversight",
        icon: "fa-diagram-project",
        href: "/oversight/tools/oversightstructure",
        permissions: ["structure.manage"],
        purpose: "The reporting structure shown on volunteers' home pages.",
        count: (s) => ({
            value: s.oversightNodes,
            label: `${s.oversightNodes} box${s.oversightNodes === 1 ? "" : "es"} in the structure`,
        }),
    },
    {
        id: "locations",
        title: "Locations & Tasks",
        icon: "fa-location-dot",
        href: "/oversight/tools/locationsAndTasks",
        permissions: ["locations.manage"],
        purpose: "Lots, garages and tasks that shifts are assigned to (this convention year).",
        count: (s) => ({
            value: s.locations,
            label: `${s.locations} active location${s.locations === 1 ? "" : "s"} this year`,
        }),
    },
    {
        id: "rules",
        title: "Schedule Rules",
        icon: "fa-scale-balanced",
        href: "/oversight/tools/schedule-rules",
        permissions: ["scheduler.manageRules"],
        purpose: "The rules Schedule Analysis checks the schedule against.",
        count: (s) => ({
            value: s.scheduleRules,
            label: `${s.scheduleRules} rule${s.scheduleRules === 1 ? "" : "s"} on`,
        }),
    },
    {
        id: "shiftAlerts",
        title: "Shift Alerts",
        icon: "fa-bell",
        href: "/oversight/tools/shift-alerts",
        permissions: ["alerts.manageShiftAlerts"],
        purpose: "Texts sent to volunteers before their shifts (this convention year).",
        count: (s) => ({
            value: s.shiftAlerts,
            label: `${s.shiftAlerts} alert${s.shiftAlerts === 1 ? "" : "s"} on this year`,
        }),
    },
    {
        id: "capacityAlerts",
        title: "Capacity Alerts",
        icon: "fa-gauge-high",
        href: "/oversight/tools/capacity-alerts",
        permissions: ["alerts.manageCapacityAlerts"],
        purpose: "Texts sent when a lot or garage fills up.",
        count: (s) => ({
            value: s.capacityAlerts,
            label: `${s.capacityAlerts} rule${s.capacityAlerts === 1 ? "" : "s"} on`,
        }),
    },
]);

/**
 * Factory: build the Department Settings router.
 *
 * @param {{
 *   csrfProtection: import('express').RequestHandler,
 *   logError:       (...args: any[]) => void,
 * }} deps
 * @returns {import('express').Router}
 */
export function departmentSettingsRouter({ csrfProtection, logError }) {
    const router = express.Router();

    /**
     * GET /oversight/tools/department
     * The Department Settings page: the department's basics and a card per
     * setup page the person may open, with a count.
     */
    router.get(
        "/oversight/tools/department",
        requirePermission("department.manage"),
        csrfProtection,
        async (req, res) => {
            try {
                const year = await getActiveYear();
                const canMessages = sessionCan(req.session, "departments_own.messages.manage");
                const [display, summary, t15CombineMinutes, backToBackGapMinutes, scheduleRequiresAccount, messageRows,
                    departmentWays, roleStandards, crews, crewRoleData] = await Promise.all([
                    getDepartmentDisplay(req.departmentId),
                    getDepartmentSetupSummary(year),
                    getT15CombineMinutes(req.departmentId),
                    getBackToBackGapMinutes(req.departmentId),
                    getScheduleRequiresAccount(req.departmentId),
                    canMessages ? getCustomMessages() : Promise.resolve([]),
                    getDepartmentStandards(),
                    getRoleStandards(),
                    // Crews tab (3.16.1): the crew list moved from the Crews page.
                    getSchedulerCategories(),
                    getCrewRoles(),
                ]);
                /** @type {(key: string) => boolean} */
                const can = typeof res.locals.can === "function" ? res.locals.can : () => false;
                const cards = SETUP_CARDS
                    .filter((c) => c.permissions.some((k) => can(k)))
                    .map((c) => ({
                        id: c.id,
                        title: c.title,
                        icon: c.icon,
                        href: c.href,
                        purpose: c.purpose,
                        ...c.count(summary),
                    }));
                return res.render("departmentSettings", {
                    csrfToken: req.csrfToken(),
                    department: {
                        id: req.departmentId,
                        name: display?.name || req.session.departmentName || "",
                        description: display?.description || "",
                        icon: display?.icon || null,
                        t15CombineMinutes,
                        backToBackGapMinutes,
                        scheduleRequiresAccount,
                    },
                    year,
                    cards,
                    limits: {
                        name: NAME_MAX,
                        description: DESCRIPTION_MAX,
                        t15CombineMax: T15_COMBINE_MAX_MINUTES,
                        backToBackGapMax: BACK_TO_BACK_MAX_GAP_MINUTES,
                    },
                    // Messages section (3.10.0): null when the person can't edit them.
                    messagesData: canMessages
                        ? {
                            catalog: catalogForClient(),
                            rows: messageRows,
                            categoryId: null,
                            scopeName: display?.name || req.session.departmentName || "",
                            bodyMax: MESSAGE_BODY_MAX,
                        }
                        : null,
                    // Roles tab (3.16.0): the department's standards and each role's.
                    standardsData: {
                        ways: cleanWays(departmentWays),
                        roles: roleStandards.map((r) => ({ ...r, ways: cleanWays(r.ways) })),
                        // Roles tab (3.16.1): every crew gets a section, roles or not.
                        crews: crews.map((c) => ({ id: c.id, name: c.name, color: c.color || null, active: !!c.active })),
                        canEditRoles: true,
                    },
                    // Crews tab (3.16.1): views/partials/crewsPanel.ejs.
                    eventTypes: crews,
                    crewRoles: crewRoleData.roles,
                });
            } catch (err) {
                logError("[GET /oversight/tools/department]", err);
                return res.errorPage(500, "Server error");
            }
        },
    );

    /**
     * PUT /api/department
     * Save the current department's name, description and icon, its
     * "combine 15-minute reminders" window (3.9.0) and its back-to-back gap
     * (3.12.0).
     * Body: { name: string, description?: string|null, icon?: string|null,
     *         t15CombineMinutes?: number, backToBackGapMinutes?: number }
     * The icon is a Font Awesome solid icon name ('fa-car-side'); null or ""
     * for none (the header then shows the car). t15CombineMinutes is a whole
     * number from 0 to T15_COMBINE_MAX_MINUTES and backToBackGapMinutes from
     * 0 to BACK_TO_BACK_MAX_GAP_MINUTES; each left unchanged when absent.
     */
    router.put(
        "/api/department",
        requirePermission("department.manage"),
        csrfProtection,
        async (req, res) => {
            const name = String(req.body?.name ?? "").trim();
            const description = String(req.body?.description ?? "").trim();
            const rawIcon = req.body?.icon;
            const icon = rawIcon == null || rawIcon === "" ? null : normalizeIconName(rawIcon);
            const rawCombine = req.body?.t15CombineMinutes;
            const t15CombineMinutes = rawCombine == null || rawCombine === "" ? undefined : Number(rawCombine);
            const rawGap = req.body?.backToBackGapMinutes;
            const backToBackGapMinutes = rawGap == null || rawGap === "" ? undefined : Number(rawGap);

            if (!name)
                return res.status(400).json({ success: false, error: "The department needs a name." });
            if (name.length > NAME_MAX)
                return res.status(400).json({ success: false, error: `Name: ${NAME_MAX} characters at most.` });
            if (description.length > DESCRIPTION_MAX)
                return res.status(400).json({ success: false, error: `Description: ${DESCRIPTION_MAX} characters at most.` });
            if (rawIcon != null && rawIcon !== "" && !icon)
                return res.status(400).json({ success: false, error: "That is not an icon name." });
            if (t15CombineMinutes !== undefined && !isValidT15CombineMinutes(t15CombineMinutes))
                return res.status(400).json({
                    success: false,
                    error: `Combine reminders: a whole number of minutes from 0 to ${T15_COMBINE_MAX_MINUTES}.`,
                });
            if (backToBackGapMinutes !== undefined && !isValidBackToBackGapMinutes(backToBackGapMinutes))
                return res.status(400).json({
                    success: false,
                    error: `Back-to-back gap: a whole number of minutes from 0 to ${BACK_TO_BACK_MAX_GAP_MINUTES}.`,
                });

            try {
                const ok = await updateDepartmentBasics(req.departmentId, {
                    name, description, icon, t15CombineMinutes, backToBackGapMinutes,
                });
                if (!ok)
                    return res.status(404).json({ success: false, error: "Department not found." });

                // The saver sees the new name at once; everyone else within
                // five minutes (the header reads getDepartmentDisplay()).
                req.session.departmentName = name;
                if (Array.isArray(req.session.memberships)) {
                    req.session.memberships = req.session.memberships.map((m) =>
                        m.id === req.departmentId ? { ...m, name } : m);
                }
                return res.json({
                    success: true,
                    department: {
                        name, description: description || null, icon, t15CombineMinutes, backToBackGapMinutes,
                    },
                });
            } catch (err) {
                if (err?.number === 50430)
                    return res.status(409).json({ success: false, error: "Another department already has that name." });
                logError("[PUT /api/department]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * PUT /api/department/scheduling
     * Save the current department's Scheduling settings (3.12.1, Messaging
     * tab): the "combine 15-minute reminders" window (3.9.0), the
     * back-to-back gap (3.12.0) and whether scheduling needs a full account
     * (3.14.0).
     * Body: { t15CombineMinutes: number, backToBackGapMinutes: number,
     *         scheduleRequiresAccount?: boolean }
     * The minutes are whole numbers from 0 to their maximums;
     * scheduleRequiresAccount is left unchanged when not a boolean.
     */
    router.put(
        "/api/department/scheduling",
        requirePermission("department.manage"),
        csrfProtection,
        async (req, res) => {
            const t15CombineMinutes = Number(req.body?.t15CombineMinutes);
            const backToBackGapMinutes = Number(req.body?.backToBackGapMinutes);
            const rawAccount = req.body?.scheduleRequiresAccount;
            const scheduleRequiresAccount = typeof rawAccount === "boolean" ? rawAccount : undefined;
            if (!isValidT15CombineMinutes(t15CombineMinutes))
                return res.status(400).json({
                    success: false,
                    error: `Combine reminders: a whole number of minutes from 0 to ${T15_COMBINE_MAX_MINUTES}.`,
                });
            if (!isValidBackToBackGapMinutes(backToBackGapMinutes))
                return res.status(400).json({
                    success: false,
                    error: `Back-to-back gap: a whole number of minutes from 0 to ${BACK_TO_BACK_MAX_GAP_MINUTES}.`,
                });
            try {
                const ok = await updateDepartmentScheduling(req.departmentId, {
                    t15CombineMinutes, backToBackGapMinutes, scheduleRequiresAccount,
                });
                if (!ok)
                    return res.status(404).json({ success: false, error: "Department not found." });
                return res.json({
                    success: true,
                    scheduling: { t15CombineMinutes, backToBackGapMinutes, scheduleRequiresAccount },
                });
            } catch (err) {
                logError("[PUT /api/department/scheduling]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * PUT /api/department/standards
     * Save the current department's standards (3.16.0): the ways in every
     * role uses unless its "Use department standards" switch is off.
     * Body: { ways: object[] } (see public/js/roleStandardsCore.js); an
     * empty list = anyone.
     * Response: { success, ways } or 400 { success: false, error }.
     */
    router.put(
        "/api/department/standards",
        requirePermission("department.manage"),
        csrfProtection,
        async (req, res) => {
            const checked = normalizeWays(req.body?.ways ?? []);
            if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
            try {
                await saveDepartmentStandards(checked.ways);
                return res.json({ success: true, ways: checked.ways });
            } catch (err) {
                logError("[PUT /api/department/standards]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    /**
     * PUT /api/department/roles/:id/standards
     * Save a role's standards (3.16.0). With useDepartmentStandards on, the
     * department's apply and the role's own are kept but unused; off, the
     * role's own apply (deviating is always a choice someone makes here).
     * Body: { useDepartmentStandards: boolean, ways: object[] }
     * Response: { success, useDepartmentStandards, ways } or 400 / 404.
     */
    router.put(
        "/api/department/roles/:id/standards",
        requirePermission("department.manage"),
        csrfProtection,
        async (req, res) => {
            const roleId = Number(req.params.id);
            if (!Number.isInteger(roleId) || roleId <= 0)
                return res.status(400).json({ success: false, error: "Invalid role." });
            if (typeof req.body?.useDepartmentStandards !== "boolean")
                return res.status(400).json({ success: false, error: "Say whether the role uses the department's standards." });
            const checked = normalizeWays(req.body?.ways ?? []);
            if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
            try {
                const ok = await saveRoleStandards(roleId, req.body.useDepartmentStandards, checked.ways);
                if (!ok) return res.status(404).json({ success: false, error: "Role not found." });
                return res.json({ success: true, useDepartmentStandards: req.body.useDepartmentStandards, ways: checked.ways });
            } catch (err) {
                logError("[PUT /api/department/roles/:id/standards]", err);
                return res.status(500).json({ success: false, error: "Server error." });
            }
        },
    );

    return router;
}
