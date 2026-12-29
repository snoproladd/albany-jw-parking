/**
 * @file nonProfile.js
 * @description Client-side logic for the Guest (non-registered) registration
 *   page (/nonProfile). Handles the resume-registration modal shown when a
 *   returning user is redirected back here via continue-registration/auto.
 */

/**
 * Initialise the resume-registration modal if the page was reached via
 * the continue-registration auto-resume flow (?resume=1).
 * Shows a friendly prompt so the user can skip re-entering their info.
 */
function initResumeModal() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("resume") !== "1") return;

  const modalEl = document.getElementById("resumeModal");
  if (!modalEl) return;

  const modal = new bootstrap.Modal(modalEl);
  modal.show();

  document
    .getElementById("resumeUpdateBtn")
    ?.addEventListener("click", () => modal.hide());
}

document.addEventListener("DOMContentLoaded", initResumeModal);
