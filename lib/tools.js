/**
 * @file lib/tools.js
 * @description The tools someone can open, for the header menu, the Tools page
 * and the site map (3.30.0). The list is src/config/tools.js; a permission in
 * it that doesn't exist stops the app at startup instead of hiding a tool.
 */

import { TOOL_GROUPS } from "../src/config/tools.js";
import { isKnownPermission } from "../src/config/permissions.js";

/** @typedef {import("../src/config/tools.js").ToolGroup} ToolGroup */

for (const group of TOOL_GROUPS) {
    for (const { tools } of group.sections) {
        for (const { id, perms, also } of tools) {
            const unknown = [...perms, ...also].filter((key) => !isKnownPermission(key));
            if (unknown.length) throw new Error(`src/config/tools.js: unknown permission "${unknown[0]}" on ${id}`);
        }
    }
}

/**
 * The groups with something this person can open.
 *
 * @param {(key: string) => boolean} can
 * @returns {ToolGroup[]}
 */
export function toolsFor(can) {
    return TOOL_GROUPS
        .map((group) => ({
            ...group,
            sections: group.sections
                .map((s) => ({ ...s, tools: s.tools.filter((t) => t.perms.some((key) => can(key)) && t.also.every((key) => can(key))) }))
                .filter((s) => s.tools.length),
        }))
        .filter((group) => group.sections.length);
}

/**
 * Which tool a page belongs to: the one with its address, or the closest one
 * above it (/editVolunteer/7 is Edit Volunteer).
 *
 * @param {ToolGroup[]} groups
 * @param {string} path
 * @returns {{ groupId: string|null, toolId: string|null }} toolId null: none, or
 *   several tools are tabs of the same page.
 */
export function currentTool(groups, path) {
    let best = { length: 0, groupId: null, toolId: null };
    for (const group of groups) {
        for (const { tools } of group.sections) {
            for (const t of tools) {
                const [base] = t.path.split(/[?#]/);
                if (path !== base && !path.startsWith(`${base}/`)) continue;
                const whole = base === t.path;
                if (base.length > best.length || (base.length === best.length && whole && !best.toolId)) {
                    best = { length: base.length, groupId: group.id, toolId: whole ? t.id : null };
                }
            }
        }
    }
    return { groupId: best.groupId, toolId: best.toolId };
}
