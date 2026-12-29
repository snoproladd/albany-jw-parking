/**
 * @file lib/outbound.js
 * @description Safe mode for anything that leaves the app (3.24.1).
 *
 * A development copy uses the real Twilio, email and SharePoint accounts, and
 * its database can hold real volunteers. So unless the app runs as
 * production (NODE_ENV=production, set in the Dockerfile):
 *
 *   - texts and emails go only to the people in DEV_ALLOWED_RECIPIENTS, a
 *     comma-separated list of email addresses and phone numbers in .env.
 *     Empty or missing: nothing is sent;
 *   - nothing is uploaded to SharePoint, unless DEV_ALLOW_SHAREPOINT=1.
 *
 * Checked where things are actually sent (lib/messaging.js and
 * lib/graphClient.js uploadToOneDrive()), so no feature can go around it.
 * In production everything here answers yes.
 */

/** Said when safe mode stops a text or email. */
export const NOT_SENT_LOCAL = "Not sent: this is a development copy, and they're not in DEV_ALLOWED_RECIPIENTS.";

/**
 * Whether this is the real, live app.
 *
 * @returns {boolean}
 */
export function isLive() {
    return process.env.NODE_ENV === "production";
}

/**
 * An email address or phone number in one form, for comparing: email
 * addresses in lower case, phone numbers as their last 10 digits.
 *
 * @param {unknown} value
 * @returns {string}  "" when it is neither.
 */
export function recipientKey(value) {
    const text = String(value ?? "").trim().toLowerCase();
    if (text.includes("@")) return text;
    const digits = text.replace(/\D/g, "");
    return digits.length >= 10 ? digits.slice(-10) : "";
}

/**
 * The people a development copy may text and email.
 *
 * @returns {Set<string>}
 */
function allowedRecipients() {
    return new Set(
        String(process.env.DEV_ALLOWED_RECIPIENTS || "")
            .split(/[,;\n]/)
            .map(recipientKey)
            .filter(Boolean),
    );
}

/**
 * Whether a text or email may go to someone. For several addresses in one
 * string, all of them must be allowed.
 *
 * @param {unknown} to  An email address (or several, comma-separated) or a phone number.
 * @returns {boolean}
 */
export function maySendTo(to) {
    if (isLive()) return true;
    const wanted = String(to ?? "").split(/[,;]/).map((t) => t.trim()).filter(Boolean);
    const allowed = allowedRecipients();
    return wanted.length > 0 && wanted.every((t) => {
        const key = recipientKey(t);
        return key !== "" && allowed.has(key);
    });
}

/**
 * Whether files may be uploaded to SharePoint / OneDrive.
 *
 * @returns {boolean}
 */
export function mayUploadToSharePoint() {
    return isLive() || process.env.DEV_ALLOW_SHAREPOINT === "1";
}

/**
 * One line for the startup log. Counts people, never lists them.
 *
 * @returns {string}
 */
export function describeOutbound() {
    if (isLive()) return "Outbound: LIVE - texts, emails and SharePoint uploads are sent.";
    const n = allowedRecipients().size;
    return `Outbound: SAFE MODE - texts and emails go only to the ${n} recipient(s) in DEV_ALLOWED_RECIPIENTS`
        + (n ? "" : " (nothing is sent)")
        + `; SharePoint uploads ${mayUploadToSharePoint() ? "ON" : "off"}.`;
}
