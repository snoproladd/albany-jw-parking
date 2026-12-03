/**
 * @file dashboardAccounts.js
 * @description "Accounts to upgrade" card on the home page (3.14.0,
 * TODO #9), for people who can open volunteer records (volunteers.view).
 *
 * Lists the department's people who still have a Standard account (no
 * password) and are needed this year: active this year, or they answered
 * Yes or Maybe to this year's recruitment (GET /api/accounts-to-upgrade).
 * People holding volunteers.sendSignInLinks get a Send link button per
 * person (POST /api/accounts-to-upgrade/:id/send), which emails and/or
 * texts a one-time page where they set a password.
 *
 * The card stays hidden when nobody is on the list. Built with DOM nodes:
 * names are data, never HTML.
 */

/**
 * @typedef {object} UpgradePerson
 * @property {number} id
 * @property {string} firstName
 * @property {string} lastName
 * @property {string|null} suffix
 * @property {boolean} hasEmail
 * @property {boolean} canText
 * @property {boolean} active
 * @property {'yes'|'maybe'|null} answer
 * @property {string|null} lastSentAt
 */

/**
 * The CSRF token from the page's meta tag.
 *
 * @returns {string}
 */
function csrf() {
    return document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
}

/**
 * Create an element with classes and optional text.
 *
 * @param {string} tag
 * @param {string[]} [classes]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, classes = [], text) {
    const node = document.createElement(tag);
    if (classes.length) node.classList.add(...classes);
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * "Last, First Suffix" for the list.
 *
 * @param {UpgradePerson} p
 * @returns {string}
 */
function personName(p) {
    const first = [p.firstName, p.suffix].filter(Boolean).join(" ");
    return [p.lastName, first].filter(Boolean).join(", ");
}

/**
 * A short date ("Dec 3") for when a link last went out.
 *
 * @param {string|null} iso
 * @returns {string}
 */
function shortDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * Why this person is on the list, as a small label.
 *
 * @param {UpgradePerson} p
 * @returns {string}
 */
function reasonLabel(p) {
    if (p.answer === "yes") return "Said Yes";
    if (p.answer === "maybe") return "Said Maybe";
    return "Active this year";
}

/**
 * One person's row: name, why they're listed, when a link last went out,
 * and (when allowed and reachable) a Send link button.
 *
 * @param {UpgradePerson} p
 * @param {boolean} canSend
 * @returns {HTMLElement}
 */
function personRow(p, canSend) {
    const li = el("li", ["db-accounts-item"]);
    const main = el("div", ["db-accounts-main"]);
    main.append(el("span", ["db-accounts-name"], personName(p)));
    main.append(el("span", ["db-accounts-reason", `db-accounts-reason--${p.answer || "active"}`], reasonLabel(p)));
    li.append(main);

    const side = el("div", ["db-accounts-side"]);
    const sent = el("span", ["db-accounts-sent", "small", "text-muted"],
        p.lastSentAt ? `Link sent ${shortDate(p.lastSentAt)}` : "");
    side.append(sent);

    if (canSend) {
        const reachable = p.hasEmail || p.canText;
        const btn = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-sm", "btn-outline-primary"]));
        btn.type = "button";
        btn.textContent = p.lastSentAt ? "Send again" : "Send link";
        btn.disabled = !reachable;
        btn.title = reachable
            ? `Email${p.canText ? " and text" : ""} ${p.firstName} a page to set a password`
            : "No email, and they can't be texted";
        btn.addEventListener("click", () => sendLink(p, btn, sent));
        side.append(btn);
    }
    li.append(side);
    return li;
}

/**
 * Send one person a finish-your-account link and show the outcome.
 *
 * @param {UpgradePerson} p
 * @param {HTMLButtonElement} btn
 * @param {HTMLElement} sentEl
 * @returns {Promise<void>}
 */
async function sendLink(p, btn, sentEl) {
    btn.disabled = true;
    const before = btn.textContent;
    btn.textContent = "Sending…";
    try {
        const res = await fetch(`/api/accounts-to-upgrade/${p.id}/send`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf() },
            body: "{}",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || `Request failed (${res.status}).`);
        const how = (data.sent || []).map((c) => (c === "sms" ? "text" : c)).join(" and ");
        sentEl.textContent = `Link sent today${how ? ` by ${how}` : ""}`;
        sentEl.classList.remove("text-danger");
        btn.textContent = "Send again";
    } catch (err) {
        sentEl.textContent = err instanceof Error ? err.message : "Could not send.";
        sentEl.classList.add("text-danger");
        btn.textContent = before;
    } finally {
        btn.disabled = false;
    }
}

/**
 * Load the list and fill the card; leave it hidden when nobody is on it
 * or the list can't be read.
 *
 * @returns {Promise<void>}
 */
async function initAccountsCard() {
    const row = document.getElementById("dbAccountsRow");
    const body = document.getElementById("dbAccountsBody");
    const count = document.getElementById("dbAccountsCount");
    if (!row || !body) return;

    let data;
    try {
        const res = await fetch("/api/accounts-to-upgrade", { credentials: "same-origin" });
        if (!res.ok) return;
        data = await res.json();
    } catch {
        return;
    }
    /** @type {UpgradePerson[]} */
    const people = Array.isArray(data?.people) ? data.people : [];
    if (!data?.success || people.length === 0) return;

    if (count) count.textContent = String(people.length);
    const intro = el("p", ["small", "mb-2"],
        data.requiresAccount
            ? `${people.length === 1 ? "This person has" : "These people have"} a Standard account (no password). ` +
              "This department's Scheduler needs an Enhanced account, so they can't be scheduled until they set one."
            : `${people.length === 1 ? "This person has" : "These people have"} a Standard account (no password), ` +
              "so they can't sign in to see their schedule.");
    const list = el("ul", ["db-accounts-list", "list-unstyled", "mb-0"]);
    for (const p of people) list.append(personRow(p, data.canSend === true));
    body.replaceChildren(intro, list);
    row.classList.remove("d-none");
}

document.addEventListener("DOMContentLoaded", initAccountsCard);
