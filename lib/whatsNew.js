/**
 * @file lib/whatsNew.js
 * @description Which updates to show someone (3.28.0): the What's New page and
 * the dashboard notice. The texts are in src/config/whatsNew.js. The last
 * version a person has seen is volunteer_in.last_seen_version
 * (scripts/migrations/whats_new.sql); empty means none yet. A new account
 * starts at the newest version.
 */

import sql from "mssql";
import { WHATS_NEW } from "../src/config/whatsNew.js";
import { exec } from "./dbSync.js";
import { withScope } from "./sql.js";

/** @typedef {import("../src/config/whatsNew.js").WhatsNewRelease} WhatsNewRelease */

/** The newest version with something to read. */
export const LATEST_NEWS = WHATS_NEW[0].version;

/**
 * Compare two version numbers.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} Above 0 when a is newer.
 */
export function compareVersions(a, b) {
    const [x, y] = [a, b].map((v) => v.split(".").map((n) => Number(n) || 0));
    return (x[0] || 0) - (y[0] || 0) || (x[1] || 0) - (y[1] || 0) || (x[2] || 0) - (y[2] || 0);
}

/**
 * The releases with something for this person, newest first.
 *
 * @param {(key: string) => boolean} can  Whether they hold a permission.
 * @param {string|null} [after]  Only what is newer than this version.
 * @returns {WhatsNewRelease[]}
 */
export function newsFor(can, after = null) {
    return WHATS_NEW
        .filter((r) => !after || compareVersions(r.version, after) > 0)
        .map((r) => ({ ...r, items: r.items.filter((i) => !i.for || i.for.some((key) => can(key))) }))
        .filter((r) => r.items.length);
}

/**
 * What the dashboard notice says: the titles of up to three updates they
 * haven't seen, and how many more there are.
 *
 * @param {(key: string) => boolean} can
 * @param {string|null} seen  The last version they have seen.
 * @returns {{ titles: string[], more: number }|null} null: nothing new for them.
 */
export function newsNotice(can, seen) {
    const all = newsFor(can, seen).flatMap((r) => r.items);
    // Telling someone only that this page exists isn't worth a notice.
    const titles = all.filter((i) => i.title !== "What's New").map((i) => i.title);
    if (!titles.length) return null;
    return { titles: titles.slice(0, 3), more: Math.max(titles.length - 3, 0) };
}

/**
 * Record that someone has seen the newest updates.
 *
 * @param {number} volunteerId
 * @returns {Promise<void>}
 */
export async function markNewsSeen(volunteerId) {
    await withScope("system", () => exec(
        `UPDATE dbo.volunteer_in SET last_seen_version = @version WHERE id = @id;`,
        (req) => {
            req.input("version", sql.NVarChar(20), LATEST_NEWS);
            req.input("id", sql.Int, volunteerId);
        },
    ));
}
