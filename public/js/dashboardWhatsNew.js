/**
 * @file dashboardWhatsNew.js
 * @description Dismiss on the dashboard's update notice (3.28.0, views/index.ejs):
 * hides it and records it for the person, on every device. The CSRF token is
 * added by csrfFetch.js.
 */
document.getElementById("dbNewsDismiss")?.addEventListener("click", async (ev) => {
    const button = /** @type {HTMLButtonElement} */ (ev.currentTarget);
    button.disabled = true;
    try {
        const res = await fetch("/api/whats-new/seen", { method: "POST" });
        if (!res.ok) throw new Error(String(res.status));
        document.getElementById("dbNews")?.remove();
    } catch {
        button.disabled = false;
        button.textContent = "Couldn't dismiss. Try again";
    }
});
