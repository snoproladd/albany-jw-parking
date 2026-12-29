/**
 * @file lib/customMessages.js
 * @description Customizable message templates (3.10.0, TODO #29: no
 * hard-coded messages). No database access here — lib/dbSync.js stores
 * the rows (dbo.custom_messages) and this module says which messages
 * exist, what they say by default and how a row is chosen and filled.
 *
 * Each message has a key, a built-in text and the placeholders it may use.
 * Wording is chosen in this order:
 *   1. the crew's own wording (row with that category_id), when the
 *      message can be set per crew;
 *   2. the department's wording (row with category_id NULL);
 *   3. the built-in text below.
 * Clearing a row falls back to the next level.
 *
 * Placeholders are written {name}. A placeholder the message does not know
 * is left as typed, so a typo shows in the preview instead of vanishing.
 * {siteName} is the brand's site name (lib/branding.js), so the built-in
 * texts name no department or site.
 *
 * Shared with the browser: views pass catalogForClient() as JSON, so the
 * message editors show the same built-in texts and placeholders.
 */

/**
 * @typedef {object} MessageDef
 * @property {string}   key           e.g. "shift_end"
 * @property {string}   group         Heading the editor lists it under
 * @property {string}   label         Short name
 * @property {string}   description   When it is sent and what it is for
 * @property {boolean}  crew          True when a crew may have its own wording
 * @property {string}   builtin       Text used when nobody has set one
 * @property {ReadonlyArray<string>} placeholders  Names it may use, without braces
 * @property {boolean}  [line]        True for a line placed into another message
 *                                     (no site name; may be blank to leave it out)
 */

/** Placeholders every reminder text may use. */
const SHIFT_PLACEHOLDERS = Object.freeze([
    "siteName", "firstName", "shiftType", "shiftLabel", "time", "date",
    "location", "role", "roleName", "duty", "leads",
]);

/**
 * Every customizable message (3.10.0: shift reminder texts; 3.11.0: the
 * schedule pages' neighbour headings and lines; 3.12.0: the Scheduler's
 * back-to-back and long-stretch callouts; 3.14.0: the Scheduler's
 * needs-a-full-account callout and the account messages). Later releases move the other
 * hard-coded messages here (TODO #29).
 * @type {ReadonlyArray<MessageDef>}
 */
