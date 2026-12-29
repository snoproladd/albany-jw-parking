/**
 * @file middleware/oneAddress.js
 * @description Keeps the live site on one address (3.31.1). It answers at
 * both albanyjwparking.org and www.albanyjwparking.org, but browsers keep a
 * separate sign-in for each, so someone signed in at one looked signed out at
 * the other. Opening a page at the other name goes to the same page at the
 * site's own address (publicSiteBaseUrl), the one its links use.
 *
 * Left alone:
 *   - a development copy, the demo and any other host name;
 *   - anything that isn't opening a page: forms being sent, and requests made
 *     by a page that is already open;
 *   - /health, /webhook/* (Twilio signs the exact address it calls) and
 *     /internal/*.
 */

import { isLive } from "../lib/outbound.js";
import { publicSiteBaseUrl } from "../lib/messaging.js";

/** Paths answered at whichever address they are asked for. */
const ANY_ADDRESS = /^\/(health|webhook|internal)(\/|$)/i;

/**
 * The other name of a host: with "www." when it has none, without it when it
 * does.
 *
 * @param {string} hostname - Lower case.
 * @returns {string}
 */
function otherName(hostname) {
    return hostname.startsWith("www.") ? hostname.slice(4) : `www.${hostname}`;
}

/**
 * Where a request should go instead, or null when it is fine where it is.
 *
 * @param {import("express").Request} req
 * @param {string} base - The site's own address, with no trailing slash.
 * @returns {string|null}
 */
export function addressToUse(req, base) {
    if (req.method !== "GET" && req.method !== "HEAD") return null;
    if (ANY_ADDRESS.test(req.path)) return null;
    // Browsers say what a request is for; "navigate" is opening a page.
    const mode = req.get("sec-fetch-mode");
    if (mode && mode !== "navigate") return null;
    if (String(req.hostname || "").toLowerCase() !== otherName(new URL(base).hostname)) return null;
    return `${base}${req.originalUrl.startsWith("/") ? req.originalUrl : "/"}`;
}

/**
 * Express middleware: on the live site, sends a page opened at the site's
 * other name to its own address. The redirect is a temporary one (302), so
 * browsers don't remember it if the address ever changes.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 * @returns {void}
 */
export function oneAddress(req, res, next) {
    const target = isLive() ? addressToUse(req, publicSiteBaseUrl()) : null;
    if (!target) {
        next();
        return;
    }
    res.set("Cache-Control", "no-store");
    res.redirect(302, target);
}
