/**
 * @file dashboardShifts.js
 * @description Day-navigator for the "Your Shifts" home page widget.
 *
 * Reads all convention days from embedded JSON, wires prev/next buttons,
 * fetches shifts for the selected day via GET /api/dashboard/shifts,
 * and re-renders the shifts list without a full page reload.
 */

// ─────────────────────────────────────────────
//  Bootstrap data
// ─────────────────────────────────────────────

/**
 * @typedef {{ id: number, label: string, date: string }} ConventionDay
 * @typedef {{ firstName: string, lastName: string, phone: string|null,
 *             role_name: string, role_short: string, role_tier: string }} Leader
 * @typedef {{ shift_label: string, dept_key: string, dept_name: string,
 *             dept_color: string|null, dept_icon: string|null,
 *             start_time: string, end_time: string, location_name: string,
 *             role_name: string, role_short: string, role_tier: string,
 *             member_roles: number, duty: string|null,
 *             leaders: Leader[], neighbours?: NeighbourGroup[] }} Shift
 * @typedef {{ kind: string, label: string,
 *             people: Array<{ name: string, phone: string|null,
 *                             role_short: string|null, role_tier: string|null }> }} NeighbourGroup
 *             With / before / after you (3.11.0), or the first / last-shift line
 *             when `people` is empty.
 */

/** @type {ConventionDay[]} */
const _days = JSON.parse(
  document.getElementById("db-days-data")?.textContent || "[]",
);

const _nav = document.querySelector(".db-day-nav");
const _prevBtn = document.getElementById("dbDayPrev");
const _nextBtn = document.getElementById("dbDayNext");
const _label = document.getElementById("dbDayLabel");
const _body = document.getElementById("dbShiftsBody");