export const MESSAGE_CATALOG = Object.freeze([
    Object.freeze({
        key: "t15.single",
        group: "15-minute reminder",
        label: "15-minute reminder",
        description: "Texted 15 minutes before a shift starts. {code} is the reply that checks the volunteer in.",
        crew: true,
        builtin:
            "{siteName}: Hi {firstName}, your {shiftType} shift{role} starts in 15 minutes ({time}). " +
            "Reply {code} when you arrive. " +
            "If you can’t make it, please contact your overseer right away." +
            "{duty}{leads}{before}{rendezvous}",
        placeholders: Object.freeze([...SHIFT_PLACEHOLDERS, "code", "before", "rendezvous"]),
    }),
    Object.freeze({
        key: "t15.combined",
        group: "15-minute reminder",
        label: "Combined reminder — opening",
        description: "Opening of the one text a volunteer gets when several of their shifts start close together (Department Settings: Combine 15-minute reminders). Each shift follows as its own block.",
        crew: false,
        builtin:
            "{siteName}: Hi {firstName}, these shifts start soon. " +
            "Reply each shift's code when you arrive there. " +
            "If you can't make one, please contact your overseer right away.",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "t15.combined_shift",
        group: "15-minute reminder",
        label: "Combined reminder — each shift",
        description: "One shift's block in a combined reminder. {place} is the location in brackets when the shift has no meet-up point.",
        crew: true,
        line: true,
        builtin: "{time} {shiftType} shift{role}{place} - reply {code}{duty}{leads}{before}{rendezvous}",
        placeholders: Object.freeze([...SHIFT_PLACEHOLDERS, "code", "place", "before", "rendezvous"]),
    }),
    Object.freeze({
        key: "t15.before",
        group: "15-minute reminder",
        label: "Who you relieve",
        description: "Line for {before} when the crew lists neighbouring shifts in texts: the people on the shift at the same location that ends when this one starts. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "Before you: {people}",
        placeholders: Object.freeze(["people", "location", "shiftType"]),
    }),
    Object.freeze({
        key: "t15.first_shift",
        group: "15-minute reminder",
        label: "First shift of the day",
        description: "Line for {before} when the crew lists neighbouring shifts in texts and nobody works this location before this shift. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "You're the first shift at {location} today. Check with your overseer for radios and equipment.",
        placeholders: Object.freeze(["location", "shiftType", "time"]),
    }),
    Object.freeze({
        key: "shift_end",
        group: "End-of-shift reminder",
        label: "End-of-shift reminder",
        description: "Texted before a shift ends, for crews with end-of-shift reminders on (Crews & Roles). Not sent to someone who stays on for the next shift at the same location.",
        crew: true,
        builtin:
            "{siteName}: Hi {firstName}, your {shiftType} shift{role} ends in {minutes} minutes ({endTime})." +
            "{meetup}{after}",
        placeholders: Object.freeze([...SHIFT_PLACEHOLDERS, "endTime", "minutes", "meetup", "after"]),
    }),
    Object.freeze({
        key: "shift_end.after",
        group: "End-of-shift reminder",
        label: "Who relieves you",
        description: "Line for {after} when the crew lists neighbouring shifts in texts: the people on the shift at the same location that starts when this one ends. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "Next: {people}",
        placeholders: Object.freeze(["people", "location", "shiftType"]),
    }),
    Object.freeze({
        key: "shift_end.last_shift",
        group: "End-of-shift reminder",
        label: "Last shift of the day",
        description: "Line for {after} when nobody works this location after this shift. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "You're the last shift at {location} today. Return radios and equipment to your overseer before you leave.",
        placeholders: Object.freeze(["location", "shiftType", "endTime"]),
    }),
    Object.freeze({
        key: "page.with",
        group: "Schedule pages",
        label: "With you — heading",
        description: "Heading over the others at the same location on the same shift (dashboard, My Schedule, Volunteer Schedule, the schedule text / email), for crews with neighbouring contacts on schedules (3.11.0).",
        crew: true,
        line: true,
        builtin: "With you",
        placeholders: Object.freeze(["location", "shiftType", "time", "endTime"]),
    }),
    Object.freeze({
        key: "page.before",
        group: "Schedule pages",
        label: "Before you — heading",
        description: "Heading over the people on the shift at the same location that ends when this one starts.",
        crew: true,
        line: true,
        builtin: "Before you",
        placeholders: Object.freeze(["location", "shiftType", "time", "endTime"]),
    }),
    Object.freeze({
        key: "page.after",
        group: "Schedule pages",
        label: "After you — heading",
        description: "Heading over the people on the shift at the same location that starts when this one ends.",
        crew: true,
        line: true,
        builtin: "After you",
        placeholders: Object.freeze(["location", "shiftType", "time", "endTime"]),
    }),
    Object.freeze({
        key: "page.first_shift",
        group: "Schedule pages",
        label: "First shift of the day",
        description: "Shown instead of \"Before you\" when nobody works this location before this shift. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "You're the first shift at {location} today.",
        placeholders: Object.freeze(["location", "shiftType", "time", "endTime"]),
    }),
    Object.freeze({
        key: "page.last_shift",
        group: "Schedule pages",
        label: "Last shift of the day",
        description: "Shown instead of \"After you\" when nobody works this location after this shift. Blank = leave it out.",
        crew: true,
        line: true,
        builtin: "You're the last shift at {location} today. Return radios and equipment to your overseer before you leave.",
        placeholders: Object.freeze(["location", "shiftType", "time", "endTime"]),
    }),
    Object.freeze({
        key: "scheduler.back_to_back",
        group: "Scheduler callouts",
        label: "Back-to-back callout",
        description: "Scheduler (3.12.0): tooltip on a placed person, and the note when they're dropped, when another of their shifts at a different location or crew starts or ends within the back-to-back gap (Department Settings). {other} is that shift (crew · shift at location); {when} is \"before\" or \"after\" (where it sits next to this one).",
        crew: false,
        line: true,
        builtin: "Back-to-back: {other} ({time}) is right {when} this shift, {gap} min apart.",
        placeholders: Object.freeze(["other", "when", "time", "gap", "crew", "shiftType", "location"]),
    }),
    Object.freeze({
        key: "scheduler.stays_on",
        group: "Scheduler callouts",
        label: "Stays on",
        description: "Scheduler (3.12.0): tooltip on a placed person whose next or previous shift is at the same location on the same crew with no gap — they simply carry on. {when} is \"before\" or \"after\".",
        crew: false,
        line: true,
        builtin: "Stays on: {other} ({time}) is right {when} this shift, same location.",
        placeholders: Object.freeze(["other", "when", "time", "crew", "shiftType", "location"]),
    }),
    Object.freeze({
        key: "scheduler.long_stretch",
        group: "Scheduler callouts",
        label: "Long stretch",
        description: "Scheduler (3.12.0): tooltip and drop note for a run of back-to-back shifts longer than the crew's long-stretch limit (Crews form).",
        crew: false,
        line: true,
        builtin: "Long stretch: on duty {start} – {end} ({hours} h) with no real break. The limit is {limit} h.",
        placeholders: Object.freeze(["start", "end", "hours", "limit", "shifts"]),
    }),
    Object.freeze({
        key: "scheduler.needs_account",
        group: "Scheduler callouts",
        label: "Needs an Enhanced account",
        description: "Scheduler (3.14.0): shown when someone with a Standard account (no password) is dropped on a shift and the department's Scheduling needs one (Department Settings → Messaging → Scheduling). {name} is the person.",
        crew: false,
        line: true,
        builtin: "{name} needs an Enhanced account (with a password) before they can be scheduled. The home page's Accounts to upgrade card can send them a link to finish it.",
        placeholders: Object.freeze(["name"]),
    }),
    Object.freeze({
        key: "account.phone_consent",
        group: "Account messages",
        label: "Phone sharing — text and email",
        description: "Sent once a convention year (3.14.0) when someone finishes registering or their account, answers Yes to an invitation, or is on a published schedule — unless they already answered the phone-sharing question this year. Texted to people who can be texted and emailed to everyone with an email. {link} opens My Account at the sharing switch.",
        crew: false,
        builtin:
            "{siteName}: Hi {firstName}. Your schedule shows who works before and after you at your location, " +
            "with phone numbers so you can reach each other on the day. Leads' and assistants' numbers are always shown. " +
            "Choose whether your number is shared on My Account: {link}",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.phone_consent.subject",
        group: "Account messages",
        label: "Phone sharing — email subject",
        description: "The subject line of the phone-sharing email (3.14.0).",
        crew: false,
        line: true,
        builtin: "{siteName}: sharing your phone number with your shift neighbours",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.upgrade_nudge",
        group: "Account messages",
        label: "Finish your account — text and email",
        description: "Sent from the home page's Accounts to upgrade card (3.14.0) to someone with a basic account (no password). {link} opens a one-time page where they set their password.",
        crew: false,
        builtin:
            "{siteName}: Hi {firstName}, {departmentName} needs you to finish your account before you can be scheduled. " +
            "Set your password here: {link}",
        placeholders: Object.freeze(["siteName", "firstName", "departmentName", "link"]),
    }),
    Object.freeze({
        key: "account.upgrade_nudge.subject",
        group: "Account messages",
        label: "Finish your account — email subject",
        description: "The subject line of the finish-your-account email (3.14.0).",
        crew: false,
        line: true,
        builtin: "Finish your {siteName} account",
        placeholders: Object.freeze(["siteName", "firstName", "departmentName"]),
    }),
    Object.freeze({
        key: "account.welcome",
        group: "Account messages",
        label: "Welcome, set your password — text and email",
        description: "Sent when oversight creates an account (3.23.0): from Create Volunteer, and from the welcome buttons after a Decently import. {link} opens a one-time page where they set their password; it works for 7 days.",
        crew: false,
        builtin:
            "{siteName}: Hi {firstName}, an account has been made for you. " +
            "Set your password here to sign in and finish your profile: {link} (works for 7 days)",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.welcome.subject",
        group: "Account messages",
        label: "Welcome, set your password — email subject",
        description: "The subject line of the welcome email (3.23.0).",
        crew: false,
        line: true,
        builtin: "Welcome to {siteName} — set your password",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.set_password",
        group: "Account messages",
        label: "Set your password — email",
        description: "Emailed (3.23.0) when someone signs up with, or upgrades, an email address that already has a registration, or signs in with an old temporary password. The link proves the address is theirs. {link} works for 7 days.",
        crew: false,
        builtin:
            "Hi {firstName},\n\nUse this link to set your password for {siteName}, then sign in to carry on:\n{link}\n\n" +
            "It works for 7 days. If you didn't ask for this, you can ignore this email.",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.set_password.subject",
        group: "Account messages",
        label: "Set your password — email subject",
        description: "The subject line of the set-your-password email (3.23.0).",
        crew: false,
        line: true,
        builtin: "Set your {siteName} password",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.email_confirm",
        group: "Account messages",
        label: "Confirm a new email — email",
        description: "Emailed (3.25.1) to the new address when someone changes their email on My Account. The old one stays until they open {link}, which works for 24 hours, and confirm.",
        crew: false,
        builtin:
            "Hi {firstName},\n\nTo use this address for {siteName}, sign in, open this link and choose Confirm:\n{link}\n\n" +
            "It works for 24 hours. If you didn't ask for this, you can ignore this email.",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.email_confirm.subject",
        group: "Account messages",
        label: "Confirm a new email — email subject",
        description: "The subject line of the confirm-your-email message (3.25.1).",
        crew: false,
        line: true,
        builtin: "Confirm your new email for {siteName}",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.email_changed",
        group: "Account messages",
        label: "Email changed — email",
        description: "Emailed (3.25.1) to the old address once a new one is confirmed on My Account.",
        crew: false,
        builtin:
            "Hi {firstName},\n\nThe email address on your {siteName} account was changed, so messages no longer come here.\n\n" +
            "If this wasn't you, tell your overseer right away.",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.email_changed.subject",
        group: "Account messages",
        label: "Email changed — email subject",
        description: "The subject line of the email-changed message (3.25.1).",
        crew: false,
        line: true,
        builtin: "Your {siteName} email address was changed",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.google_connect",
        group: "Account messages",
        label: "Connect Google — email",
        description: "Emailed (3.25.0) when someone signs in with Google using an address that has an account here and isn't Gmail or Google Workspace. The link proves the address is still theirs. {link} works for 7 days.",
        crew: false,
        builtin: 
            "Hi {firstName},\n\nTo connect your Google account to {siteName}, open this link and choose Google:\n{link}\n\n" +
            "It works for 7 days. If you didn't ask for this, you can ignore this email.",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.google_connect.subject",
        group: "Account messages",
        label: "Connect Google — email subject",
        description: "The subject line of the connect-Google email (3.25.0).",
        crew: false,
        line: true,
        builtin: "Connect Google to your {siteName} account",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.google_connected",
        group: "Account messages",
        label: "Google connected — email",
        description: "Emailed (3.25.0) when a Google account is connected to someone's account. {link} is the page to set a new password.",
        crew: false,
        builtin: 
            "Hi {firstName},\n\n{googleEmail} can now sign in to your {siteName} account.\n\n" +
            "If this wasn't you, set a new password here, then disconnect Google on My Account:\n{link}",
        placeholders: Object.freeze(["siteName", "firstName", "googleEmail", "link"]),
    }),
    Object.freeze({
        key: "account.google_connected.subject",
        group: "Account messages",
        label: "Google connected — email subject",
        description: "The subject line of the Google-connected email (3.25.0).",
        crew: false,
        line: true,
        builtin: "Google sign-in connected to your {siteName} account",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.google_password_off",
        group: "Account messages",
        label: "Password turned off — email",
        description: "Emailed (3.25.0) when someone turns off their password on My Account. {link} is the page to set a new one.",
        crew: false,
        builtin: 
            "Hi {firstName},\n\nYour {siteName} password is turned off. You now sign in with Google ({googleEmail}).\n\n" +
            "To use a password again, or if this wasn't you, set a new one here:\n{link}",
        placeholders: Object.freeze(["siteName", "firstName", "googleEmail", "link"]),
    }),
    Object.freeze({
        key: "account.google_password_off.subject",
        group: "Account messages",
        label: "Password turned off — email subject",
        description: "The subject line of the password-turned-off email (3.25.0).",
        crew: false,
        line: true,
        builtin: "Your {siteName} password is turned off",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.google_disconnected",
        group: "Account messages",
        label: "Google disconnected — email",
        description: "Emailed (3.25.0) when someone disconnects Google on My Account. {link} sets a password, in case theirs was turned off; it works for 7 days.",
        crew: false,
        builtin: 
            "Hi {firstName},\n\nGoogle no longer signs in to your {siteName} account. If you need a password, set one here:\n{link}\n\n" +
            "The link works for 7 days. If you know your password, there's nothing to do.",
        placeholders: Object.freeze(["siteName", "firstName", "link"]),
    }),
    Object.freeze({
        key: "account.google_disconnected.subject",
        group: "Account messages",
        label: "Google disconnected — email subject",
        description: "The subject line of the Google-disconnected email (3.25.0).",
        crew: false,
        line: true,
        builtin: "Google sign-in disconnected from your {siteName} account",
        placeholders: Object.freeze(["siteName", "firstName"]),
    }),
    Object.freeze({
        key: "account.google_link_sent",
        group: "Account pages",
        label: "Google: check your email",
        description: "Page shown (3.25.0) when the connect-Google email has gone out.",
        crew: false,
        line: true,
        builtin: "We found an account with that email address. To make sure it's yours, we've emailed it a link. Open it and choose Google to finish. You only do this once.",
        placeholders: Object.freeze(["siteName"]),
    }),
    Object.freeze({
        key: "account.link_sent",
        group: "Account pages",
        label: "Already registered, link sent",
        description: "Page shown (3.23.0) when someone signs up with, or upgrades, an email address that already has a registration.",
        crew: false,
        line: true,
        builtin: "We already have a registration for that email address, so we've emailed it a link. Open it to set a password, then sign in to carry on where the registration left off.",
        placeholders: Object.freeze(["siteName"]),
    }),
    Object.freeze({
        key: "account.old_password",
        group: "Account pages",
        label: "Temporary password no longer works",
        description: "Page shown (3.23.0) when someone signs in with the temporary password older accounts started with. A set-your-password link goes to the email on their account.",
        crew: false,
        line: true,
        builtin: "Temporary passwords no longer work. We've emailed a link to the address on your account. Open it to set your own password, then sign in.",
        placeholders: Object.freeze(["siteName"]),
    }),
    Object.freeze({
        key: "account.link_failed",
        group: "Account pages",
        label: "Link could not be sent",
        description: "Page shown (3.23.0) when a set-your-password email could not be sent.",
        crew: false,
        line: true,
        builtin: "You need a link to set your password, but we couldn't email it just now. Please try again later, or ask your overseer to send you one.",
        placeholders: Object.freeze(["siteName"]),
    }),
    Object.freeze({
        key: "account.link_expired",
        group: "Account pages",
        label: "Link expired",
        description: "Page shown (3.23.0) when a set-password link is over 7 days old, was already used, or was replaced by a newer one. A button under it goes to the page that sends a new link.",
        crew: false,
        line: true,
        builtin: "This link has expired or was already used. Links work for 7 days. If you've already set your password, just sign in. Otherwise, get a new link below.",
        placeholders: Object.freeze(["siteName"]),
    }),
    Object.freeze({
        key: "invite.answer_changed",
        group: "Invitation page",
        label: "Answer changed in another window",
        description: "Invitation answer page (3.16.4): shown when someone answers from a page that was open before their answer changed (another tab, window or device), so the older page doesn't overwrite the newer answer. {answer} is the answer saved now.",
        crew: false,
        line: true,
        builtin: "Your answer was changed in another window — it is now {answer}. Choose again below if you want to change it.",
        placeholders: Object.freeze(["answer"]),
    }),
    Object.freeze({
        key: "campaigns.recruitment_check",
        group: "Campaign Center",
        label: "Is this your recruitment?",
        description: "Campaign Center (3.20.0): asked on Send for a new invitation that asks for a reply while the year has no recruitment campaign yet and the Recruitment box is not ticked. {year} is the convention year.",
        crew: false,
        line: true,
        builtin: "Is this your {year} recruitment? Recruitment campaigns also reach inactive volunteers, and their Yes and Maybe replies go to the Decently export and become next year's \"last year's reply\". Only mark the real {year} recruitment, not a test.",
        placeholders: Object.freeze(["year"]),
    }),
    Object.freeze({
        key: "dashboard.ask_title",
        group: "Dashboard",
        label: "What would you like to do?",
        description: "Heading of the box on the dashboard (3.33.0) where people type what they want to do.",
        crew: false,
        line: true,
        builtin: "What would you like to do?",
        placeholders: Object.freeze([]),
    }),
    Object.freeze({
        key: "dashboard.ask_hint",
        group: "Dashboard",
        label: "What would you like to do? (hint)",
        description: "Line under that box (3.33.0). Pressing Ask sends what was typed to an AI service, so it asks people to leave out names.",
        crew: false,
        line: true,
        builtin: "Use your own words, such as \u201cchange my phone number\u201d. Please leave out people's names and phone numbers: Ask uses AI.",
        placeholders: Object.freeze([]),
    }),
]);

