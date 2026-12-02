/**
 * @file departmentSettings.js
 * @description Department Settings page (3.8.0): the "This department"
 * form — name, description, icon and (3.9.0) the "combine 15-minute
 * reminders" window — saved with PUT /api/department; and (3.10.0) the
 * Messages section, mounted with /js/customMessagesEditor.js when the page
 * has it.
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

    /**
     * Show a status line next to the Save button.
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
     * Set up the "This department" form.
     */
    function init() {
        const form = document.getElementById("deptBasicsForm");
        if (!form) return;

        const nameInput = /** @type {HTMLInputElement} */ (document.getElementById("deptName"));
        const descInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("deptDescription"));
        const descCount = document.getElementById("deptDescriptionCount");
        const combineInput = /** @type {HTMLInputElement|null} */ (document.getElementById("deptT15Combine"));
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
        combineInput?.addEventListener("input", () => showStatus(status, "muted", "Not saved yet."));
        paintCount();

        /**
         * Read the "combine 15-minute reminders" box: a whole number from 0
         * to the box's max, or null when it holds anything else.
         *
         * @returns {number|null}
         */
        function readCombineMinutes() {
            if (!combineInput) return null;
            const max = Number(combineInput.getAttribute("max")) || 60;
            const raw = combineInput.value.trim();
            const value = Number(raw);
            return raw !== "" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
        }

        form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const name = nameInput.value.trim();
            if (!name) {
                showStatus(status, "danger", "The department needs a name.");
                nameInput.focus();
                return;
            }

            const t15CombineMinutes = readCombineMinutes();
            if (combineInput && t15CombineMinutes === null) {
                const max = Number(combineInput.getAttribute("max")) || 60;
                showStatus(status, "danger", `Combine reminders: a whole number of minutes from 0 to ${max}.`);
                combineInput.focus();
                return;
            }

            const icon = picker ? picker.getValue() : (pickerEl.dataset.icon || null);
            saveBtn.disabled = true;
            showStatus(status, "muted", "Saving…");
            try {
                const resp = await fetch("/api/department", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
                    body: JSON.stringify({
                        name,
                        description: descInput.value.trim(),
                        icon,
                        ...(t15CombineMinutes === null ? {} : { t15CombineMinutes }),
                    }),
                });
                const data = await resp.json().catch(() => ({}));
                if (!resp.ok || !data.success) throw new Error(data.error || "Save failed.");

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
     * Mount the Messages section's editor (3.10.0), when the page has one.
     */
    function initMessages() {
        const editor = window.CustomMessagesEditor;
        const container = document.getElementById("deptMessagesEditor");
        if (!editor || !container) return;
        editor.mount(container, editor.readData("custom-messages-data"));
    }

    /** Set up the page. */
    function start() {
        init();
        initMessages();
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
