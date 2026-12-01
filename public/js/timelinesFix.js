/**
 * @file timelinesFix.js
 * @description Timelines side of the Schedule Analysis "Go fix it" links
 * (3.5.0, see fixHandoff.js). Opened from a finding (the server has already
 * selected the day from ?dayId=), it opens the session holding the finding's
 * shift, highlights the shift and its location, and shows the banner with the
 * finding's text and what to do:
 *   - Missing Lead / Understaffed: "Edit seats" opens the location's
 *     seats-by-role form;
 *   - Bad Shift Times: "Edit shift" opens the shift form;
 *   - Duplicate Location: the extra copy of the location is highlighted
 *     (remove it with its ✕).
 */

/**
 * Open a session's accordion panel, closing any other.
 *
 * @param {HTMLElement} collapseEl  The session's .accordion-collapse.
 * @returns {Promise<void>} Resolves once it is shown.
 */
function _openSession(collapseEl) {
  return new Promise((resolve) => {
    if (!window.bootstrap || collapseEl.classList.contains("show")) {
      resolve();
      return;
    }
    collapseEl.addEventListener("shown.bs.collapse", () => resolve(), { once: true });
    window.bootstrap.Collapse.getOrCreateInstance(collapseEl, { toggle: false }).show();
    const btn = document.querySelector(`[data-bs-target="#${collapseEl.id}"]`);
    if (btn) {
      btn.classList.remove("collapsed");
      btn.setAttribute("aria-expanded", "true");
    }
  });
}

/**
 * Put the banner above the finding's shift (inside its session), or above
 * the day's sessions, or at the top of the page.
 *
 * @param {HTMLElement} banner
 * @param {HTMLElement|null} card  The shift's column (#shift-block-<id>).
 * @returns {void}
 */
function _placeBanner(banner, card) {
  const sessionBody = card?.closest(".accordion-body");
  if (sessionBody) {
    sessionBody.prepend(banner);
    return;
  }
  const daySessions = document.getElementById("day-sessions");
  if (daySessions) {
    daySessions.before(banner);
    return;
  }
  document.querySelector("main")?.prepend(banner);
}

/**
 * Handle a "Go fix it" landing on Timelines.
 *
 * @returns {Promise<void>}
 */
async function startFixLanding() {
  if (!window.FixHandoff) return;
  const landing = window.FixHandoff.readLanding();
  if (!landing) return;

  const card = landing.shiftId ? document.getElementById(`shift-block-${landing.shiftId}`) : null;
  const editBtn = landing.assignmentId
    ? card?.querySelector(`.edit-assignment-btn[data-assignment-id="${landing.assignmentId}"]`)
    : null;

  let note;
  if (!document.getElementById("day-sessions")) {
    note = "That day isn't in this year's Timelines.";
  } else if (!card) {
    note = "That shift isn't on this day any more — it may already be fixed. Re-run the analysis to check.";
  } else if (landing.assignmentId && !editBtn) {
    note = "That location isn't on this shift any more — it may already be fixed. Re-run the analysis to check.";
  }

  const actions = [];
  const shiftEditBtn = card?.querySelector(`.shift-edit-btn[data-id="${landing.shiftId}"]`);
  if (landing.type === "bad_shift_times" && shiftEditBtn) {
    actions.push({ label: "Edit shift", icon: "fa-pen", onClick: () => shiftEditBtn.click() });
  } else if (editBtn && landing.type !== "duplicate_location") {
    actions.push({ label: "Edit seats", icon: "fa-pen", onClick: () => editBtn.click() });
  }
  if (landing.type !== "bad_shift_times") {
    actions.push({
      label: "Open in Scheduler",
      icon: "fa-calendar-days",
      onClick: () => window.FixHandoff.reopen(landing, "scheduler"),
    });
  }
  _placeBanner(window.FixHandoff.buildBanner(landing, "timelines", { note, actions }), card);

  if (!card) return;
  const collapseEl = card.closest(".accordion-collapse");
  if (collapseEl) await _openSession(collapseEl);
  const shiftCard = card.querySelector(".shift-card");
  window.FixHandoff.highlight([editBtn?.closest(".assignment-badge"), shiftCard]);
}

// After timelines.js has reopened any last-edited session, so the finding's
// session is the one left open.
document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    startFixLanding().catch((err) => console.error("[timelinesFix]", err));
  }, 0);
});
