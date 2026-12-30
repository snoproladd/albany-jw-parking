/**
 * @file schedulerFilters.js
 * @description Shows and hides the Scheduler pool's filters and sort
 * (3.36.0), to leave more room for the names. The search box always shows.
 * The button says how many filters are on, so a short pool isn't a surprise
 * when they're hidden; they keep working either way. The choice is remembered
 * in this browser.
 */

/** localStorage key: "1" when the filters are hidden. */
const HIDDEN_KEY = "scheduler:filtersHidden";

/** The filters that can narrow the pool (not the sort). */
const FILTER_IDS = ["vol-rank-filter", "vol-department-filter", "vol-usage-filter", "vol-gender-filter"];

/**
 * Whether the filters were left hidden.
 *
 * @returns {boolean}
 */
function readHidden() {
    try {
        return window.localStorage.getItem(HIDDEN_KEY) === "1";
    } catch {
        return false;
    }
}

/**
 * Show or hide the filters.
 *
 * @param {boolean} hidden
 * @returns {void}
 */
function setHidden(hidden) {
    document.getElementById("volFilters")?.classList.toggle("d-none", hidden);
    document.getElementById("volFiltersToggle")?.setAttribute("aria-expanded", String(!hidden));
}

/**
 * Say on the button how many filters are on.
 *
 * @returns {void}
 */
export function refreshFilterCount() {
    const badge = document.getElementById("volFiltersCount");
    if (!badge) return;
    const on = FILTER_IDS.filter((id) => {
        const select = document.getElementById(id);
        return select instanceof HTMLSelectElement && select.value !== "";
    }).length;
    badge.textContent = on ? `${on} on` : "";
    badge.classList.toggle("d-none", !on);
}

/**
 * Set the button up. Call once on page load.
 *
 * @returns {void}
 */
export function initFilterPanel() {
    const toggle = document.getElementById("volFiltersToggle");
    if (!toggle) return;
    setHidden(readHidden());
    refreshFilterCount();
    toggle.addEventListener("click", () => {
        const hide = toggle.getAttribute("aria-expanded") === "true";
        setHidden(hide);
        try {
            window.localStorage.setItem(HIDDEN_KEY, hide ? "1" : "0");
        } catch {
            /* unavailable: not remembered */
        }
    });
    document.getElementById("volFilters")?.addEventListener("change", refreshFilterCount);
}
