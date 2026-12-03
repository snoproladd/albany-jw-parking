/**
 * @file oversightTools.js
 * @description Tools hub page — mobile section jump + sidebar active state,
 * and (3.15.0) the Recruits card's "waiting on you" count.
 */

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

  // ── Sidebar active link on scroll ────────────────────────────────
  const sidebarLinks = Array.from(
    document.querySelectorAll(".ot-sidebar-link"),
  );
  if (!sidebarLinks.length) return;

  const sectionIds = sidebarLinks
    .map((a) => a.getAttribute("href")?.replace("#", ""))
    .filter(Boolean);

  const sections = sectionIds
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  /**
   * Mark the sidebar link whose section is currently most visible.
   * @returns {void}
   */
  function updateActiveLink() {
    let activeId = null;
    for (const sec of sections) {
      const rect = sec.getBoundingClientRect();
      if (rect.top <= 120) activeId = sec.id;
    }
    sidebarLinks.forEach((a) => {
      const id = a.getAttribute("href")?.replace("#", "");
      a.classList.toggle("active", id === activeId);
    });
  }

  window.addEventListener("scroll", updateActiveLink, { passive: true });
  updateActiveLink();
});
