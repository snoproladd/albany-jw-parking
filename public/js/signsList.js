/**
 * @file public/js/signsList.js
 * @description Client-side behavior for the Sign Library page.
 *
 * Responsibilities:
 *   - Live search/filter across the sign card grid
 *   - Archive (soft-delete) a sign template, after a Bootstrap confirmation
 *   - Restore an archived template (3.2.1, TODO #13; cards shown with
 *     "Show archived", /signs?archived=1)
 *
 * Since 3.2.1 the confirmations and errors use the page's
 * #signsConfirmModal instead of window.confirm / window.alert.
 *
 * No inline event handlers — CSP forbids them. All event wiring is
 * done here at DOMContentLoaded.
 */

(() => {
  "use strict";

  /**
   * Read the CSRF token from the meta tag.
   * @returns {string}
   */
  function getCsrfToken() {
    const el = document.querySelector('meta[name="csrf-token"]');
    return el ? el.getAttribute("content") || "" : "";
  }

  /**
   * Initialize the live-search filter over the sign grid.
   * Hides cards whose data-search attribute does not contain the query.
   * @returns {void}
   */
  function initSearch() {
    const input = document.getElementById("signsSearchInput");
    const grid = document.getElementById("signsGrid");
    const noHits = document.getElementById("signsNoResults");

    if (!input || !grid) return;

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      const cards = grid.querySelectorAll(".sign-card-col");
      let visible = 0;

      cards.forEach((card) => {
        const haystack = card.getAttribute("data-search") || "";
        const match = !q || haystack.includes(q);
        card.classList.toggle("d-none", !match);
        if (match) visible++;
      });

      if (noHits) {
        noHits.classList.toggle("d-none", visible > 0);
      }
    });
  }

  /**
   * @typedef {object} SignAction
   * @property {string} title       Dialog title.
   * @property {string} body        What will happen.
   * @property {string} okLabel     Confirm button text.
   * @property {string} okClass     Confirm button class (btn-danger, btn-success…).
   * @property {string} url         Request URL.
   * @property {"DELETE"|"POST"} method
   * @property {string} failText    Message when the server refuses.
   */

  /**
   * Ask in the page's dialog, then send the request; on success reload so
   * the grid and the "Show archived (N)" count are current. Errors stay in
   * the dialog.
   *
   * @param {SignAction} action
   * @returns {void}
   */
  function confirmAndSend(action) {
    const modalEl = document.getElementById("signsConfirmModal");
    const bs = /** @type {any} */ (window).bootstrap;
    if (!modalEl || !bs?.Modal) return;

    const titleEl = document.getElementById("signsConfirmTitle");
    const bodyEl = document.getElementById("signsConfirmBody");
    const errorEl = document.getElementById("signsConfirmError");
    const okBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById("signsConfirmOk"));
    if (!titleEl || !bodyEl || !errorEl || !okBtn) return;

    titleEl.textContent = action.title;
    bodyEl.textContent = action.body;
    errorEl.textContent = "";
    errorEl.classList.add("d-none");
    okBtn.textContent = action.okLabel;
    okBtn.className = `btn ${action.okClass}`;
    okBtn.disabled = false;

    const modal = bs.Modal.getOrCreateInstance(modalEl);

    /** @returns {Promise<void>} */
    const onOk = async () => {
      okBtn.disabled = true;
      try {
        const res = await fetch(action.url, {
          method: action.method,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "CSRF-Token": getCsrfToken(),
          },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || action.failText);
        window.location.reload();
      } catch (err) {
        console.error("[signsList] action error:", err);
        errorEl.textContent = err instanceof Error ? err.message : action.failText;
        errorEl.classList.remove("d-none");
        okBtn.disabled = false;
      }
    };

    okBtn.addEventListener("click", onOk);
    modalEl.addEventListener("hidden.bs.modal", () => okBtn.removeEventListener("click", onOk), { once: true });
    modal.show();
  }

  /**
   * Archive and Restore buttons on the cards.
   * @returns {void}
   */
  function initCardButtons() {
    document.querySelectorAll(".sign-archive-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const signId = btn.getAttribute("data-sign-id");
        const signText = btn.getAttribute("data-sign-text") || "this sign";
        confirmAndSend({
          title: "Archive sign?",
          body: `Archive "${signText}"? It leaves the library and the map's sign picker, but its placements stay. You can bring it back with Show archived → Restore.`,
          okLabel: "Archive",
          okClass: "btn-danger",
          url: `/signs/${encodeURIComponent(signId || "")}`,
          method: "DELETE",
          failText: "Failed to archive sign.",
        });
      });
    });

    document.querySelectorAll(".sign-restore-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const signId = btn.getAttribute("data-sign-id");
        const signText = btn.getAttribute("data-sign-text") || "this sign";
        confirmAndSend({
          title: "Restore sign?",
          body: `Restore "${signText}"? It goes back in the library and the map's sign picker, with its placements as they were.`,
          okLabel: "Restore",
          okClass: "btn-success",
          url: `/signs/${encodeURIComponent(signId || "")}/restore`,
          method: "POST",
          failText: "Failed to restore sign.",
        });
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initSearch();
    initCardButtons();
  });
})();
