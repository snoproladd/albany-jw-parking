/**
 * @fileoverview todosTour.js
 * Shepherd.js tour for the To-Do List (/oversight/tools/todos, 3.34.0). Each
 * step appears only when its part of the page is there: a past year has no
 * forms, and last year's items show only when some are left.
 *
 * @module todosTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";

/**
 * Builds and returns the To-Do List tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildTodosTour() {
    const tour = createTour();
    const steps = [{
        id: "td-welcome",
        title: "To-Do List",
        text: "What your department's oversight has to do this year. Everyone in oversight sees the same list, so nothing depends on one person's notes.",
        attachTo: { element: "#todosTitle", on: "bottom" },
    }];
    if (document.getElementById("tdAdd")) {
        steps.push({
            id: "td-add",
            title: "Adding something",
            text: "Type it and press <strong>Add</strong>. <strong>Details…</strong> lets you set a due date, say who is on it, and tick <strong>Do this every year</strong> so it is offered again next year.",
            attachTo: { element: "#tdAdd", on: "bottom" },
        });
    }
    const left = document.getElementById("tdLeftOver");
    if (left && !left.hidden) {
        steps.push({
            id: "td-left",
            title: "From last year",
            text: "What was left open last year, and what is done every year. Bring in what still matters, or make it a lesson. Nothing comes over by itself.",
            attachTo: { element: left, on: "bottom" },
        });
    }
    steps.push({
        id: "td-list",
        title: "The list",
        text: "What is due soonest comes first. Tick the box when something is done; untick it to open it again. Click a title for its details and notes. <strong>Mine</strong> shows what is assigned to you.",
        attachTo: { element: "#tdFilters", on: "bottom" },
    }, {
        id: "td-finish",
        title: "For next year",
        text: "Open an item and choose <strong>To Lessons Learned</strong> to start a lesson from it, with its notes filled in. The item stays on this list until you mark it done. The next few items also show on your dashboard.",
    });

    steps.forEach((step, i) => {
        const buttons = i === 0 ? startButtons(tour) : i === steps.length - 1 ? finishButtons(tour) : navButtons(tour);
        tour.addStep({ ...step, buttons });
    });
    return tour;
}

/**
 * Attaches the tour to #tourTriggerBtn.
 *
 * @returns {void}
 */
function initTodosTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildTodosTour().start());
    registerTour("todos", buildTodosTour);
}

initTodosTour();