/** @type {ReadonlyMap<string, MessageDef>} */
const BY_KEY = new Map(MESSAGE_CATALOG.map((m) => [m.key, m]));

/** Longest text a template may hold (dbo.custom_messages.body). */
export const MESSAGE_BODY_MAX = 1600;

/**
 * A message's catalogue entry, or undefined for an unknown key.
 *
 * @param {string} key
 * @returns {MessageDef|undefined}
 */
export function getMessageDef(key) {
    return BY_KEY.get(key);
}

/**
 * Whether `key` is a message in the catalogue.
 *
 * @param {unknown} key
 * @returns {boolean}
 */
export function isMessageKey(key) {
    return typeof key === "string" && BY_KEY.has(key);
}

/**
 * The catalogue as plain objects for a page's JSON block (message editors).
 *
 * @returns {Array<{ key: string, group: string, label: string, description: string,
 *   crew: boolean, line: boolean, builtin: string, placeholders: string[] }>}
 */
export function catalogForClient() {
    return MESSAGE_CATALOG.map((m) => ({
        key: m.key,
        group: m.group,
        label: m.label,
        description: m.description,
        crew: m.crew,
        line: m.line === true,
        builtin: m.builtin,
        placeholders: [...m.placeholders],
    }));
}

/**
 * Choose the wording for a message: the crew's row, else the department's
 * row, else the built-in text.
 *
 * @param {Array<{ category_id: number|null, template_key: string, body: string }>} rows
 *        The department's custom_messages rows (any crew)
 * @param {string} key
 * @param {number|null} [categoryId]  The crew the text is for, if any
 * @returns {{ body: string, source: "crew"|"department"|"builtin" }}
 * @throws {Error} For a key that is not in the catalogue
 */
