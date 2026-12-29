/**
 * @fileoverview checkDetailsTour.js
 * Shepherd.js tour for the yearly details check (/check-details, 3.27.0).
 * No first-visit prompt: people are sent to this page, and it is short.
 *
 * @module checkDetailsTour
 */

import { createTour, navButtons, startButtons, finishButtons } from "./tourBase.js";
import { bt } from "../brand.js";

/**
 * Builds and returns the tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildCheckDetailsTour() {
    const tour = createTour();
    const steps = [
        {
            id: "cd-welcome",
            title: "Check your details",
            text: "Once a year everyone confirms that these are still right. Departments choose people from them, and we use them to reach you.",
        },
        ...(document.getElementById("cdCongregation") ? [{
            id: "cd-congregation",
            title: bt("Your congregation"),
            text: bt("Choose your congregation before you confirm. If you're visiting from one that isn't assigned here, use <strong>Change Something</strong>."),
            attachTo: { element: 'label[for="cdCongregation"]', on: "top" },
        }] : []),
        {
            id: "cd-change",
            title: "Something's different?",
            text: "This opens My Account. Change what you need and click <strong>Finalize Changes</strong>, then come back here to confirm.",
            attachTo: { element: 'main a[href="/my-account"]', on: "top" },
        },
        {
            id: "cd-confirm",
            title: "All right as it is?",
            text: "One click, and you go on to the page you were opening. You won't be asked again this year.",
            attachTo: { element: 'main button[type="submit"]', on: "top" },
        },
    ];
    steps.forEach((step, i) => {
        tour.addStep({
            ...step,
            buttons: i === 0
                ? startButtons(tour)
                : i === steps.length - 1
                    ? finishButtons(tour)
                    : navButtons(tour),
        });
    });
    return tour;
}

document.getElementById("tourTriggerBtn")?.addEventListener("click", () => buildCheckDetailsTour().start());
