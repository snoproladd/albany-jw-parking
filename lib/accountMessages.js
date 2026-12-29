/**
 * @file lib/accountMessages.js
 * @description Account messages (3.14.0, TODO #9 + #10): the once-a-year
 * phone-sharing consent message and the "finish your account" link.
 *
 * Phone-sharing consent: a text and/or email telling the person that the
 * people working next to them see their phone number, with a link to change
 * it on My Account. Sent once per person per convention year, the first
 * time one of these happens: registration completed, account finished
 * (password set), invitation answered Yes, or a schedule with them on it
 * published. Skipped when they already answered the sharing question this
 * year. dbo.phone_consent_messages holds the once-a-year stamp.
 *
 * Finish your account: a password link (the /reset-password form) for
 * someone with a basic account (no password). Used straight after a Yes or
 * Maybe on an invitation, and by oversight's "Send link" on the home page.
 *
 * Set your password (3.23.0): the same kind of link for an account oversight
 * made ("welcome"), and for someone who must first prove an email address is
 * theirs: signing up with, or upgrading, an address that already has a
 * registration, or signing in with an old temporary password. A link that
 * still works is sent again rather than replaced.
 *
 * Google sign-in (3.25.0): the link that proves an address before a Google
 * account is connected to it, and a notice whenever a Google account is
 * connected or disconnected or a password is turned off.
 *
 * The wording is the department's (Department Settings → Messaging →
 * Account messages), else the built-in text (lib/customMessages.js).
 * Nothing here throws: a failure is logged and reported in the result.
 */

import crypto from "crypto";
import {
    getCustomMessages,
    getPhoneConsentTarget,
    claimPhoneConsentMessage,
    setPhoneConsentChannels,
    setPendingReset,
    getPendingResetHash,
} from "./dbSync.js";
import { resolveTemplate, fillTemplate } from "./customMessages.js";
import { getBrand } from "./branding.js";
import { getActiveYear } from "./conventionYear.js";
import { runAsDepartment, runAsSystem, getRequestContext } from "./sql.js";
import {
    sendTrackedSms,
    sendResetEmail,
    normalizeToE164,
    publicSiteBaseUrl,
} from "./messaging.js";
import { createRateLimiter } from "../middleware/rateLimit.js";

/**
 * Links anyone can ask for without signing in (3.23.0): at most 3 an hour to
 * one person and 30 an hour from one IP address (a whole hall can share one).
 */
const linkRequestsByPerson = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3 });
const linkRequestsByIp = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 30 });

/**
 * Count a signed-out request for a link, unless it is over the limit.
 *
 * @param {number} volunteerId
 * @param {string|undefined} ip
 * @returns {{ limited: boolean, retryAfterSeconds: number }}
 */
export function countLinkRequest(volunteerId, ip) {
    const person = String(volunteerId);
    const address = ip || "unknown";
    const limit = [linkRequestsByPerson.check(person), linkRequestsByIp.check(address)]
        .find((r) => r.limited);
    if (limit) return limit;
    linkRequestsByPerson.hit(person);
    linkRequestsByIp.hit(address);
    return { limited: false, retryAfterSeconds: 0 };
}

/**
 * @typedef {object} AccountSenders
 * @property {string} twilioAccountSid
 * @property {string} twilioAuthToken
 * @property {string} twilioMsgSid
 * @property {{ host: string, port: number, user: string, pass: string }} smtpConfig
 */

/**
 * Log an error with this module's prefix.
 *
 * @param {...any} args
 * @returns {void}
 */
function logError(...args) {
    console.error("[accountMessages]", ...args);
}

/**
 * The department's message rows, read in that department (row-level
 * security), or [] for none / on failure (the built-in texts are used).
 *
 * @param {number|null} departmentId
 * @returns {Promise<Array<{ category_id: number|null, template_key: string, body: string }>>}
 */
async function departmentMessageRows(departmentId) {
    if (!Number.isInteger(departmentId) || departmentId <= 0) return [];
    try {
        const isDemo = getRequestContext()?.isDemo === true;
        return await runAsDepartment(departmentId, () => getCustomMessages(), { isDemo });
    } catch (err) {
        logError(`Message rows for department ${departmentId}:`, err.message);
        return [];
    }
}

