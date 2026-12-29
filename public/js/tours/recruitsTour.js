/**
 * @fileoverview recruitsTour.js
 * Shepherd.js tour for the Recruits page (/oversight/tools/recruits, 3.21.0):
 * the step bar, the department's lists (approve, confirm, remove for the
 * year, re-invite), the sign-up link and the Decently buttons, Volunteer
 * Services' card, and the Decently history. Each step appears only when its
 * part of the page is there (public/js/recruits.js draws the lists).
 *
 * @module recruitsTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";

/**
 * The accordion item (header and list) of one Recruits list.
 *
 * @param {string} key  The list's key, e.g. "d-step1".
 * @returns {HTMLElement|null}
 */
function listItem(key) {
    return /** @type {HTMLElement|null} */ (document.getElementById(`rc-acc-${key}`)?.closest(".accordion-item") || null);
}

/**
 * Builds and returns the Recruits tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildRecruitsTour() {
    const tour = createTour();

    const deptBar = document.querySelector("#rcDepartment .rc-steps");
    const step1 = listItem("d-step1");
    const step5 = listItem("d-step5");
    const confirmed = listItem("d-confirmed");
    const declined = listItem("d-declined");
    const copyJoin = document.getElementById("rcCopyJoin");
    const exportLink = document.querySelector('#rcDepartment a[href="/oversight/tools/decently-export"]');
    const convention = document.getElementById("rcConvention");
    const history = document.getElementById("rcHistory");

    const steps = [];

    steps.push({
        id: "rc-welcome",
        title: "Recruits",
        text: "This year's requests to serve. Everyone who wants to serve asks your department, and a request moves through five steps: <strong>1</strong> you review it, <strong>2–4</strong> Volunteer Services and the volunteer's congregation approve it (through the Decently app), <strong>5</strong> you confirm it. Nobody is active for the year until you confirm them. The page reloads after every change, so the lists always match what is saved.",
        attachTo: { element: "#recruitsTitle", on: "bottom" },
    });

    if (deptBar) {
        steps.push({
            id: "rc-steps",
            title: "The step bar",
            text: "One chip per step with how many people are there. A <strong>highlighted</strong> chip is waiting on you; a <strong>lock</strong> means the step belongs to someone else (hover to see whose). The second line lists the side lists that have someone in them. Click a chip to open its list.",
            attachTo: { element: deptBar, on: "bottom" },
        });
    }

    const uncheckedOnly = document.getElementById("rcUncheckedOnly");
    if (uncheckedOnly) {
        steps.push({
            id: "rc-unchecked",
            title: "Details not checked",
            text: "Everyone confirms their details once a year at their first sign-in. A <strong>Not checked</strong> flag means what you see may be from last year. Tick this to see only those people. A <strong>Congregation not on the list</strong> flag means Decently wouldn't recognize it: correct it on Edit Volunteer.",
            attachTo: { element: uncheckedOnly.parentElement, on: "bottom" },
        });
    }

    if (step1) {
        steps.push({
            id: "rc-step1",
            title: "Step 1 · Your review",
            text: "People who asked to serve. <strong>Approve</strong> sends them on to Volunteer Services with your next Decently export; <strong>Decline</strong> closes the request until you re-invite them. <strong>Approve all</strong> takes two clicks.",
            attachTo: { element: step1, on: "top" },
        });
    }

    if (step5) {
        steps.push({
            id: "rc-step5",
            title: "Step 5 · Ready to confirm",
            text: "Approved by Volunteer Services and the congregation. <strong>Confirm</strong> makes them active for the year, so they can be scheduled. Someone who answered <strong>Maybe</strong> can't be confirmed until they answer Yes.",
            attachTo: { element: step5, on: "top" },
        });
    }

    if (confirmed) {
        steps.push({
            id: "rc-confirmed",
            title: "Confirmed",
            text: "This year's roster. <strong>Remove for the year</strong> (two clicks) makes someone inactive and moves them to <strong>Declined by you</strong>; shifts they already hold stay until you change them in the Scheduler.",
            attachTo: { element: confirmed, on: "top" },
        });
    }

    if (declined) {
        steps.push({
            id: "rc-declined",
            title: "Declined by you",
            text: "People you declined or removed. <strong>Re-invite</strong> puts their request back at step 1.",
            attachTo: { element: declined, on: "top" },
        });
    }

    if (copyJoin) {
        steps.push({
            id: "rc-join",
            title: "Your sign-up link",
            text: "Copies your department's sign-up link. Anyone who signs up with it asks your department, and appears at step 1.",
            attachTo: { element: copyJoin, on: "bottom" },
        });
    }

    if (exportLink) {
        steps.push({
            id: "rc-decently",
            title: "Decently export and import",
            text: "<strong>Export for Decently</strong> collects the requests you approved and moves them to step 3 when you download the file. <strong>Import Decently file</strong> reads the file that comes back: the people in it move to step 5, the ones missing from it to <strong>Not approved by the congregation</strong>.",
            attachTo: { element: exportLink, on: "bottom" },
        });
    }

    if (convention) {
        steps.push({
            id: "rc-convention",
            title: "Volunteer Services",
            text: "Every department's requests waiting on the convention, one row per person. <strong>Approve</strong> or <strong>Decline</strong> opens a list of the departments that asked when there is more than one. At step 4, approving someone who doesn't meet the requirements takes a second click.",
            attachTo: { element: convention, on: "top" },
        });
    }

    if (history) {
        steps.push({
            id: "rc-history",
            title: "Decently history",
            text: "Every export and import, by year. Open a run to see its people, download them as a CSV, or <strong>Download original</strong> for the file as it was sent or uploaded. <strong>Compare</strong> lines an export up with an import to see who came back.",
            attachTo: { element: history, on: "top" },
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
 * Attaches the tour to #tourTriggerBtn on the Recruits page and registers
 * the first-visit prompt.
 *
 * @returns {void}
 */
export function initRecruitsTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildRecruitsTour().start());
    registerTour("recruits", buildRecruitsTour);
}

initRecruitsTour();
