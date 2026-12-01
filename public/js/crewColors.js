/**
 * @file public/js/crewColors.js
 * @description Crew colours (3.2.1; 3.3.0 adds text colour and a shared
 * API): copies each element's data-crew-color into the --crew-color custom
 * property, and sets --crew-text to black or white — whichever reads
 * better on that colour. styles.css uses them for crew chips
 * (views/partials/crewChips.ejs), crew badges (.crew-badge) and crew dots
 * (.crew-dot). Colours come from the department's crew setup, so nothing
 * is hard-coded and no inline style is written in markup.
 *
 * Pages that draw crew elements after load call
 * window.CrewColors.apply(container) once they're in the page.
 */

(() => {
    "use strict";

    /**
     * Black or white text, whichever contrasts more with a hex colour.
     *
     * @param {string} hex "#rrggbb" or "#rgb".
     * @returns {string} "#000" or "#fff" ("#fff" when hex can't be read).
     */
    function textFor(hex) {
        let h = String(hex || "").trim().replace(/^#/, "");
        if (h.length === 3) h = h.split("").map((c) => c + c).join("");
        if (!/^[0-9a-f]{6}$/i.test(h)) return "#fff";
        /** @param {number} c 0-255 @returns {number} linear channel */
        const lin = (c) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(h.slice(i, i + 2), 16)));
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // Contrast with black (lum + .05) / .05 vs with white 1.05 / (lum + .05).
        return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? "#000" : "#fff";
    }

    /**
     * Set --crew-color and --crew-text on one element.
     *
     * @param {HTMLElement} el
     * @param {string|null|undefined} color
     * @returns {void}
     */
    function paint(el, color) {
        if (!color) return;
        el.style.setProperty("--crew-color", color);
        el.style.setProperty("--crew-text", textFor(color));
    }

    /**
     * Apply data-crew-color to every element that has it, inside `root`
     * (the root itself included).
     *
     * @param {ParentNode} [root=document]
     * @returns {void}
     */
    function apply(root = document) {
        if (root instanceof HTMLElement && root.hasAttribute("data-crew-color")) {
            paint(root, root.getAttribute("data-crew-color"));
        }
        root.querySelectorAll("[data-crew-color]").forEach((el) => {
            paint(/** @type {HTMLElement} */ (el), el.getAttribute("data-crew-color"));
        });
    }

    window.CrewColors = Object.freeze({ apply, paint, textFor });
    apply();
})();