/**
 * One message's text for a department, filled in: the department's wording
 * or the built-in text (3.16.4, for public pages such as the invitation
 * answer page, which run without a department).
 *
 * @param {number|null} departmentId
 * @param {string} key  A MESSAGE_CATALOG key.
 * @param {Record<string, string>} values  Placeholder values.
 * @returns {Promise<string>}
 */
export async function departmentMessageText(departmentId, key, values) {
    const rows = await departmentMessageRows(departmentId);
    return fillTemplate(resolveTemplate(rows, key).body, values);
}

/**
 * Send one message by email and/or text. Text only to people who may be
 * texted (opted in, not opted out).
 *
 * @param {{ email: string|null, phone: string|null, canText: boolean, firstName: string }} to
 * @param {{ subject: string, body: string }} message
 * @param {AccountSenders} senders
 * @returns {Promise<string[]>} The channels that went out ("email", "sms").
 */
async function deliver(to, message, senders) {
    /** @type {string[]} */
    const sent = [];
    const smtp = senders?.smtpConfig;
    if (to.email && smtp?.user && smtp?.pass) {
        const ok = await sendResetEmail(to.email, "", {
            ...smtp,
            subject: message.subject,
            firstName: to.firstName,
            customBody: message.body,
        });
        if (ok) sent.push("email");
    }
    if (to.canText && to.phone && senders?.twilioAccountSid && senders?.twilioMsgSid) {
        let phone = null;
        try { phone = normalizeToE164(to.phone); } catch { /* not a valid number */ }
        if (phone) {
            const result = await sendTrackedSms({
                to: phone,
                body: message.body,
                accountSid: senders.twilioAccountSid,
                authToken: senders.twilioAuthToken,
                messagingServiceSid: senders.twilioMsgSid,
            });
            if (result.ok) sent.push("sms");
        }
    }
    return sent;
}

/**
 * Send this year's phone-sharing consent message to one person, unless it
 * has already gone out this year or they already answered the sharing
 * question this year. Safe to call from every trigger; only the first call
 * of the year sends.
 *
 * @param {{ volunteerId: number, departmentId: number|null,
 *           trigger: 'registration'|'upgrade'|'invite'|'publish',
 *           senders: AccountSenders }} opts
 * @returns {Promise<{ sent: string[], skipped: string|null }>}
 *          skipped: why nothing was sent ('answered', 'already_sent',
 *          'not_found', 'error'), or null when it went out.
 */
export async function sendPhoneConsentMessage({ volunteerId, departmentId, trigger, senders }) {
    try {
        const isDemo = getRequestContext()?.isDemo === true;
        const year = await getActiveYear();
        const target = await runAsSystem(() => getPhoneConsentTarget(volunteerId, year), { isDemo });
        if (!target) return { sent: [], skipped: "not_found" };
        if (target.answeredThisYear) return { sent: [], skipped: "answered" };
        if (target.sentThisYear) return { sent: [], skipped: "already_sent" };

        const claimed = await runAsSystem(
            () => claimPhoneConsentMessage({ volunteerId, year, departmentId, trigger }),
            { isDemo },
        );
        if (!claimed) return { sent: [], skipped: "already_sent" };

        const rows = await departmentMessageRows(departmentId);
        const values = {
            siteName: getBrand().siteName,
            firstName: target.firstName || "there",
            link: `${publicSiteBaseUrl()}/my-account#sharePhoneWithNeighbours`,
        };
        const message = {
            subject: fillTemplate(resolveTemplate(rows, "account.phone_consent.subject").body, values),
            body: fillTemplate(resolveTemplate(rows, "account.phone_consent").body, values),
        };
        const sent = await deliver(target, message, senders);
        await runAsSystem(() => setPhoneConsentChannels(volunteerId, year, sent.join(",")), { isDemo });
        return { sent, skipped: null };
    } catch (err) {
        logError(`Phone consent for volunteer ${volunteerId} (${trigger}):`, err);
        return { sent: [], skipped: "error" };
    }
}

/**
 * Send the consent message to many people one after another (a schedule
 * publish). Never throws.
 *
 * @param {number[]} volunteerIds
 * @param {{ departmentId: number|null, trigger: 'publish', senders: AccountSenders }} opts
 * @returns {Promise<number>} How many it went out to.
 */
