/**
 * @file congregationTyped.js
 * @description Typing a congregation while this year's list isn't in yet
 * (3.27.0, views/partials/congregationTyped.ejs). What is typed becomes the
 * chosen option of the <select> before it, as "Name, State", so each page's
 * own script and form read it as if it had been chosen from the list. The
 * server checks the state (tidyCongregation() in lib/congregations.js).
 * Does nothing once the list is in.
 */
(() => {
    "use strict";

    document.querySelectorAll("[data-congregation-typed]").forEach((box) => {
        const select = box.parentElement.querySelector("select");
        const name = box.querySelector('[data-typed="name"]');
        const state = box.querySelector('[data-typed="state"]');
        const prefix = box.dataset.prefix || "";
        if (!select || !name || !state) return;

        /** Choose what is typed; nothing until there is a name and a state. @returns {void} */
        function choose() {
            const label = [name, state].map((i) => i.value.replace(/\s+/g, " ").trim());
            const value = label.every(Boolean) ? prefix + label.join(", ") : "";
            if (value && !Array.from(select.options).some((o) => o.value === value)) {
                select.add(new Option(value.slice(prefix.length), value));
            }
            // A select that stays on the page keeps its other choices.
            if (value || !prefix || select.value.startsWith(prefix)) select.value = value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        }
        name.addEventListener("input", choose);
        state.addEventListener("input", choose);
        if (prefix) return;

        select.classList.add("d-none");
        // Its label is for the boxes now.
        select.setAttribute("aria-hidden", "true");

        // A hidden required field would stop the form without saying why, so
        // the boxes are the required ones. The page's script sets `required`
        // on the select again whenever Yes or No is clicked.
        const form = select.closest("form");
        const native = form?.getAttribute("action") === "/submitCongregation";

        /** @returns {void} */
        function moveRequired() {
            if (native) name.required = state.required = select.required;
            select.required = false;
        }
        form?.addEventListener("change", (ev) => {
            if (ev.target.name === "congAssigned") moveRequired();
        });
        moveRequired();
    });
})();
