/**
 * @fileoverview decentlyExportTour.js
 * Shepherd.js tour for the Decently Export page (/oversight/tools/decently-export).
 * Adapts to whichever of the page's two server-rendered states is
 * currently showing: no export generated yet, or one ready to download.
 *
 * @module decentlyExportTour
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
 * Builds and returns the Decently Export tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildDecentlyExportTour() {
    const tour = createTour();

    const hasCache = !!document.getElementById("downloadExportBtn");
    // 3.21.0: request years (Recruits) work differently.
    const requestYear = document.getElementById("decentlyExportCard")?.dataset.requestYear === "1";

    const steps = [];

    steps.push({
        id: "de-welcome",
        title: "Decently Export",
        text: requestYear
            ? "Generates a CSV for Decently of the requests you approved on <strong>Recruits</strong> (step 2) that haven't been sent yet. Everyone goes through Decently again each year. The file goes to Volunteer Services; the congregation answers through the Decently app, and the file that comes back is read on <strong>Import from Decently</strong>."
            : "Generates a CSV of volunteers to send to Decently this convention year. Everyone goes through Decently again each year. A volunteer is included when their latest reply to one of this year's <strong>recruitment campaigns</strong> is Yes or Maybe, or when they have no reply and joined this year (walk-up or entered by oversight). A No, or <strong>Not approved for parking</strong>, leaves them out.",
        buttons: null,
    });

    if (document.getElementById("decentlyHeld")) {
        steps.push({
            id: "de-held",
            title: "Not in the file",
            text: bt("Decently uses the same congregation list, so people whose congregation isn't on it are left out. Click a name to correct it, then generate again. <strong>Include Them Anyway</strong> puts them in as they are."),
            attachTo: { element: "#decentlyHeld", on: "bottom" },
            buttons: null,
        });
    }

    if (hasCache) {
        steps.push({
            id: "de-ready",
            title: "Ready to download",
            text: "An export is already generated and waiting — the count shown reflects how many volunteers are included.",
            attachTo: { element: "#downloadExportBtn", on: "bottom" },
            buttons: null,
        });

        steps.push({
            id: "de-download",
            title: "Download CSV",
            text: (requestYear
                ? "Downloading sends these requests on: they move to step 3 on Recruits, waiting on the congregation, and won't be in the next export."
                : "Downloading marks every volunteer in this export as exported in the database — they won't appear in the next export unless something about their record changes again.")
                + " The download link only works for your current session; log out before downloading and you'll need to regenerate.",
            attachTo: { element: "#downloadExportBtn", on: "bottom" },
            buttons: null,
        });

        steps.push({
            id: "de-regenerate",
            title: "Regenerate",
            text: "Re-runs the query for volunteers not yet exported, replacing the current pending list. Use this if volunteer records have changed since you last generated.",
            attachTo: { element: "#regenerateExportBtn", on: "bottom" },
            buttons: null,
        });
    } else {
        steps.push({
            id: "de-generate",
            title: "Generate Export",
            text: requestYear
                ? "Collects the requests you approved that haven't been sent yet. Nothing moves at this step — you'll see the count first and get a chance to review before actually downloading."
                : "Queries every volunteer not yet marked as exported. Nothing is marked exported at this step — you'll see the count first and get a chance to review before actually downloading.",
            attachTo: { element: "#generateExportBtn", on: "bottom" },
            buttons: null,
        });
    }

    steps.forEach((step, i) => {
        const isFirst = i === 0;
        const isLast = i === steps.length - 1;
        step.buttons = isFirst
            ? startButtons(tour)
            : isLast
                ? finishButtons(tour)
                : navButtons(tour);
        tour.addStep(step);
    });

    return tour;
}

/**
 * Attaches the tour to #tourTriggerBtn on the Decently Export page.
 *
 * @returns {void}
 */
export function initDecentlyExportTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildDecentlyExportTour().start());
    registerTour("decentlyExport", buildDecentlyExportTour);
}

initDecentlyExportTour();