export async function sendPhoneConsentToMany(volunteerIds, { departmentId, trigger, senders }) {
    let count = 0;
    for (const volunteerId of volunteerIds) {
        const result = await sendPhoneConsentMessage({ volunteerId, departmentId, trigger, senders });
        if (result.sent.length) count++;
    }
    return count;
}

/**
 * The path of a set-password link for someone: the one they already have
 * while it still works (its 7 days start again), else a new one (3.23.0).
 *
 * @param {number} volunteerId
 * @param {'email'|'sms'} [channel="email"]  Which "last sent" time to stamp.
 * @returns {Promise<string>} The path, /reset-password/<hash>
 */
export async function createSetPasswordPath(volunteerId, channel = "email") {
    const hash = (await getPendingResetHash(volunteerId)) || crypto.randomUUID();
    await setPendingReset(volunteerId, hash, "reset", channel === "sms" ? "sms" : "email");
    return `/reset-password/${encodeURIComponent(hash)}`;
}

/**
 * Make a set-password link and the department's wording around it (3.23.0).
 *
 * @param {{ volunteerId: number, firstName: string|null, departmentId: number|null,
 *           key: 'account.welcome'|'account.set_password'|'account.google_connect'|'account.google_disconnected',
 *           channel?: 'email'|'sms' }} opts
 * @returns {Promise<{ subject: string, body: string, link: string }>}
 */
export async function buildSetPasswordMessage({ volunteerId, firstName, departmentId, key, channel = "email" }) {
    const path = await createSetPasswordPath(volunteerId, channel);
    const rows = await departmentMessageRows(departmentId);
    const values = {
        siteName: getBrand().siteName,
        firstName: firstName || "there",
        // The Google link opens the same page with Google first (3.25.0).
        link: `${publicSiteBaseUrl()}${path}${key === "account.google_connect" ? "?google=1" : ""}`,
    };
    return {
        subject: fillTemplate(resolveTemplate(rows, `${key}.subject`).body, values),
        body: fillTemplate(resolveTemplate(rows, key).body, values),
        link: values.link,
    };
}

/**
 * Email someone a set-password link (3.23.0). Never throws.
 *
 * @param {{ volunteer: { id: number, firstName: string|null, email: string|null },
 *           departmentId: number|null,
 *           key: 'account.welcome'|'account.set_password'|'account.google_connect'|'account.google_disconnected',
 *           senders: AccountSenders }} opts
 * @returns {Promise<boolean>} Whether it went out.
 */
export async function emailSetPasswordLink({ volunteer, departmentId, key, senders }) {
    try {
        if (!volunteer.email) return false;
        const message = await buildSetPasswordMessage({
            volunteerId: volunteer.id,
            firstName: volunteer.firstName,
            departmentId,
            key,
        });
        const sent = await deliver(
            { email: volunteer.email, phone: null, canText: false, firstName: volunteer.firstName || "there" },
            message,
            senders,
        );
        return sent.includes("email");
    } catch (err) {
        logError(`Set-password link for volunteer ${volunteer?.id}:`, err);
        return false;
    }
}

/**
 * Email someone that their way of signing in has changed (3.25.0), so a
 * change they didn't make gets noticed. Never throws.
 *
 * @param {{ volunteer: { id: number, firstName: string|null, email: string|null },
 *           departmentId: number|null,
 *           key: 'account.google_connected'|'account.google_password_off',
 *           googleEmail: string|null,
 *           senders: AccountSenders }} opts
 * @returns {Promise<boolean>} Whether it went out.
 */
export async function emailSignInNotice({ volunteer, departmentId, key, googleEmail, senders }) {
    try {
        if (!volunteer.email) return false;
        const rows = await departmentMessageRows(departmentId);
        const values = {
            siteName: getBrand().siteName,
            firstName: volunteer.firstName || "there",
            googleEmail: googleEmail || "your Google account",
            link: `${publicSiteBaseUrl()}/upgrade`,
        };
        const sent = await deliver(
            { email: volunteer.email, phone: null, canText: false, firstName: values.firstName },
            {
                subject: fillTemplate(resolveTemplate(rows, `${key}.subject`).body, values),
                body: fillTemplate(resolveTemplate(rows, key).body, values),
            },
            senders,
        );
        return sent.includes("email");
    } catch (err) {
        logError(`Sign-in notice (${key}) for volunteer ${volunteer?.id}:`, err);
        return false;
    }
}

