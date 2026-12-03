/**
 * @file conventionAccounts.js
 * @description "Accounts" card on System Variables (3.14.0): turns
 * Standard accounts (no password) on or off for the whole convention
 * (PUT /api/convention-settings/accounts). The switch saves as soon as it
 * changes; a failed save puts it back.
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
 * Show a message in the card's status line.
 *
 * @param {HTMLElement|null} status
 * @param {"muted"|"success"|"danger"} tone
 * @param {string} text
 * @returns {void}
 */
function showStatus(status, tone, text) {
    if (!status) return;
    status.className = `small d-block mt-2 text-${tone}`;
    status.textContent = text;
}

/**
 * Wire the switch.
 *
 * @returns {void}
 */
function init() {
    const toggle = /** @type {HTMLInputElement|null} */ (document.getElementById("svBasicAccounts"));
    const status = document.getElementById("svBasicAccountsStatus");
    if (!toggle || toggle.disabled) return;

    toggle.addEventListener("change", async () => {
        const basicEnabled = toggle.checked;
        toggle.disabled = true;
        showStatus(status, "muted", "Saving…");
        try {
            const res = await fetch("/api/convention-settings/accounts", {
                method: "PUT",
                headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf() },
                body: JSON.stringify({ basicEnabled }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) throw new Error(data.error || `Request failed (${res.status}).`);
            showStatus(
                status,
                "success",
                basicEnabled
                    ? "Saved. Standard accounts are allowed (within 30 seconds)."
                    : "Saved. Every new account needs a password (within 30 seconds).",
            );
        } catch (err) {
            toggle.checked = !basicEnabled;
            showStatus(status, "danger", err instanceof Error ? err.message : "Could not save.");
        } finally {
            toggle.disabled = false;
        }
    });
}

init();
