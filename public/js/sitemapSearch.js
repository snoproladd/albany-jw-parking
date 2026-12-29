/**
 * @file public/js/sitemapSearch.js
 * @description Live search for the site map page.
 *
 * Filters page cards by each card's data-search (title and group) and
 * data-text (description and path). What counts as a match, such as other
 * words for the same thing, is in smartSearch.js (3.31.0).
 * Hides group sections when all their cards are filtered out.
 * Shows a no-results message when nothing matches.
 */

import { entry, search } from "./smartSearch.js";

(function () {
  "use strict";

  /**
   * Initialize the sitemap search behaviour.
   * Runs once on DOMContentLoaded.
   *
   * @returns {void}
   */
  function initSitemapSearch() {
    const searchInput = document.getElementById("sitemapSearch");
    const noResults = document.getElementById("sitemapNoResults");
    const groups = document.querySelectorAll(".sitemap-group");

    if (!searchInput) return;

    /** Each card's words. @type {Map<Element, ReturnType<typeof entry>>} */
    const cards = new Map(
      Array.from(document.querySelectorAll(".sitemap-card-col"))
        .map((col) => [col, entry(col.dataset.search || "", col.dataset.text || "", (col.dataset.asks || "").split("|"))]),
    );

    /**
     * Filter cards based on the current search term.
     * Called on every `input` event.
     *
     * @returns {void}
     */
    function filterCards() {
      const term = searchInput.value.trim().toLowerCase();
      const found = search(term, [...cards.values()]);
      let totalVisible = 0;

      groups.forEach(function (group) {
        const cols = group.querySelectorAll(".sitemap-card-col");
        let visibleInGroup = 0;

        cols.forEach(function (col) {
          const matches = found.has(cards.get(col));

          col.classList.toggle("d-none", !matches);
          if (matches) visibleInGroup++;
        });

        // Hide the whole group section when no cards match
        group.classList.toggle("d-none", visibleInGroup === 0);
        totalVisible += visibleInGroup;
      });

      // Toggle the no-results banner
      if (noResults) {
        noResults.classList.toggle("d-none", totalVisible > 0 || term === "");
      }
    }

    searchInput.addEventListener("input", filterCards);
  }

  document.addEventListener("DOMContentLoaded", initSitemapSearch);
})();