if (!_nav || !_prevBtn || !_nextBtn || !_body || _days.length === 0) {
  // No navigation or single day — nothing to wire
} else {
  let _idx = Number(_nav.dataset.currentIndex || 0);

  // ─────────────────────────────────────────────
  //  Render helpers
  // ─────────────────────────────────────────────

  /**
   * Escape text for HTML.
   * @param {unknown} s
   * @returns {string}
   */
  function _esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  /**
   * A crew colour safe to put in an attribute ("#rgb" / "#rrggbb"), or "".
   * @param {string|null|undefined} color
   * @returns {string}
   */
  function _safeColor(color) {
    return /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(color || "") ? color : "";
  }

  /**
   * Format a day's date string into the header label.
   * @param {ConventionDay} day
   * @returns {string}
   */
  function _fmtDayLabel(day) {
    const dateStr = (day.date || "").slice(0, 10);
    const date = dateStr
      ? new Date(dateStr + "T12:00:00Z").toLocaleDateString("en-US", {
          weekday: "short",
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        })
      : "";
    return date ? `${day.label} — ${date}` : day.label;
  }

  /**
   * A role tier safe for a class name ("lead" / "assistant" / "member").
   * @param {string|null|undefined} tier
   * @returns {string}
   */
  function _tier(tier) {
    return tier === "lead" || tier === "assistant" ? tier : "member";
  }

  /**
   * Render a leader row for a shift, badged with the leader's crew role (3.4.0).
   * @param {Leader} leader
   * @returns {string}
   */
  function _leaderRow(leader) {
    const phone = leader.phone
      ? `<a href="tel:${_esc(leader.phone)}" class="db-leader-phone">
                 <i class="fa-solid fa-phone fa-xs me-1"></i>${_esc(leader.phone)}
               </a>`
      : "";
    return `
          <div class="db-leader-row">
            <span class="db-leader-badge db-badge-tier-${_tier(leader.role_tier)}" title="${_esc(leader.role_name)}">${_esc(leader.role_short || leader.role_name)}</span>
            <span class="db-leader-name">${_esc(leader.firstName)} ${_esc(leader.lastName)}</span>
            ${phone}
          </div>`;
  }

  /**
   * Render a shift's with / before / after-you groups (3.11.0, crews with
   * neighbouring contacts on schedules); a group with no people is the
   * first / last-shift line. Matches views/index.ejs.
   * @param {NeighbourGroup[]|undefined} groups
   * @returns {string}
   */
  function _neighbours(groups) {
    if (!groups || groups.length === 0) return "";
    const blocks = groups.map((g) => {
      if (!g.people || g.people.length === 0) {
        return `<div class="db-neighbour-line"><i class="fa-solid fa-circle-info me-1" aria-hidden="true"></i>${_esc(g.label)}</div>`;
      }
      const rows = g.people
        .map((p) => {
          const tier = _tier(p.role_tier);
          const badge = p.role_short && tier !== "member"
            ? `<span class="db-leader-badge db-badge-tier-${tier}">${_esc(p.role_short)}</span>`
            : "";
          const phone = p.phone
            ? `<a href="tel:${_esc(p.phone)}" class="db-leader-phone"><i class="fa-solid fa-phone fa-xs me-1"></i>${_esc(p.phone)}</a>`
            : "";
          return `<div class="db-leader-row">${badge}<span class="db-leader-name">${_esc(p.name)}</span>${phone}</div>`;
        })
        .join("");
      return `<div class="db-neighbour-group"><div class="db-neighbour-label">${_esc(g.label)}</div>${rows}</div>`;
    });
    return `<div class="db-shift-neighbours mt-2">${blocks.join("")}</div>`;
  }

  /**
   * Render the full shifts list HTML.
   * @param {Shift[]} shifts
   * @returns {string}
   */
  function _renderShifts(shifts) {
    if (!shifts || shifts.length === 0) {
      return `
              <div class="text-center text-muted py-5">
                <i class="fa-solid fa-calendar-xmark fa-2x d-block mb-2 text-secondary"></i>
                No shifts assigned for this convention day.
              </div>`;
    }

    return `<div class="list-group list-group-flush">
          ${shifts
            .map((shift) => {
              // The seat's crew role (3.4.0): shown for leaders, and for
              // members when the location has more than one member role.
              const tier = _tier(shift.role_tier);
              const roleBadge =
                tier !== "member" || Number(shift.member_roles) > 1
                  ? `<span class="badge db-badge-tier-${tier}" title="${_esc(shift.role_name)}">${_esc(shift.role_short || shift.role_name)}</span>`
                  : "";
              const duty = shift.duty
                ? `<span class="db-shift-duty"><i class="fa-solid fa-clipboard-list me-1"></i>${_esc(shift.duty)}</span>`
                : "";

              // Crew name and colour from crew setup (3.3.0; was a fixed list).
              const deptName = _esc(shift.dept_name || shift.dept_key || "");
              const crewColor = _safeColor(shift.dept_color);
              // The crew's icon (3.7.0); the server sends only icon names.
              const crewIcon = /^fa-[a-z0-9-]+$/.test(shift.dept_icon || "")
                ? `<i class="fa-solid ${shift.dept_icon} crew-icon me-1" aria-hidden="true"></i>`
                : "";

              const leaders =
                shift.leaders && shift.leaders.length
                  ? `
              <div class="db-shift-leaders mt-2">
                ${shift.leaders.map(_leaderRow).join("")}
              </div>`
                  : "";

              return `
              <div class="list-group-item db-shift-item">
                <div class="d-flex align-items-start justify-content-between gap-3 flex-wrap">
                  <div class="db-shift-main">
                    <div class="d-flex align-items-center gap-2 flex-wrap mb-1">
                      <span class="fw-semibold">${_esc(shift.shift_label)}</span>
                      ${roleBadge}
                      ${duty}
                    </div>
                    <div class="text-muted small">
                      <i class="fa-solid fa-location-dot me-1"></i>${_esc(shift.location_name)}
                      &nbsp;&middot;&nbsp;
                      <span class="db-dept-pill db-dept-crew" data-crew-color="${crewColor}">${crewIcon}${deptName}</span>
                    </div>
                  </div>
                  <div class="db-shift-time text-end text-nowrap">
                    <i class="fa-regular fa-clock me-1 text-muted"></i>
                    ${shift.start_time} – ${shift.end_time}
                  </div>
                </div>
                ${leaders}
                ${_neighbours(shift.neighbours)}
              </div>`;
            })
            .join("")}
        </div>`;
  }

  // ─────────────────────────────────────────────
  //  Navigation
  // ─────────────────────────────────────────────

  /**
   * Sync button disabled state and label to the current index.
   * @returns {void}
   */
  function _syncNav() {
    _prevBtn.disabled = _idx <= 0;
    _nextBtn.disabled = _idx >= _days.length - 1;
    if (_label) _label.textContent = _fmtDayLabel(_days[_idx]);
  }

  /**
   * Show a loading skeleton inside the shifts body.
   * @returns {void}
   */
  function _showLoading() {
    _body.innerHTML = `
          <div class="text-center text-muted py-5">
            <span class="spinner-border spinner-border-sm me-2"></span>Loading…
          </div>`;
  }

  /**
   * Navigate to the given index: fetch shifts and re-render.
   * @param {number} newIdx
   * @returns {Promise<void>}
   */
  async function _goTo(newIdx) {
    if (newIdx < 0 || newIdx >= _days.length) return;
    _idx = newIdx;
    _syncNav();
    _showLoading();

    try {
      const res = await fetch(`/api/dashboard/shifts?dayId=${_days[_idx].id}`);
      const data = await res.json();
      _body.innerHTML = _renderShifts(data.success ? data.shifts : []);
      window.CrewColors?.apply(_body);
    } catch (err) {
      console.error("[shifts] fetch error:", err);
      _body.innerHTML = `
              <div class="text-center text-danger py-4">
                <i class="fa-solid fa-triangle-exclamation me-1"></i>
                Failed to load shifts.
              </div>`;
    }
  }

  _prevBtn.addEventListener("click", () => _goTo(_idx - 1));
  _nextBtn.addEventListener("click", () => _goTo(_idx + 1));

  // Sync initial button state (prev disabled on first day, etc.)
  _syncNav();
}
// ─────────────────────────────────────────────────────────────
// Oversight structure — apply --depth CSS custom property
// Converts data-depth attributes to inline CSS vars (CSP-safe).
// ─────────────────────────────────────────────────────────────

/**
 * Apply data-depth attributes as --depth CSS custom properties
 * on oversight structurenodes. Must run after DOM is ready.
 * @returns {void}
 */
document.querySelectorAll(".db-oversightstructure-node[data-depth]").forEach((el) => {
  el.style.setProperty("--depth", el.dataset.depth);
});