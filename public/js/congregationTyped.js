/**
 * @file congregationTyped.js
 * @description "Congregation not listed?" while this year's list isn't in yet
 * (3.29.0, views/partials/congregationTyped.ejs). What is typed becomes the
 * chosen option of the <select> beside it, as "Name, State", so each page's
 * own script and form read it as if it had been chosen. Names already known
 * that look or sound alike are offered (GET /api/congregations/similar), so
 * "Skodak" finds "Schodack". The server checks the state
 * (tidyCongregation() in lib/congregations.js).
 */
(() => {
    "use strict";

    document.querySelectorAll("[data-congregation-typed]").forEach((root) => {
        const select = root.parentElement.querySelector("select");
        const part = (name) => root.querySelector(`[data-typed="${name}"]`);
        const open = part("open");
        const name = part("name");
        const state = part("state");
        const similar = part("similar");
        const box = document.getElementById("congregationTypedBox");
        const prefix = root.dataset.prefix || "";
        if (!select || !open || !name || !state || !box) return;

        /** The option made from what was typed. @type {HTMLOptionElement|null} */
        let typed = null;

        /**
         * @param {boolean} show
         * @returns {void}
         */
        function toggle(show) {
            box.classList.toggle("d-none", !show);
            open.setAttribute("aria-expanded", String(show));
        }

        /**
         * Choose an option, and show it in the page's search box when it has
         * one (formSummary.js).
         *
         * @param {string} label  "Name, State", or "" for none.
         * @returns {void}
         */
        function choose(label) {
            select.value = label && prefix + label;
            const search = document.getElementById("congregation-combobox");
            if (search && select.parentElement.contains(search)) search.value = label;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        }

        /** Choose what is typed, once there is a name and a state. @returns {void} */
        function chooseTyped() {
            const parts = [name, state].map((i) => i.value.replace(/\s+/g, " ").trim());
            const wasChosen = typed?.selected;
            typed?.remove();
            typed = null;
            if (!parts.every(Boolean)) {
                if (wasChosen) choose("");
                return;
            }
            const label = parts.join(", ");
            if (!Array.from(select.options).some((o) => o.value === prefix + label)) {
                typed = new Option(label, prefix + label);
                select.add(typed);
            }
            choose(label);
        }

        /**
         * Offer the known ones that are close to what is typed.
         *
         * @param {string[]} labels
         * @returns {void}
         */
        function showSimilar(labels) {
            similar.replaceChildren();
            if (!labels.length) return;
            similar.append("Did you mean ");
            labels.forEach((label, i) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "btn btn-link btn-sm p-0 align-baseline fw-semibold";
                button.textContent = label;
                button.addEventListener("click", () => {
                    typed?.remove();
                    typed = null;
                    if (!Array.from(select.options).some((o) => o.value === prefix + label)) {
                        select.add(new Option(label, prefix + label));
                    }
                    choose(label);
                    name.value = "";
                    state.value = "";
                    showSimilar([]);
                    toggle(false);
                });
                similar.append(i ? " or " : "", button);
            });
            similar.append("?");
        }

        let timer = 0;
        let asked = 0;

        /** Ask for similar names, a moment after the last key. @returns {void} */
        function askSimilar() {
            clearTimeout(timer);
            const mine = ++asked;
            timer = window.setTimeout(async () => {
                if (name.value.trim().length < 3) return showSimilar([]);
                try {
                    const query = new URLSearchParams({ name: name.value, state: state.value });
                    const res = await fetch(`/api/congregations/similar?${query}`);
                    const labels = res.ok ? await res.json() : [];
                    if (mine === asked) showSimilar(labels);
                } catch { /* only a hint */ }
            }, 300);
        }

        open.addEventListener("click", () => {
            const show = box.classList.contains("d-none");
            toggle(show);
            if (show) name.focus();
        });
        [name, state].forEach((input) => input.addEventListener("input", () => {
            chooseTyped();
            askSimilar();
        }));
    });
})();
