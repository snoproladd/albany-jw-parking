/**
 * @fileoverview oversightToolsTour.js
 * Shepherd.js tour for the Tools hub (/oversight/tools).
 * Walks overseers through the layout, sidebar navigation, and tool card sections.
 *
 * @module oversightToolsTour
 */

import {
  createTour,
  navButtons,
  startButtons,
  finishButtons,
  registerTour,
} from "./tourBase.js";

/**
 * Builds and returns the Tools hub tour.
 *
 * @returns {Shepherd.Tour}
 */
function buildOversightToolsTour() {
    const tour = createTour();

    const steps = [];

    steps.push({
        id: 'ot-welcome',
        title: 'Tools',
        text: 'Every tool you can use, grouped by what it is for: recruiting, volunteers, scheduling, messages, convention days, signs, reports, your department and the whole convention. What you see depends on your positions and permissions.',
        buttons: null,
    });

    /**
     * Whether a part of the page can be seen now (some are for one screen size).
     *
     * @param {string} selector
     * @returns {boolean}
     */
    const visible = (selector) => !!document.querySelector(selector)?.getClientRects().length;

    if (visible('#otSearch')) {
        steps.push({
            id: 'ot-search',
            title: 'Find a tool',
            text: 'Type part of a name or what you want to do. Your own words are fine: <em>texting</em> finds the messages and alerts, <em>cars</em> finds the Parking Counter, and small misspellings still work.',
            attachTo: { element: '#otSearch', on: 'bottom' },
            buttons: null,
        });
    }

    if (visible('.ot-sidebar')) {
        steps.push({
            id: 'ot-sidebar',
            title: 'The sidebar',
            text: 'Click a group to go to it and see its tools, then click a tool to open it.',
            attachTo: { element: '.ot-sidebar', on: 'right' },
            buttons: null,
        });
    }

    if (visible('#otMobileNav')) {
        steps.push({
            id: 'ot-mobile-nav',
            title: 'Jump to a group',
            text: 'Choose a group to go straight to it.',
            attachTo: { element: '#otMobileNav', on: 'bottom' },
            buttons: null,
        });
    }

    if (visible('.admin-tool-card')) {
        steps.push({
            id: 'ot-tool-card',
            title: 'Tool cards',
            text: 'Each card says what a tool does, and <strong>Open</strong> takes you to it. The icons of a group share a color.',
            attachTo: { element: '.admin-tool-card', on: 'bottom' },
            buttons: null,
        });
    }

    if (visible('#oversightDropdown')) {
        steps.push({
            id: 'ot-menu',
            title: 'The Tools menu',
            text: 'The same groups and tools are here on every page. The menu opens at the group you\'re in, with the current tool marked.',
            attachTo: { element: '#oversightDropdown', on: 'bottom' },
            buttons: null,
        });
    }

    // 3.15.0: Recruits.
    if (document.getElementById('otRecruitsBadge')) {
        steps.push({
            id: 'ot-recruits',
            title: 'Recruits',
            text: 'Each year everyone who wants to serve asks your department, and nobody is active until you <strong>confirm</strong> them. Open Recruits to approve who asked, confirm who comes back approved, and copy your sign-up link. The Decently export and import are beside it. The number shows how many are waiting on you.',
            attachTo: { element: document.getElementById('otRecruitsBadge').closest('.admin-tool-card'), on: 'right' },
            buttons: null,
        });
    }

    steps.push({
        id: 'ot-finish',
        title: 'You\'re all set',
        text: 'Each tool has its own guided tour — look for the <strong>Take a tour</strong> button in the top-right corner of any page to walk through it step by step.',
        buttons: null,
    });

    steps.forEach((step, i) => {
        const isFirst = i === 0;
        const isLast  = i === steps.length - 1;
        step.buttons = isFirst ? startButtons(tour) : isLast ? finishButtons(tour) : navButtons(tour);
        tour.addStep(step);
    });

    return tour;
}

/**
 * Attaches the tour to #tourTriggerBtn on the Tools hub.
 *
 * @returns {void}
 */
export function initOversightToolsTour() {
    const btn = document.getElementById('tourTriggerBtn');
    if (!btn) return;
    btn.addEventListener('click', () => buildOversightToolsTour().start());
    registerTour("oversightTools", buildOversightToolsTour);
}

initOversightToolsTour();