export function resolveTemplate(rows, key, categoryId = null) {
    const def = BY_KEY.get(key);
    if (!def) throw new Error(`resolveTemplate: unknown message key "${key}"`);
    const list = Array.isArray(rows) ? rows : [];
    if (def.crew && categoryId != null) {
        const crewRow = list.find(
            (r) => r.template_key === key && r.category_id != null && Number(r.category_id) === Number(categoryId),
        );
        if (crewRow) return { body: crewRow.body, source: "crew" };
    }
    const deptRow = list.find((r) => r.template_key === key && r.category_id == null);
    if (deptRow) return { body: deptRow.body, source: "department" };
    return { body: def.builtin, source: "builtin" };
}

/**
 * Fill a template's {placeholders}. Values that are null or undefined fill
 * as ""; names not in `values` are left as typed.
 *
 * @param {string} body
 * @param {Record<string, string|number|null|undefined>} values
 * @returns {string}
 */
export function fillTemplate(body, values) {
    return String(body ?? "").replace(/\{(\w+)\}/g, (whole, name) =>
        Object.prototype.hasOwnProperty.call(values, name) ? String(values[name] ?? "") : whole,
    );
}

/**
 * Fill a line message (e.g. "t15.before") for use inside another message:
 * "\n" + the filled line, or "" when the line is blank after filling.
 *
 * @param {string} body
 * @param {Record<string, string|number|null|undefined>} values
 * @returns {string}
 */
export function fillLine(body, values) {
    const text = fillTemplate(body, values).trim();
    return text ? `\n${text}` : "";
}
