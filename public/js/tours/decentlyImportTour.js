/**
 * @fileoverview decentlyImportTour.js
 * Shepherd.js tour for the Decently Import page (/oversight/tools/decently-import).
 * Covers the upload/parse phase concretely, and describes the review and
 * apply phases narratively since they only exist after a real CSV has
 * been parsed.
 *
 * @module decentlyImportTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";

/**
 * Builds and returns the Decently Import tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildDecentlyImportTour() {
    const tour = createTour();

    const inReview = !document.getElementById("phase-review")?.classList.contains("d-none");
    // 3.21.0: request years (Recruits) work differently.
    const requestYear = document.getElementById("decentlyImportCard")?.dataset.requestYear === "1";

    const steps = [];

    steps.push({
        id: "di-welcome",
        title: "Decently Import",
        text: requestYear
            ? "Reads the CSV that came back from Decently and answers this year's requests — matching by name, email, and phone. People in the file move to step 5 on <strong>Recruits</strong>; people you sent who aren't in it are marked not approved by the congregation. Nobody is made active here: you confirm people on Recruits."
            : "Uploads an approved volunteer CSV from Decently and syncs it against this app's records — matching by name, email, and phone, then setting active/inactive status accordingly. Volunteers who replied <strong>Maybe</strong> to recruitment, or are marked <strong>Not approved for parking</strong>, are approved but kept inactive.",
        buttons: null,
    });

    steps.push({
        id: "di-upload",
        title: "Upload",
        text: "The CSV must include <strong>Name</strong>, <strong>Email</strong>, and <strong>Phone</strong> columns. Selecting a file enables the button below.",
        attachTo: { element: "#csvFileInput", on: "bottom" },
        buttons: null,
    });

    steps.push({
        id: "di-parse",
        title: "Parse & Match",
        text: "Runs the matching logic against every volunteer already in the database and moves you into the review screen — nothing is changed in the database yet at this step.",
        attachTo: { element: "#parseBtn", on: "bottom" },
        buttons: null,
    });

    if (inReview) {
        steps.push({
            id: "di-matched",
            title: "Exact Matches",
            text: requestYear
                ? "CSV rows that matched a volunteer with high confidence. Once you apply, their requests move to step 5 on Recruits, ready for you to confirm."
                : "CSV rows that matched a database volunteer with high confidence. These will be marked approved and active once you apply — except Maybes (held until they reply Yes) and anyone marked Not approved for parking.",
            attachTo: { element: "#matchedSection", on: "top" },
            buttons: null,
        });

        steps.push({
            id: "di-fuzzy",
            title: "Close Matches",
            text: "Rows that partially matched — you choose the correct volunteer from a dropdown for each one, or pick Skip to treat it as unrecognised instead.",
            attachTo: { element: "#fuzzySection", on: "top" },
            buttons: null,
        });

        steps.push({
            id: "di-inactive",
            title: "Not in CSV",
            text: requestYear
                ? "People whose requests were sent to Decently but who aren't in the file. When you apply, their requests are marked not approved by the congregation."
                : "Volunteers in the database who didn't appear anywhere in the uploaded CSV — Decently dropped them. When you apply they're marked inactive and lose their Decently approval, so a later Yes to recruitment won't reactivate them.",
            attachTo: { element: "#inactiveSection", on: "top" },
            buttons: null,
        });

        steps.push({
            id: "di-unmatched",
            title: "No DB Match Found",
            text: "CSV rows that couldn't be matched to any existing volunteer at all. After applying, you'll be offered the option to create new accounts for these.",
            attachTo: { element: "#unmatchedCsvSection", on: "top" },
            buttons: null,
        });

        steps.push({
            id: "di-apply",
            title: "Apply Import",
            text: requestYear
                ? "Commits everything above in one batch — exact and confirmed close matches move to step 5, and the people missing from the file are marked not approved. The result links to Recruits. This is the one step that actually writes to the database."
                : "Commits everything above in one batch — exact and confirmed fuzzy matches are approved and go active (held Maybes and not-approved volunteers stay inactive), and volunteers not in the CSV go inactive. The result shows how many were held. This is the one step that actually writes to the database.",
            attachTo: { element: "#applyBtn", on: "top" },
            buttons: null,
        });
    } else {
        steps.push({
            id: "di-review-concept",
            title: "The review screen",
            text: requestYear
                ? "After parsing, matches are grouped into four categories: <strong>Exact Matches</strong>, <strong>Close Matches</strong> needing your confirmation, people you sent who are <strong>Not in CSV</strong> (marked not approved), and CSV rows with <strong>No DB Match</strong>. Nothing changes until you click <strong>Apply Import</strong> at the bottom."
                : "After parsing, matches are grouped into four categories: <strong>Exact Matches</strong>, <strong>Close Matches</strong> needing your confirmation, database volunteers <strong>Not in CSV</strong> (marked inactive), and CSV rows with <strong>No DB Match</strong>. Nothing changes in the database until you click <strong>Apply Import</strong> at the bottom.",
            buttons: null,
        });
    }

    steps.push({
        id: "di-followup",
        title: "After applying",
        text: requestYear
            ? "If any CSV rows had no match, a modal offers to create accounts for them — email and phone get validated first, with invalid rows flagged. Once they're created, a second modal lets you send each new volunteer a welcome link to set their password."
            : "If any CSV rows had no match, a modal offers to create accounts for them — email and phone get validated first, with invalid rows flagged. New accounts are marked approved and active straight away. Once they're created, a second modal lets you send each new volunteer a welcome link to set their password.",
        buttons: null,
    });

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
 * Attaches the tour to #tourTriggerBtn on the Decently Import page.
 *
 * @returns {void}
 */
export function initDecentlyImportTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildDecentlyImportTour().start());
    registerTour("decentlyImport", buildDecentlyImportTour);
}

initDecentlyImportTour();
