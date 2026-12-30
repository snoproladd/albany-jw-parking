/**
 * @fileoverview schedulerTour.js
 * Shepherd.js mini-tour for the Scheduler page (/oversight/tools/scheduler).
 *
 * @module schedulerTour
 */

import {
  createTour,
  navButtons,
  startButtons,
  finishButtons,
  registerTour,
} from "./tourBase.js";

/**
 * Builds the Scheduler tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildSchedulerTour() {
  const tour = createTour();
  const dayLoaded =
    document.getElementById("daySchedule") &&
    !document.getElementById("daySchedule").classList.contains("d-none");

  const steps = [];

  steps.push({
    id: "sc-welcome",
    title: "Scheduler",
    text: "The Scheduler is where you assign volunteers to shifts. Volunteers from the pool on the left get dragged into shift slots on the right. Start by picking a convention day.",
    buttons: null,
  });

  // 3.18.0: shared year picker (only when there is more than one year).
  if (document.getElementById("pageYearPicker")) {
    steps.push({
      id: "sch-year",
      title: "Convention year",
      text: "Pick an earlier convention year to see its schedule as it was. The pool then shows who was active that year, with that year's crews and positions; nothing can be dragged, changed or published.",
      attachTo: { element: "#pageYearPicker", on: "bottom" },
      buttons: null,
    });
  }

  steps.push({
    id: "sc-day",
    title: "Select a convention day",
    text: "Choose a day here to load its shift grid. Only schedulable days appear in this list — if a day is missing, check that it's marked schedulable in Timelines.",
    attachTo: { element: "#dayPicker", on: "bottom" },
    buttons: null,
  });

  steps.push({
    id: "sc-search",
    title: "Search volunteers",
    text: "Type a name here to narrow the volunteer pool. Useful when you're looking for a specific person rather than scrolling the full list.",
    attachTo: { element: "#vol-search", on: "right" },
    buttons: null,
  });

  steps.push({
    id: "sc-filters",
    title: "Filter the pool",
    text: "Filter volunteers by position, crew (or <strong>No crew</strong>), or how many times they've already been used today. Sorting by <strong>Usage (least first)</strong> is handy for spreading the load evenly. Click <strong>Filters and sort</strong> to hide or show them; a badge says how many filters are on.",
    attachTo: { element: "#volFiltersToggle", on: "right" },
    buttons: null,
  });

  steps.push({
    id: "sc-pool",
    title: "Volunteer pool",
    text: "Active volunteers appear here as pills showing their name and a badge, in the crew's colour, for each crew they're on. <strong>Drag a pill into any shift slot</strong> on the right to assign them — the pill stays in the pool so you can assign the same person to multiple non-overlapping shifts. An amber <strong>N×</strong> badge tracks how many slots they hold. If your department's Scheduling needs an Enhanced account, people with a Standard account are greyed out with a <strong>NO PASSWORD</strong> badge and can't be placed until they set one — the home page's <strong>Accounts to upgrade</strong> card can send them a link.",
    attachTo: { element: "#name-pool", on: "right" },
    buttons: null,
  });

  // Role names on today's grid (3.4.0), so the text uses this department's
  // words: lead and assistant roles, e.g. "Keyman, Keyman Asst".
  const roleNames = [
    ...new Set(
      [...document.querySelectorAll(".dz-tier-lead[data-role-name], .dz-tier-assistant[data-role-name]")]
        .map((el) => el.dataset.roleName)
        .filter(Boolean),
    ),
  ];
  const leadWords = roleNames.length
    ? roleNames.map((n) => `<strong>${n.replace(/[&<>"]/g, "")}</strong>`).join(", ")
    : "lead and assistant";

  steps.push({
    id: "sc-drop-behavior",
    title: "Smart drop behavior",
    text: `Drops are smart. If you drop a pill on an <strong>occupied slot</strong>, it goes to the next empty slot of the same role. If the person isn't on that shift's crew, the crew box offers <strong>Return to Pool</strong> — or, if you can assign crews, <strong>Add them to the crew</strong>. If the slot's role needs a permission or position they don't have (for example ${leadWords} slots), the role box offers <strong>Return to Pool</strong>, a <strong>lower slot</strong> they can take, or — if you can assign positions — <strong>Give them a position</strong> that can. If the shift overlaps an existing assignment or blackout window, a conflict box lets you override or cancel. Right-click a placed pill to <strong>move it to another role</strong> or <strong>set a duty</strong>.`,
    buttons: null,
  });

  steps.push({
    id: "sc-grid",
    title: "The shift grid",
    text: dayLoaded
      ? `Shifts are organized by department and session. Each location's slots are grouped by role, leaders first (${leadWords}, marked with their short label). Other slots are color-coded: <strong>pink</strong> = required, <strong>blue</strong> = ideal, <strong>grey</strong> = extra. Hover a slot to see its role and what it needs. Short shifts show a gradient fade — <strong>hover for about a second</strong> to expand and see all slots.`
      : "Once you select a day, shifts appear here organized by department and session. Drop zones are color-coded by urgency. Short shifts expand on hover to reveal all their slots.",
    attachTo: {
      element: dayLoaded ? "#daySchedule" : "#schedulerEmpty",
      on: "left",
    },
    buttons: null,
  });

  if (dayLoaded) {
    const undoBtn = document.getElementById("schedUndoBtn");
    if (undoBtn) {
      steps.push({
        id: "sc-undo-redo",
        title: "Undo and redo",
        text: "Every assignment and unassignment can be reversed. Click <strong>Undo</strong> (or <kbd>Ctrl+Z</kbd>) to step back. Click <strong>Redo</strong> (or <kbd>Ctrl+Y</kbd>) to re-apply. History clears when you switch days.",
        attachTo: { element: "#schedUndoBtn", on: "bottom" },
        buttons: null,
      });
    }

    const deptToggles = document.querySelector(".sched-dept-toggles");
    if (deptToggles) {
      steps.push({
        id: "sc-dept-toggles",
        title: "Department columns",
        text: "Click a department pill to <strong>hide</strong> that column — useful for focusing on one area. <strong>Drag</strong> a pill onto another to swap their column order. Hidden departments show a ⦸ indicator so you can bring them back.",
        attachTo: { element: ".sched-dept-toggles", on: "bottom" },
        buttons: null,
      });
    }
  }

  // Back-to-back shifts (3.12.0): attach to the banner count when the day has any.
  const chainSummary = dayLoaded ? document.querySelector(".sched-chain-nav") : null;
  steps.push({
    id: "sc-back-to-back",
    title: "Back-to-back shifts",
    text: "A pill with a <strong>running figure</strong> means that person goes straight on to (or comes straight from) a shift at another location or crew, within the back-to-back gap set in Department Settings. An <strong>hourglass</strong> means a long stretch: back-to-back shifts running past the crew's limit (Crews form). A faint <strong>link</strong> means they simply stay on at the same location. Hover a badge for the details. Dropping someone into a back-to-back shift shows a short note but never blocks the drop" +
      (chainSummary ? ". The count here steps through the people affected today, one per click (‹ › to go back and forth), and spotlights their shifts." : "."),
    ...(chainSummary ? { attachTo: { element: ".sched-chain-nav", on: "bottom" } } : {}),
    buttons: null,
  });

  steps.push({
    id: "sc-multi-select",
    title: "Several people at once",
    text: "<strong>Ctrl+click</strong> (Cmd on a Mac) names to pick several people, <strong>Shift+click</strong> for a range, or turn on <strong>Select</strong> here and click names. Drag any one of them and the whole group goes: they fill the empty seats of that role first (you choose who takes lead or assistant seats when there are more people than seats), then the location's other seats. Each person still gets the usual checks, with <strong>Do the same for the next…</strong> to answer once. Right-click a picked name to return them all to the pool, highlight them, copy their names, write to them in Campaign Center (<strong>Message these people</strong>, if you can send campaigns), send their schedules or add them to a crew. <strong>Undo</strong> takes back the whole group in one step.",
    attachTo: { element: "#schedSelectBar", on: "right" },
    buttons: null,
  });

  steps.push({
    id: "sc-context-menu",
    title: "Right-click for more",
    text: "<strong>Right-click any pill</strong> for a context menu with quick actions: remove from slot, view the volunteer's profile, see all their assignments for the day, highlight them on the grid, manage blackout windows, or copy their name.",
    buttons: null,
  });

  steps.push({
    id: "sc-report",
    title: "Check your coverage",
    text: "When you're done assigning, click the <strong>Report</strong> button in the day banner to see a printable summary of every shift — filled counts, gaps, and volunteer lists by department. <strong>Publish</strong>, beside it, sends the schedule to volunteers (it shows a lock if you don't have permission to publish).",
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
 * Attaches the tour trigger to #tourTriggerBtn on the Scheduler page.
 *
 * @returns {void}
 */
export function initSchedulerTour() {
  const btn = document.getElementById("tourTriggerBtn");
  if (!btn) return;

  btn.addEventListener("click", () => {
    buildSchedulerTour().start();
  });
  registerTour("scheduler", buildSchedulerTour);
}

initSchedulerTour();
