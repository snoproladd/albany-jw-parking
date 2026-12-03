/**
 * @file departmentSettings.js
 * @description Department Settings page (3.8.0). 3.12.1: three tabs —
 *   - Department: name, description and icon, saved with PUT /api/department;
 *   - Setup: the setup cards (no script);
 *   - Messaging: the Scheduling settings (the "combine 15-minute reminders"
 *     window, 3.9.0, and the back-to-back gap, 3.12.0), saved with
 *     PUT /api/department/scheduling, and the message wording (3.10.0),
 *     mounted with /js/customMessagesEditor.js as one accordion item per
 *     message group.
 *   - Crews (3.16.1): the crew list and form — /js/crewsEditor.js;
 *   - Roles (3.16.0; one accordion in 3.16.1): the department's standards
 *     (/js/roleStandardsEditor.js), then the department-wide roles and each
 *     crew's roles (/js/crewRoles.js).
 * The open tab is kept in the address (#department, #setup, #crews,
 * #roles, #messaging), so a reload or a link opens the same tab.
 *
 * The icon picker is /js/iconPicker.js. On a successful save the page's
 * header brand icon and the department switcher's name change at once;
 * other signed-in people see the change within five minutes (the server
 * caches it).
 */
(function () {
    "use strict";

    /** CSRF token from the page's meta tag. */
    const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

    /** Tab names in the address → tab button ids. */
    const TABS = Object.freeze({
        department: "deptTabDepartment",
        setup: "deptTabSetup",
        crews: "deptTabCrews",
        roles: "deptTabRoles",
        messaging: "deptTabMessaging",
    });

    /**
     * Show a status line next to a Save button.
     *
     * @param {HTMLElement} el
     * @param {"muted"|"success"|"danger"} tone
     * @param {string} text
     */
    function showStatus(el, tone, text) {
        el.className = `small text-${tone}`;
        el.textContent = text;
    }

    /**
     * Send a JSON request and return the answer, or throw with the server's
     * message.
     *
     * @param {string} url
     * @param {object} body
     * @returns {Promise<object>}
     */
    async function put(url, body) {
        const resp = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
            body: JSON.stringify(body),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success) throw new Error(data.error || "Save failed.");
        return data;
    }

    /**
     * Read a minutes box: a whole number from 0 to the box's max, or null
     * when it holds anything else or there is no box.
     *
     * @param {HTMLInputElement|null} input
     * @returns {number|null}
     */
    function readMinutes(input) {
        if (!input) return null;
        const max = Number(input.getAttribute("max")) || 60;
        const raw = input.value.trim();
        const value = Number(raw);
        return raw !== "" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
    }

    /**
     * Set up the Department tab's form: name, description and icon.
     */
    function initBasics() {
        const form = document.getElementById("deptBasicsForm");
        if (!form) return;

        const nameInput = /** @type {HTMLInputElement} */ (document.getElementById("deptName"));
        const descInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("deptDescription"));
        const descCount = document.getElementById("deptDescriptionCount");
        const pickerEl = document.getElementById("deptIconPicker");
        const previewIcon = document.getElementById("deptHeaderPreviewIcon");
        const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("deptSaveBtn"));
        const status = document.getElementById("deptSaveStatus");

        /**
         * Show an icon in the header preview (no icon = the car).
         *
         * @param {string|null} icon
         */
        function paintPreview(icon) {
            if (previewIcon) previewIcon.className = `fa-solid ${icon || "fa-car-side"} me-1`;
        }

        const picker = window.IconPicker
            ? window.IconPicker.mount(pickerEl, {
                value: pickerEl.dataset.icon || null,
                label: "Department icon",
                onChange: (icon) => {
                    paintPreview(icon);
                    showStatus(status, "muted", "Not saved yet.");
                },
            })
            : null;

        /** Show how many description characters are left. */
        function paintCount() {
            const max = Number(descInput.getAttribute("maxlength")) || 255;
            descCount.textContent = `${max - descInput.value.length} characters left`;
        }
        descInput.addEventListener("input", () => {
            paintCount();
            showStatus(status, "muted", "Not saved yet.");
        });
        nameInput.addEventListener("input", () => showStatus(status, "muted", "Not saved yet."));
        paintCount();

        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const name = nameInput.value.trim();
            if (!name) {
                showStatus(status, "danger", "The department needs a name.");
                nameInput.focus();
                return;
            }

            const icon = picker ? picker.getValue() : (pickerEl.dataset.icon || null);
            saveBtn.disabled = true;
            showStatus(status, "muted", "Saving…");
            try {
                await put("/api/department", { name, description: descInput.value.trim(), icon });
                pickerEl.dataset.icon = icon || "";
                // This page's header: brand icon and the switcher's name.
                const brandIcon = document.querySelector(".navbar-brand > i");
                if (brandIcon) brandIcon.className = `fa-solid ${icon || "fa-car-side"} me-1`;
                document.querySelectorAll(".dept-switcher-label").forEach((el) => {
                    el.textContent = name;
                });
                showStatus(status, "success", "Saved. Others see the change within five minutes.");
            } catch (err) {
                showStatus(status, "danger", err.message);
            } finally {
                saveBtn.disabled = false;
            }
        });
    }

    /**
     * Set up the Messaging tab's Scheduling form: the "combine 15-minute
     * reminders" window, the back-to-back gap and (3.14.0) whether
     * scheduling needs a full account.
     */
    function initScheduling() {
        const form = document.getElementById("deptTimingForm");
        if (!form) return;
        const combineInput = /** @type {HTMLInputElement|null} */ (document.getElementById("deptT15Combine"));
        const gapInput = /** @type {HTMLInputElement|null} */ (document.getElementById("deptBackToBackGap"));
        const accountInput = /** @type {HTMLInputElement|null} */ (document.getElementById("deptScheduleRequiresAccount"));
        const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("deptTimingSaveBtn"));
        const status = document.getElementById("deptTimingStatus");

        [combineInput, gapInput, accountInput].forEach((input) =>
            input?.addEventListener("input", () => showStatus(status, "muted", "Not saved yet.")));

        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const t15CombineMinutes = readMinutes(combineInput);
            if (combineInput && t15CombineMinutes === null) {
                const max = Number(combineInput.getAttribute("max")) || 60;
                showStatus(status, "danger", `Combine reminders: a whole number of minutes from 0 to ${max}.`);
                combineInput.focus();
                return;
            }
            const backToBackGapMinutes = readMinutes(gapInput);
            if (gapInput && backToBackGapMinutes === null) {
                const max = Number(gapInput.getAttribute("max")) || 60;
                showStatus(status, "danger", `Back-to-back gap: a whole number of minutes from 0 to ${max}.`);
                gapInput.focus();
                return;
            }

            saveBtn.disabled = true;
            showStatus(status, "muted", "Saving…");
            try {
                /** @type {{ t15CombineMinutes: number|null, backToBackGapMinutes: number|null, scheduleRequiresAccount?: boolean }} */
                const body = { t15CombineMinutes, backToBackGapMinutes };
                if (accountInput) body.scheduleRequiresAccount = accountInput.checked;
                await put("/api/department/scheduling", body);
                showStatus(status, "success", "Saved. Applies from the next minute (Scheduler: on its next load).");
            } catch (err) {
                showStatus(status, "danger", err.message);
            } finally {
                saveBtn.disabled = false;
            }
        });
    }

    /**
     * Mount the message wording (3.10.0) as accordion items, one per group
     * (3.12.1), when the page has the editor.
     */
    function initMessages() {
        const editor = window.CustomMessagesEditor;
        const container = document.getElementById("deptMessagesEditor");
        if (!editor || !container) return;
        editor.mount(container, editor.readData("custom-messages-data"), { accordion: true });
    }

    /**
     * Tabs (3.12.1): open the tab named in the address, and keep the address
     * in step when another tab is chosen.
     */
    function initTabs() {
        const bs = window.bootstrap;
        if (!bs?.Tab) return;
        const name = (window.location.hash || "").replace("#", "");
        const id = TABS[name];
        if (id) {
            const btn = document.getElementById(id);
            if (btn) bs.Tab.getOrCreateInstance(btn).show();
        }
        document.querySelectorAll("#deptTabs [data-tab]").forEach((btn) => {
            btn.addEventListener("shown.bs.tab", () => {
                const tab = btn.getAttribute("data-tab");
                if (tab) window.history.replaceState(null, "", `#${tab}`);
            });
        });
    }

    /** Set up the page. */
    function start() {
        initBasics();
        initScheduling();
        initMessages();
        initTabs();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
