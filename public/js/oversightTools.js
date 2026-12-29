/**
 * @file oversightTools.js
 * @description Tools hub page: Find a Tool (matching in smartSearch.js), the mobile section jump, the
 * sidebar's current group (3.30.0), and the Recruits card's "waiting on you"
 * count (3.15.0).
 */

import { entry, search as findIn } from "./smartSearch.js";

/**
 * Show how many recruits' requests wait on the person (GET
 * /api/recruits/waiting) on the Recruits card. Hidden when none or when the
 * count can't be read.
 *
 * @returns {Promise<void>}
 */
async function showRecruitsBadge() {
  const badge = document.getElementById("otRecruitsBadge");
  if (!badge) return;
  try {
    const res = await fetch("/api/recruits/waiting", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = await res.json();
    const n = Number(data?.count) || 0;
    if (n > 0) {
      badge.textContent = String(n);
      badge.title = `${n} waiting on you`;
      badge.hidden = false;
    }
  } catch {
    /* the badge is optional */
  }
}
document.addEventListener("DOMContentLoaded", () => {
  showRecruitsBadge();

  // ── Mobile section jump dropdown ─────────────────────────────────
  const mobileNav = document.getElementById("otMobileNav");
  mobileNav?.addEventListener("change", () => {
    const id = mobileNav.value;
    if (!id) return;
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    mobileNav.value = "";
  });

  // ── Find a tool ──────────────────────────────────────────────────
  const search = document.getElementById("otSearch");
  const cards = Array.from(document.querySelectorAll("[data-ot-tool]"))
    .map((card) => ({ card, words: entry(card.dataset.otTool, card.dataset.otText, (card.dataset.otAsks || "").split("|")) }));
  search?.addEventListener("input", () => {
    const found = findIn(search.value, cards.map((c) => c.words));
    cards.forEach(({ card, words }) => card.classList.toggle("d-none", !found.has(words)));
    // A group or section with nothing left goes too.
    document.querySelectorAll("[data-ot-block]").forEach((block) => {
      block.classList.toggle("d-none", !block.querySelector("[data-ot-tool]:not(.d-none)"));
    });
    document.getElementById("otNoResults")?.classList.toggle("d-none", found.size > 0);
  });

  // ── Sidebar: opening a group goes to it; the one in view is marked ──
  const groups = Array.from(document.querySelectorAll(".ot-sidebar-group"));
  if (!groups.length) return;
  groups.forEach((group) => {
    group.querySelector("summary").addEventListener("click", () => {
      // Still closed at this point when the click opens it.
      if (!group.open) document.getElementById(group.dataset.group)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  /**
   * Mark the group whose heading was passed last.
   * @returns {void}
   */
  function markGroup() {
    let current = null;
    groups.forEach((group) => {
      const heading = document.getElementById(group.dataset.group);
      if (heading?.offsetParent && heading.getBoundingClientRect().top <= 120) current = group;
    });
    groups.forEach((group) => {
      group.querySelector("summary").classList.toggle("active", group === current);
    });
  }
  window.addEventListener("scroll", markGroup, { passive: true });
  markGroup();
});