/**
 * Email about a change of address (3.25.1): the confirmation link to the new
 * one, or the notice to the old one. Never throws.
 *
 * @param {{ to: string, firstName: string|null, departmentId: number|null,
 *           key: 'account.email_confirm'|'account.email_changed',
 *           path?: string, senders: AccountSenders }} opts
 *        path: the confirmation page's path.
 * @returns {Promise<boolean>} Whether it went out.
 */
export async function emailAddressChange({ to, firstName, departmentId, key, path = "", senders }) {
    try {
        const rows = await departmentMessageRows(departmentId);
        const values = {
            siteName: getBrand().siteName,
            firstName: firstName || "there",
            link: `${publicSiteBaseUrl()}${path}`,
        };
        const sent = await deliver(
            { email: to, phone: null, canText: false, firstName: values.firstName },
            {
                subject: fillTemplate(resolveTemplate(rows, `${key}.subject`).body, values),
                body: fillTemplate(resolveTemplate(rows, key).body, values),
            },
            senders,
        );
        return sent.includes("email");
    } catch (err) {
        logError(`Address change message (${key}):`, err);
        return false;
    }
}

/**
 * Email a set-password link to the address on someone's record instead of
 * letting whoever is asking in, and say what the page should tell them
 * (3.23.0). For signed-out requests, so it is rate limited.
 *
 * @param {import("express").Request} req
 * @param {{ volunteer: { id: number, firstName: string|null, email: string|null },
 *           pageKey: 'account.link_sent'|'account.old_password'|'account.google_link_sent',
 *           key?: 'account.set_password'|'account.google_connect',
 *           senders: AccountSenders }} opts
 * @returns {Promise<{ status: number, sent: boolean, message: string }>}
 */
export async function requireEmailedLink(req, { volunteer, pageKey, key = "account.set_password", senders }) {
    const limit = countLinkRequest(volunteer.id, req.ip);
    if (limit.limited) {
        return {
            status: 429,
            sent: false,
            message: "Too many links have been requested. Check your email for one we already sent, or try again in an hour.",
        };
    }
    const departmentId = req.departmentId ?? null;
    const sent = await emailSetPasswordLink({
        volunteer,
        departmentId,
        key,
        senders,
    });
    const message = await departmentMessageText(
        departmentId,
        sent ? pageKey : "account.link_failed",
        { siteName: getBrand().siteName },
    );
    return { status: sent ? 200 : 503, sent, message };
}

/**
 * Make a one-time "finish your account" link for someone with no password:
 * the /reset-password form, which sets the password and makes the account
 * a full one. A link they already have is kept while it works (3.23.0).
 *
 * @param {number} volunteerId
 * @param {'email'|'sms'} [channel="email"]  Which "last sent" time to stamp.
 * @returns {Promise<string>} The path, e.g. /reset-password/<hash>?finish=1
 */
export async function createFinishAccountPath(volunteerId, channel = "email") {
    return `${await createSetPasswordPath(volunteerId, channel)}?finish=1`;
}

/**
 * Send someone a "finish your account" link (oversight's Send link on the
 * home page's Accounts to upgrade card), by email and/or text.
 *
 * @param {{ volunteer: { id: number, firstName: string, email: string|null,
 *                        phone: string|null, canText: boolean },
 *           departmentId: number, departmentName: string,
 *           senders: AccountSenders }} opts
 * @returns {Promise<{ sent: string[], error: string|null }>}
 */
export async function sendFinishAccountLink({ volunteer, departmentId, departmentName, senders }) {
    try {
        const path = await createFinishAccountPath(volunteer.id, volunteer.email ? "email" : "sms");
        const rows = await departmentMessageRows(departmentId);
        const values = {
            siteName: getBrand().siteName,
            firstName: volunteer.firstName || "there",
            departmentName: departmentName || "",
            link: `${publicSiteBaseUrl()}${path}`,
        };
        const message = {
            subject: fillTemplate(resolveTemplate(rows, "account.upgrade_nudge.subject").body, values),
            body: fillTemplate(resolveTemplate(rows, "account.upgrade_nudge").body, values),
        };
        const sent = await deliver(volunteer, message, senders);
        return { sent, error: sent.length ? null : "Nothing could be sent: no email, and they can't be texted." };
    } catch (err) {
        logError(`Finish-account link for volunteer ${volunteer?.id}:`, err);
        return { sent: [], error: "Server error." };
    }
}
