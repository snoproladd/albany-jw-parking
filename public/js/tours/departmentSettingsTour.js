/**
 * @fileoverview departmentSettingsTour.js
 * Shepherd.js mini-tour for Department Settings (3.16.1): the tabs, then
 * the Crews tab (moved from the Crews page's tour in timelinesTour.js) and
 * the Roles tab. Tabs and boxes are opened during the tour so every field
 * can be seen. 3.21.0: the Department, Setup and Messaging tabs, Not
 * needed and drag ordering of roles, and how a role's own standards work.
 *
 * @module departmentSettingsTour
 */

import {
    createTour,
    navButtons,
    startButtons,
    finishButtons,
    registerTour,
} from "./tourBase.js";

/**
 * Show a Department Settings tab and wait until it is shown.
 *
 * @param {string} tabId  The tab button's id, e.g. "deptTabCrews".
 * @returns {Promise<void>}
 */
function showTab(tabId) {
    return new Promise((resolve) => {
        const btn = document.getElementById(tabId);
        if (!btn || !window.bootstrap?.Tab) { resolve(); return; }
        if (btn.classList.contains("active")) { resolve(); return; }
        btn.addEventListener("shown.bs.tab", () => resolve(), { once: true });
        window.bootstrap.Tab.getOrCreateInstance(btn).show();
    });
}

/**
 * Click a button that opens a modal and wait for it to be shown.
 *
 * @param {string} btnSelector
 * @param {string} modalId
 * @returns {Promise<void>}
 */
function clickToOpenModal(btnSelector, modalId) {
    return new Promise((resolve) => {
        const btn = /** @type {HTMLElement|null} */ (document.querySelector(btnSelector));
        const modal = document.getElementById(modalId);
        if (!btn || !modal) { resolve(); return; }
        if (modal.classList.contains("show")) { resolve(); return; }
        modal.addEventListener("shown.bs.modal", () => {
            modal.classList.add("tour-preview");
            resolve();
        }, { once: true });
        btn.click();
    });
}

/**
 * Close a modal if it is open.
 *
 * @param {string} modalId
 * @returns {void}
 */
function closeTourModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal?.classList.contains("show")) {
        modal.classList.remove("tour-preview");
        window.bootstrap?.Modal.getInstance(modal)?.hide();
    }
}

