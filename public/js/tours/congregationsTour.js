/**
 * @fileoverview congregationsTour.js
 * Shepherd.js tour for the Congregations page
 * (/oversight/tools/congregations, 3.26.0).
 *
 * @module congregationsTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";
import { bt } from "../brand.js";

/**
 * Builds and returns the Congregations tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildCongregationsTour() {
    const tour = createTour();

    const steps = [
        {
            id: "cg-welcome",
            title: bt("Congregations"),
            text: bt("The congregations attending. Volunteers choose from this list when they sign up or edit their account. Only convention admins can change it."),
        },
        ...(document.getElementById("cgPending") ? [{
            id: "cg-pending",
            title: "This year's list",
            text: bt("Each convention year starts a new list. Until it's ready, volunteers choose from every one the site knows, or type theirs. Upload the new list, bring back last year's, or add them one by one and click <strong>The List Is Ready</strong>."),
            attachTo: { element: "#cgPending", on: "bottom" },
        }] : []),
        {
            id: "cg-add",
            title: "Add one",
            text: "Type the name and state. The state can be written out or as two letters.",
            attachTo: { element: "#cgAddForm", on: "bottom" },
        },
        {
            id: "cg-upload",
            title: "Upload a CSV",
            text: "Choose a file and you'll see what is new, what is already there and which rows have a problem. Nothing is saved until you click <strong>Save These Changes</strong>. An upload never renames or deletes.",
            attachTo: { element: "#cgFile", on: "bottom" },
        },
        {
            id: "cg-download",
            title: "Download",
            text: "The whole list, in the same layout an upload reads. Handy for making many changes in a spreadsheet.",
            attachTo: { element: "#cgDownload", on: "left" },
        },
        ...(document.getElementById("cgUnmatched") ? [{
            id: "cg-unmatched",
            title: "Volunteers not matched",
            text: bt("People whose congregation isn't one of those attending, often a different spelling. They're left out of the Decently export and asked to choose again at their next sign-in. <strong>Change</strong> corrects it on their records, or add theirs to the list."),
            attachTo: { element: "#cgUnmatched", on: "top" },
        }] : []),
        ...(document.getElementById("cgNewList") ? [{
            id: "cg-new-list",
            title: "Start a new list",
            text: "Marks every one not attending until the new list is in. Nothing is deleted, and last year's can be brought back. Starting a new convention year does this for you.",
            attachTo: { element: "#cgNewList", on: "left" },
        }] : []),
        {
            id: "cg-list",
            title: "The list",
            text: "Turn <strong>Attending</strong> off to stop offering one; volunteers who have it keep it. <strong>Edit</strong> corrects a name on the volunteers' records too. The volunteer counts show <strong>this year's</strong> people, those who confirmed their details, asked to serve or are active, beside everyone on file. <strong>Delete</strong> works only when no volunteer has it.",
            attachTo: { element: "#cgTable", on: "top" },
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

/**
 * Attaches the tour to #tourTriggerBtn on the Congregations page.
 *
 * @returns {void}
 */
export function initCongregationsTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildCongregationsTour().start());
    registerTour("congregations", buildCongregationsTour);
}

initCongregationsTour();
