/**
 * @file public/js/yearPicker.js
 * @description Shared convention-year picker (3.18.0), rendered by
 * views/partials/yearPicker.ejs on every page that can show a past year.
 *
 * Picking a year reloads the same page with `?year=<year>`; picking the
 * active year removes `year` so the page goes back to its normal address.
 * Other query parameters are kept, except `dayId` (a day belongs to one
 * year) and `batchId` (a campaign belongs to one year).
 *
 * Page scripts that need the year being shown read it from
 * `#pageYear[data-year]` (see pageYear() below, exposed as
 * `window.PageYear.get()`).
 */

(() => {
    "use strict";

    /** Query parameters that point into one year and are dropped on a change. */
    const YEAR_BOUND_PARAMS = ["dayId", "batchId"];

    /**
     * The year the page shows, from #pageYear (0 when the partial is missing).
     *
     * @returns {number}
     */
    function pageYear() {
        const el = document.getElementById("pageYear");
        const n = Number(el?.dataset.year);
        return Number.isInteger(n) ? n : 0;
    }

    window.PageYear = Object.freeze({ get: pageYear });

    /**
     * Reload the page for the picked year.
     *
     * @param {HTMLSelectElement} select
     * @returns {void}
     */
    function goToYear(select) {
        const wrapper = document.getElementById("pageYear");
        const activeYear = Number(wrapper?.dataset.activeYear);
        const picked = Number(select.value);
        if (!Number.isInteger(picked)) return;

        const url = new URL(window.location.href);
        if (picked === activeYear) url.searchParams.delete("year");
        else url.searchParams.set("year", String(picked));
        for (const p of YEAR_BOUND_PARAMS) url.searchParams.delete(p);
        url.hash = "";
        window.location.assign(url.toString());
    }

    /**
     * Wire the picker once the DOM is ready.
     *
     * @returns {void}
     */
    function init() {
        const select = document.getElementById("pageYearPicker");
        if (!(select instanceof HTMLSelectElement)) return;
        select.addEventListener("change", () => goToYear(select));
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
