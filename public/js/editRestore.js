/**
 * @file editRestore.js
 * @description Getting old values back on My Account and Edit Volunteer
 * (3.25.2):
 *
 *   - Cancel, next to a section's SAVE: puts back what the section showed
 *     when EDIT was clicked.
 *   - "Was: ..." with Put back, under an email or phone that has changed.
 *   - Undo, after Finalize Changes: saves the values from before again. It
 *     works until the page is left.
 *
 * Everything stays in the page; nothing is stored anywhere else. Load it
 * before the page's own script, which calls:
 *
 *     const restore = window.EditRestore.create({ root, lockSection, saveAgain });
 *     finalizeStatus.append(restore.undoButton());   // after a save
 */
(function () {
    "use strict";

    /**
     * @typedef {{ el: HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement,
     *             value: string, checked: boolean|null }} FieldState
     */

    /**
     * The state of every field in a section. Password boxes are left out.
     *
     * @param {HTMLElement} sec
     * @returns {FieldState[]}
     */
    function capture(sec) {
        return Array.from(sec.querySelectorAll("input, select, textarea"))
            .filter((el) => el.type !== "password" && el.name !== "_csrf")
            .map((el) => ({
                el,
                value: el.value,
                checked: el.type === "checkbox" || el.type === "radio" ? el.checked : null,
            }));
    }

    /**
     * Whether a field differs from a captured state.
     *
     * @param {FieldState} state
     * @returns {boolean}
     */
    function differs(state) {
        return state.checked === null
            ? state.el.value !== state.value
            : state.el.checked !== state.checked;
    }

    /**
     * Put captured values back. Fields that other fields depend on (birth
     * month and day, assigned or visiting, privileges) hear about it, and the
     * values are then set once more, since that can rebuild a list.
     *
     * @param {FieldState[]} states
     * @returns {void}
     */
    function putBack(states) {
        const changed = states.filter(differs);
        const set = () => states.forEach((s) => {
            if (s.checked === null) s.el.value = s.value;
            else s.el.checked = s.checked;
        });
        set();
        changed
            .filter(({ el }) => el.tagName === "SELECT" || el.type === "checkbox" || el.type === "radio")
            .forEach(({ el }) => el.dispatchEvent(new Event("change", { bubbles: true })));
        set();
    }

    /**
     * The email and phone boxes in a section, with where each keeps the value
     * that is saved now.
     *
     * @param {HTMLElement} root
     * @returns {Array<{ input: HTMLInputElement, key: string, valid: string }>}
     */
    function contactFields(root) {
        return [
            { input: root.querySelector("#email"), key: "currentEmail", valid: "validEmail" },
            { input: root.querySelector("#phone"), key: "currentPhone", valid: "validPhone" },
        ].filter((f) => f.input);
    }

    /**
     * A phone number or email address for comparing.
     *
     * @param {string} value
     * @param {string} key
     * @returns {string}
     */
    function comparable(value, key) {
        return key === "currentPhone" ? value.replace(/\D+/g, "") : value.trim().toLowerCase();
    }

    /**
     * Set up a page.
     *
     * @param {{
     *   root: HTMLElement,
     *   lockSection: (sec: HTMLElement, name: string) => void,
     *   saveAgain: (sections: Array<{ sec: HTMLElement, name: string }>) => void,
     * }} opts
     *   lockSection: end a section's edit mode without saving it.
     *   saveAgain:   save these sections as they are now (Undo).
     * @returns {{ undoButton: () => Node }}
     */
    function create({ root, lockSection, saveAgain }) {
        const sections = Array.from(root.querySelectorAll(".summary-edit-btn[data-section]"))
            .map((btn) => ({ btn, sec: btn.closest(".accordion-body"), name: btn.dataset.section }))
            .filter((s) => s.sec);

        /** @type {Map<string, FieldState[]>} What is saved, by section. */
        let saved = new Map();

        /** Take what the page shows now as saved. @returns {void} */
        function rememberSaved() {
            saved = new Map(sections.map(({ sec, name }) => [name, capture(sec)]));
        }
        // Once every script that adjusts fields on load has run.
        if (document.readyState === "complete") rememberSaved();
        else window.addEventListener("load", rememberSaved, { once: true });

        // ── "Was: ..." under email and phone ─────────────────────────────

        const wasLines = contactFields(root).map((field) => {
            const line = document.createElement("div");
            line.className = "form-text d-none";
            line.dataset.was = field.key;
            const text = document.createElement("span");
            const link = document.createElement("button");
            link.type = "button";
            link.className = "btn btn-link btn-sm p-0 ms-2 align-baseline";
            link.textContent = "Put back";
            link.addEventListener("click", () => {
                field.input.value = field.input.dataset[field.key] || "";
                field.input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            line.append(text, link);
            field.input.closest(".col")?.append(line);
            field.input.addEventListener("input", refreshWas);
            return { ...field, line, text, link };
        });

        /** Show the saved value where it differs. @returns {void} */
        function refreshWas() {
            wasLines.forEach(({ input, key, line, text, link }) => {
                const was = input.dataset[key] || "";
                const show = was !== "" && comparable(input.value, key) !== comparable(was, key);
                line.classList.toggle("d-none", !show);
                text.textContent = `Was: ${was}`;
                link.classList.toggle("d-none", input.closest(".accordion-body")?.dataset.editing !== "true");
            });
        }

        // ── Cancel ───────────────────────────────────────────────────────

        sections.forEach(({ btn, sec, name }) => {
            /** @type {FieldState[]|null} */
            let atStart = null;

            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.className = "btn btn-outline-secondary btn-sm me-2 d-none";
            cancel.dataset.cancelSection = name;
            cancel.textContent = "CANCEL";
            btn.before(cancel);

            cancel.addEventListener("click", () => {
                if (atStart) putBack(atStart);
                sec.querySelectorAll('input[type="password"]').forEach((el) => { el.value = ""; });
                // Back to values that were fine: no old warning, no block on saving.
                contactFields(sec).forEach(({ input, valid }) => {
                    input.dataset[valid] = "true";
                    const status = document.getElementById(input.getAttribute("aria-describedby") || `${input.id}Status`);
                    if (status) {
                        status.classList.remove("loading", "success", "error");
                        status.textContent = "";
                    }
                });
                lockSection(sec, name);
                refreshWas();
            });

            new MutationObserver(() => {
                const editing = sec.dataset.editing === "true";
                if (editing && !atStart) atStart = capture(sec);
                if (!editing) atStart = null;
                cancel.classList.toggle("d-none", !editing);
                refreshWas();
            }).observe(sec, { attributes: true, attributeFilter: ["data-editing"] });
        });

        // ── Undo ─────────────────────────────────────────────────────────

        /**
         * Call after a save: takes the page's values as saved, and gives an
         * Undo button for what changed (an empty node when nothing did).
         *
         * @returns {Node}
         */
        function undoButton() {
            const before = saved;
            const changed = sections.filter(({ name }) => (before.get(name) || []).some(differs));
            rememberSaved();
            contactFields(root).forEach(({ input, key }) => { input.dataset[key] = input.value; });
            refreshWas();
            if (!changed.length) return document.createDocumentFragment();

            const undo = document.createElement("button");
            undo.type = "button";
            undo.id = "undo-save";
            undo.className = "btn btn-outline-secondary btn-sm";
            undo.textContent = "Undo";
            undo.title = "Save the values from before again";
            undo.addEventListener("click", () => {
                if (sections.some(({ sec }) => sec.dataset.editing === "true")) {
                    alert("Please SAVE or CANCEL the section you're editing first.");
                    return;
                }
                undo.disabled = true;
                changed.forEach(({ name }) => putBack(before.get(name)));
                saveAgain(changed.map(({ sec, name }) => ({ sec, name })));
            });
            return undo;
        }

        return { undoButton };
    }

    window.EditRestore = Object.freeze({ create });
})();