/**
 * Build the Department Settings tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildDepartmentSettingsTour() {
    const tour = createTour();
    const hasCrews = !!document.querySelector("#deptPaneCrews table");

    tour.addStep({
        id: "ds-welcome",
        title: "Department Settings",
        text: "Everything about your department in one place: its name and icon, its setup at a glance, its <strong>crews</strong>, their <strong>roles</strong> and who may serve in them, and its messages.",
        attachTo: { element: "#deptTabs", on: "bottom" },
        buttons: startButtons(tour),
    });

    tour.addStep({
        id: "ds-department",
        title: "Department",
        text: "Your department's <strong>name</strong>, <strong>icon</strong> (shown in the site header for everyone in the department) and <strong>description</strong>. <strong>Save department</strong> keeps them.",
        attachTo: { element: "#deptBasicsForm", on: "top" },
        beforeShowPromise() { return showTab("deptTabDepartment"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-setup",
        title: "Setup",
        text: "Your department's setup at a glance: a card for each setup page you can open, with how much is in it — a quick way to see what still needs doing.",
        attachTo: { element: "#deptPaneSetup", on: "top" },
        beforeShowPromise() { return showTab("deptTabSetup"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-crews-add",
        title: "Crews — the first step",
        text: "Crews are what every shift belongs to — each one is a column in the Scheduler, and people are put on crews on Crew Assignments. Their colour shows on every shift, badge and chip. <strong>Add Crew</strong> opens the form; click <strong>Next</strong> and the tour opens it for you.",
        attachTo: { element: "#etAddBtn", on: "bottom" },
        beforeShowPromise() { return showTab("deptTabCrews"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-crews-form",
        title: "Crew form",
        text: "A new crew needs a <strong>Machine Key</strong> (fixed once saved) and a <strong>Display Name</strong>. Add a <strong>Short Label</strong> for badges, an <strong>Icon</strong>, a <strong>Color</strong> and a <strong>Sort Order</strong>. Editing a crew adds <strong>Active</strong> (make old crews inactive rather than deleting them), <strong>Texts and schedules</strong> (meet-up point, end-of-shift reminder, neighbouring shifts' contacts) and the long-stretch limit.",
        attachTo: { element: "#etFormPanel .modal-dialog", on: "right" },
        beforeShowPromise() { return clickToOpenModal("#etAddBtn", "etFormPanel"); },
        when: { hide() { closeTourModal("etFormPanel"); } },
        buttons: navButtons(tour),
    });

    if (hasCrews) {
        tour.addStep({
            id: "ds-crews-table",
            title: "Your crews",
            text: "Each row shows the colour, icon, name, order, the crew's roles, status and schedule visibility. The pen edits a crew; the tag opens the crew's roles on the <strong>Roles</strong> tab.",
            attachTo: { element: "#deptPaneCrews table", on: "top" },
            beforeShowPromise() { return showTab("deptTabCrews"); },
            buttons: navButtons(tour),
        });
    }

    tour.addStep({
        id: "ds-roles-standards",
        title: "Department standards",
        text: "Who may serve in your department's roles, as <strong>ways in</strong>: everything in a way in must hold (brother or sister, age, assignments, stamina, standing), and a person qualifies through any one of them. <strong>Who may serve</strong> says the result in words. A way in marked <strong>No standing asked</strong> doesn't ask for one, and saving it asks you to confirm. Every role uses these unless it has its own. <strong>Save department standards</strong> lights up when there's something to save.",
        attachTo: { element: "#rsStandardsBody", on: "top" },
        beforeShowPromise() { return showTab("deptTabRoles"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-roles-crews",
        title: "Roles, crew by crew",
        text: "Open a crew to see its roles — the seats on its shifts: a name and short label, a tier (<strong>lead</strong>, <strong>assistant</strong>, <strong>member</strong>), duties, and optionally what it <strong>needs</strong> (a permission or a position). <strong>Edit</strong> a role to change it and its standards; turn <strong>Use department standards</strong> off to give it its own — its own ways in then <strong>replace</strong> the department's for that role, they don't add to them. <strong>Save role and its standards</strong> keeps both. <strong>Show retired roles</strong> lists old ones, and <strong>Delete checked</strong> removes those not used this year. Nobody is ever told by the app that they don't qualify.",
        attachTo: { element: "#rolesAccordion", on: "top" },
        beforeShowPromise() { return showTab("deptTabRoles"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-roles-order",
        title: "Order and Not needed",
        text: "Drag a role by its <strong>grip</strong> (or use the arrow keys on it) to change its order; roles move within their own tier, so leads always come before assistants and members. <strong>Department-wide roles</strong> show on every crew; switch one to <strong>Not needed</strong> on a crew that doesn't use it, and Timelines stops offering it there.",
        attachTo: { element: "#rolesAccordion", on: "top" },
        beforeShowPromise() { return showTab("deptTabRoles"); },
        buttons: navButtons(tour),
    });

    tour.addStep({
        id: "ds-messaging",
        title: "Messaging",
        text: "The wording of your department's texts and page notes — the 15-minute and end-of-shift reminders, the Scheduler's callouts, the recruitment check in Campaign Center and more. Each shows the text in use with a preview; <strong>Reset</strong> goes back to the built-in wording. A crew can have its own wording on <strong>Crew Messages</strong>. <strong>Scheduling</strong> holds the back-to-back gap and whether the Scheduler needs an Enhanced account.",
        attachTo: { element: "#deptPaneMessaging", on: "top" },
        beforeShowPromise() { return showTab("deptTabMessaging"); },
        buttons: finishButtons(tour),
    });

    return tour;
}

/**
 * Wire the page's Tour button and the first-visit prompt.
 *
 * @returns {void}
 */
export function initDepartmentSettingsTour() {
    const btn = document.getElementById("tourTriggerBtn");
    if (!btn) return;
    btn.addEventListener("click", () => buildDepartmentSettingsTour().start());
    registerTour("departmentSettings", buildDepartmentSettingsTour);
}

initDepartmentSettingsTour();
