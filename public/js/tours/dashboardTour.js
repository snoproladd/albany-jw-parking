/**
 * @fileoverview dashboardTour.js
 * Shepherd.js tour for the signed-in home page (/, 3.27.0). Steps for parts
 * only some people have appear when that part is on the page.
 *
 * @module dashboardTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";

/**
 * Builds and returns the dashboard tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildDashboardTour() {
    const tour = createTour();
    const shifts = document.getElementById("dbShiftsBody")?.closest(".card");

    const steps = [
        {
            id: "db-welcome",
            title: "Your Dashboard",
            text: "What you need day to day: your shifts and, if you help with oversight, what is waiting on you. Everything else is in the menu at the top.",
        },
        {
            id: "db-ask",
            title: "What would you like to do?",
            text: "Type it in your own words. Pages that fit appear as you type. <strong>Ask</strong> looks further with AI and, if you have tools, adds the steps from the guide. It only offers what you can open, and it never changes anything. Please leave out people's names.",
            attachTo: { element: "#dbAsk", on: "bottom" },
        },
        {
            id: "db-news",
            title: "Site updates",
            text: "Appears after an update that changes something for you. <strong>See What's New</strong> explains it; <strong>What's New</strong> at the bottom of every page brings you back to it.",
            attachTo: { element: "#dbNews", on: "bottom" },
        },
        {
            id: "db-decently",
            title: "Volunteers waiting on you",
            text: "Shows when someone new has asked to serve, or people you approved are ready to send to Decently. <strong>Review</strong> opens Recruits and <strong>Export</strong> makes the Decently file. People whose congregation isn't on the list are counted apart, because Decently uses the same list. It goes away when nothing is waiting.",
            attachTo: { element: "#dbDecentlyToDo", on: "bottom" },
        },
        {
            id: "db-shifts",
            title: "Your shifts",
            text: "The day's shifts, with who leads them and who is before and after you. Use the arrows to change the day.",
            attachTo: { element: shifts, on: "top" },
        },
        {
            id: "db-todos",
            title: "To-Do List",
            text: "What your department's oversight still has to do: how many items are open, overdue and yours, and the next three. <strong>Open</strong> takes you to the whole list.",
            attachTo: { element: "#dbTodosCard", on: "top" },
        },
        {
            id: "db-accounts",
            title: "Accounts to finish",
            text: "People who still have to finish their account before they can be scheduled.",
            attachTo: { element: "#dbAccountsCard", on: "top" },
        },
        {
            id: "db-tour",
            title: "Tours",
            text: "Most pages have a tour. This button starts it whenever you need it.",
            attachTo: { element: "#tourTriggerBtn", on: "bottom" },
        },
    ].filter(({ attachTo }) => {
        if (!attachTo) return true;
        const el = typeof attachTo.element === "string" ? document.querySelector(attachTo.element) : attachTo.element;
        return !!el && el.getClientRects().length > 0;
    });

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
 * Attaches the tour to #tourTriggerBtn on the dashboard.
 *
 * @returns {void}
 */
export function initDashboardTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildDashboardTour().start());
    registerTour("dashboard", buildDashboardTour);
}

initDashboardTour();
