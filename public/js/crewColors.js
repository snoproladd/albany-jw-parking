/**
 * @file public/js/crewColors.js
 * @description Crew colours (3.2.1): copies each element's data-crew-color
 * into the --crew-color custom property that styles.css uses for crew chips
 * (views/partials/crewChips.ejs). Colours come from the department's crew
 * setup, so nothing is hard-coded and no inline style is written in markup.
 */

(() => {
    "use strict";

    /**
     * Apply data-crew-color as --crew-color on every element that has it.
     *
     * @returns {void}
     */
    function applyCrewColors() {
        document.querySelectorAll("[data-crew-color]").forEach((el) => {
            const color = el.getAttribute("data-crew-color");
            if (color) el.style.setProperty("--crew-color", color);
        });
    }

    applyCrewColors();
})();
