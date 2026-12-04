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
 * Make a one-time "finish your account" link for someone with no password:
 * the /reset-password form, which sets the password and makes the account
 * a full one. Replaces any reset link they had.
 *
 * @param {number} volunteerId
 * @param {'email'|'sms'} [channel="email"]  Which "last sent" time to stamp.
 * @returns {Promise<string>} The path, e.g. /reset-password/<hash>?finish=1
 */
export async function createFinishAccountPath(volunteerId, channel = "email") {
    const hash = crypto.randomUUID();
    await setPendingReset(volunteerId, hash, "reset", channel === "sms" ? "sms" : "email");
    return `/reset-password/${encodeURIComponent(hash)}?finish=1`;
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
