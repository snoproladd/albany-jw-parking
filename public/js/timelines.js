/**
 * @file timelines.js
 * @description Client logic for the Timelines and Event Types pages.
 *
 * Handles two views rendered by the same EJS template:
 *  - event-types: CRUD for event type definitions
 *  - timelines:   CRUD for convention days, sessions, shifts,
 *                 and schedule assignments (shift → location/task)
 *
 * All mutations reload the page after success so the server-rendered
 * state stays canonical. Forms open inline above their respective tables.
 */

/**
 * Format a raw mssql TIME value (ISO string or Date) as h:mm AM/PM.
 * mssql TIME columns come back as Date objects anchored to UTC epoch,
 * so we read UTC hours/minutes to avoid local timezone offset shifts.
 *
 * @param {string|null} raw - ISO string or raw Date .toString() value
 * @returns {string}
 */
function fmtTime(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (isNaN(d.valueOf())) return raw;
  let h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${ampm}`;
}

/**
 * Format a raw mssql DATE value as "Thu, Jul 2".
 * Uses UTC date parts to avoid timezone-driven day shifts.
 *
 * @param {string|null} raw - ISO date string e.g. "2026-07-04"
 * @returns {string}
 */
function fmtDate(raw) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (isNaN(d.valueOf())) return raw;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

import {
  fmtTimeInput,
  bindTimeInput,
  validateTimeInput,
} from './timeUtils.js';

import {
  openRendezvousPanel,
  dismissRendezvousPanel,
  preloadRendezvousForDay,
  getCachedRendezvous,
} from './rendezvous.js';

document.addEventListener("DOMContentLoaded", () => {
  const csrfToken =
    document.querySelector('meta[name="csrf-token"]')?.content || "";

  /** sessionStorage key used to reopen the last-edited accordion after reload. */
  const LAST_ACCORDION_KEY = "timelines_last_session_id";

  /**
   * If a last-edited session ID is stored (set before a save reloads the
   * page), open that session and scroll to it, then clear the stored value.
   * Sessions otherwise start collapsed (3.1.0); the accordion keeps one open
   * at a time (data-bs-parent), and any other open panel is closed here too.
   */
  function restoreLastAccordion() {
    const stored = sessionStorage.getItem(LAST_ACCORDION_KEY);
    if (!stored) return;
    sessionStorage.removeItem(LAST_ACCORDION_KEY);

    const targetCollapse = document.getElementById(
      `session-collapse-${stored}`,
    );
    if (!targetCollapse) return;

    // Collapse whichever panel Bootstrap opened by default (has 'show' without being our target)
    document
      .querySelectorAll("#timelineAccordion .accordion-collapse.show")
      .forEach((el) => {
        if (el !== targetCollapse) {
          const bsCollapse = bootstrap.Collapse.getOrCreateInstance(el, {
            toggle: false,
          });
          bsCollapse.hide();
          // Also flip the button state
          const btn = document.querySelector(`[data-bs-target="#${el.id}"]`);
          if (btn) btn.classList.add("collapsed");
        }
      });

    // Open the target
    const bsTarget = bootstrap.Collapse.getOrCreateInstance(targetCollapse, {
      toggle: false,
    });
    bsTarget.show();
    const targetBtn = document.querySelector(
      `[data-bs-target="#session-collapse-${stored}"]`,
    );
    if (targetBtn) targetBtn.classList.remove("collapsed");

    targetCollapse.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  restoreLastAccordion();
  // ── Helpers ──────────────────────────────────────────────────────────
  /**
   * Persist the given session ID to sessionStorage so the next page load
   * (after a reload) reopens that accordion.
   * @param {string|number} sessionId
   */
  function storeLastAccordion(sessionId) {
    if (sessionId)
      sessionStorage.setItem(LAST_ACCORDION_KEY, String(sessionId));
  }
  /**
   * Render an inline status alert.
   * @param {HTMLElement} el
   * @param {string} msg
   * @param {'danger'|'success'|'warning'} [type]
   */
  function showAlert(el, msg, type = "danger") {
    const icon = type === "success" ? "circle-check" : "triangle-exclamation";
    el.innerHTML = `
            <div class="alert alert-${type} alert-dismissible fade show py-2" role="alert">
                <i class="fa-solid fa-${icon} me-2"></i>${msg}
                <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
            </div>`;
  }

  /**
   * Generic AJAX wrapper — returns parsed JSON or throws.
   * @param {string} url
   * @param {'POST'|'PUT'|'DELETE'|'PATCH'} method
   * @param {object} [body]
   * @returns {Promise<object>}
   */
  async function apiFetch(url, method, body) {
    const resp = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.success)
      throw new Error(data.error || "Request failed.");
    return data;
  }

  /**
   * URL + body of the Timelines edit waiting for a confirming second Save,
   * after putWithSlotCheck() showed who it would take off the Scheduler.
   * @type {string|null}
   */
  let pendingSlotConfirm = null;

  /**
   * Show who a Timelines change would take off the Scheduler, in a form's
   * status area (3.1.0, TODO #11). Built with textContent, so names are
   * never parsed as HTML.
   *
   * @param {HTMLElement} el - The form's status container.
   * @param {Array<{name:string, day:string, shift:string, location:string}>} returned
   *        People who would go back to the Scheduler pool.
   * @param {Array<{name:string}>} moved
   *        People who would move into an empty slot on the same location.
   * @returns {void}
   */
  function showSlotWarning(el, returned, moved) {
    const box = document.createElement("div");
    box.className = "alert alert-warning py-2";
    box.setAttribute("role", "alert");

    const head = document.createElement("p");
    head.className = "mb-1 fw-semibold";
    head.textContent =
      returned.length === 1
        ? "This change takes 1 person off the Scheduler. They go back to the pool:"
        : `This change takes ${returned.length} people off the Scheduler. They go back to the pool:`;

    const list = document.createElement("ul");
    list.className = "mb-1 small";
    for (const p of returned) {
      const li = document.createElement("li");
      const where = [p.day, p.shift, p.location].filter(Boolean).join(", ");
      li.textContent = where ? `${p.name} (${where})` : p.name;
      list.appendChild(li);
    }
    box.append(head, list);

    if (moved.length) {
      const m = document.createElement("p");
      m.className = "mb-1 small";
      m.textContent =
        moved.length === 1
          ? "1 other person moves into an empty slot on the same location."
          : `${moved.length} other people move into an empty slot on the same location.`;
      box.appendChild(m);
    }

    const foot = document.createElement("p");
    foot.className = "mb-0 small";
    foot.textContent = "Press Save again to go ahead, or Cancel to leave things as they are.";
    box.appendChild(foot);

    el.replaceChildren(box);
  }

  /**
   * Save a Timelines edit that can change Scheduler slots (a shift, or a
   * location's numbers on a shift). Asks the server first with
   * `preview: true`; when anyone would go back to the Scheduler pool, shows
   * who and waits for a second Save with the same values (3.1.0, TODO #11).
   * People who only move to an empty slot on the same location don't need
   * a confirmation.
   *
   * @param {string} url
   * @param {object} body
   * @param {HTMLElement} statusEl - Where to show the warning.
   * @returns {Promise<boolean>} true when saved; false while waiting for the confirming Save.
   */
  async function putWithSlotCheck(url, body, statusEl) {
    const key = url + JSON.stringify(body);
    if (pendingSlotConfirm !== key) {
      const preview = await apiFetch(url, "PUT", { ...body, preview: true });
      if (preview.returned?.length) {
        pendingSlotConfirm = key;
        showSlotWarning(statusEl, preview.returned, preview.moved || []);
        return false;
      }
    }
    pendingSlotConfirm = null;
    await apiFetch(url, "PUT", body);
    return true;
  }

  /**
   * Show a spinner on a button while an async op runs, then restore it.
   * @param {HTMLButtonElement} btn
   * @param {() => Promise<void>} fn
   */
  async function withSpinner(btn, fn) {
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>Saving…`;
    try {
      await fn();
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }

  // ── Panel helpers ─────────────────────────────────────────────────────

  /**
   * Open a form modal. Focuses an optional element after animation completes.
   * @param {HTMLElement} panel
   * @param {HTMLElement|null} [focusEl]
   */
  function openPanel(panel, focusEl = null) {
    if (focusEl) {
      panel.addEventListener('shown.bs.modal', () => focusEl.focus(), { once: true });
    }
    bootstrap.Modal.getOrCreateInstance(panel).show();
  }

  /**
   * Close a form modal.
   * @param {HTMLElement} panel
   */
  function closePanel(panel) {
    bootstrap.Modal.getOrCreateInstance(panel).hide();
  }

  // ══════════════════════════════════════════════════════════════════════
  // SCHEDULER CATEGORIES VIEW
  // ══════════════════════════════════════════════════════════════════════

  const etFormPanel = document.getElementById("etFormPanel");
  if (etFormPanel) {
    const etFormTitle    = document.getElementById("etFormTitle");
    const etFormStatus   = document.getElementById("etFormStatus");
    const etEditId       = document.getElementById("etEditId");
    const etDeptKey      = document.getElementById("etDeptKey");
    const etDeptKeyWrap  = document.getElementById("etDeptKeyWrap");
    const etName         = document.getElementById("etName");
    const etShortLabel   = document.getElementById("etShortLabel");
    const etColor        = document.getElementById("etColor");
    const etSortOrder    = document.getElementById("etSortOrder");
    const etActive       = document.getElementById("etActive");
    const etActiveWrap   = document.getElementById("etActiveWrap");
    // Texts and schedules (3.10.0 / 3.11.0): edit only.
    const etRemindersWrap = document.getElementById("etRemindersWrap");
    const etSmsMeetup    = document.getElementById("etSmsMeetup");
    const etNeighbours   = document.getElementById("etNeighbours");
    const etPageNeighbours = document.getElementById("etPageNeighbours"); // 3.11.0
    const etEndOn        = document.getElementById("etEndOn");
    const etEndMinutes   = document.getElementById("etEndMinutes");
    const etMessagesLink = document.getElementById("etMessagesLink");
    // Scheduler (3.12.0): edit only.
    const etSchedulingWrap = document.getElementById("etSchedulingWrap");
    const etLongStretch  = document.getElementById("etLongStretch");
    const etSaveBtn      = document.getElementById("etSaveBtn");
    const etCancelBtn    = document.getElementById("etCancelBtn");
    const etFormClose    = document.getElementById("etFormClose");
    const etAddBtn       = document.getElementById("etAddBtn");

    /**
     * The crew's icon (3.7.0, TODO #24), from /js/iconPicker.js. Null when
     * the picker script did not load: the form then leaves icons alone.
     * @type {{ getValue: () => string|null, setValue: (v: string|null) => void, close: () => void }|null}
     */
    const etIconPicker = window.IconPicker && document.getElementById("etIconPicker")
      ? window.IconPicker.mount(document.getElementById("etIconPicker"), { label: "Crew icon" })
      : null;

    /** Reset category form to blank add state. */
    function resetEtForm() {
      etEditId.value      = "";
      etDeptKey.value     = "";
      etName.value        = "";
      etShortLabel.value  = "";
      etColor.value       = "#6c757d";
      etSortOrder.value   = "0";
      etActive.checked    = true;
      etIconPicker?.setValue(null);
      etDeptKeyWrap.classList.remove("d-none");
      etActiveWrap.classList.add("d-none");
      etRemindersWrap?.classList.add("d-none");
      etSchedulingWrap?.classList.add("d-none");
      etFormStatus.innerHTML = "";
      etFormTitle.textContent = "Add Crew";
    }

    etAddBtn.addEventListener("click", () => {
      resetEtForm();
      openPanel(etFormPanel, etName);
    });

    document.querySelectorAll(".et-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tr = btn.closest("tr");
        etEditId.value    = tr.dataset.etId;
        etName.value      = tr.dataset.etName     || "";
        etShortLabel.value = tr.dataset.etShortLabel || "";
        etColor.value     = tr.dataset.etColor    || "#6c757d";
        etSortOrder.value = tr.dataset.etSortOrder ?? "0";
        etActive.checked  = tr.dataset.etActive   !== "false";
        etIconPicker?.setValue(tr.dataset.etIcon || null);
        etDeptKeyWrap.classList.add("d-none");
        etActiveWrap.classList.remove("d-none");
        if (etRemindersWrap) {
          etSmsMeetup.checked  = tr.dataset.etSmsMeetup !== "false";
          etNeighbours.checked = tr.dataset.etNeighbours === "true";
          if (etPageNeighbours) etPageNeighbours.checked = tr.dataset.etPageNeighbours === "true";
          etEndOn.checked      = tr.dataset.etEndOn === "true";
          etEndMinutes.value   = tr.dataset.etEndMinutes || "10";
          if (etMessagesLink) etMessagesLink.href = `/oversight/tools/crew-messages?crew=${encodeURIComponent(tr.dataset.etId)}`;
          etRemindersWrap.classList.remove("d-none");
        }
        if (etSchedulingWrap && etLongStretch) {
          etLongStretch.value = tr.dataset.etLongStretch ?? "6";
          etSchedulingWrap.classList.remove("d-none");
        }
        etFormTitle.textContent = `Edit — ${tr.dataset.etName}`;
        etFormStatus.innerHTML  = "";
        openPanel(etFormPanel);
      });
    });

    [etCancelBtn, etFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(etFormPanel)),
    );

    // Close an open icon panel when the form closes.
    etFormPanel.addEventListener("hide.bs.modal", () => etIconPicker?.close());

    etSaveBtn.addEventListener("click", () =>
      withSpinner(etSaveBtn, async () => {
        const name = etName.value.trim();
        if (!name) {
          showAlert(etFormStatus, "Name is required.");
          return;
        }

        const id     = etEditId.value ? Number(etEditId.value) : null;
        const method = id ? "PUT" : "POST";
        const url    = id
          ? `/oversight/tools/timelines/event-types/${id}`
          : "/oversight/tools/timelines/event-types";

        const body = id
          ? {
              name,
              short_label: etShortLabel.value.trim() || null,
              color:      etColor.value     || null,
              sort_order: Number(etSortOrder.value) || 0,
              active:     etActive.checked,
            }
          : {
              dept_key:   etDeptKey.value.trim(),
              name,
              short_label: etShortLabel.value.trim() || null,
              color:      etColor.value     || null,
              sort_order: Number(etSortOrder.value) || 0,
            };

        // Without the picker, send the icon the crew already has.
        body.icon = etIconPicker
          ? etIconPicker.getValue()
          : (id ? document.querySelector(`tr[data-et-id="${id}"]`)?.dataset.etIcon || null : null);

        if (!id && !body.dept_key) {
          showAlert(etFormStatus, "Machine key is required.");
          return;
        }

        // Reminder texts (3.10.0): saved with an edit.
        if (id && etRemindersWrap) {
          const minutes = Number(etEndMinutes.value);
          if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
            showAlert(etFormStatus, "End-of-shift reminder: a whole number of minutes from 1 to 60.");
            etEndMinutes.focus();
            return;
          }
          body.reminders = {
            sms_meetup:             etSmsMeetup.checked,
            sms_neighbour_contacts: etNeighbours.checked,
            ...(etPageNeighbours ? { page_neighbour_contacts: etPageNeighbours.checked } : {}),
            end_reminder_on:        etEndOn.checked,
            end_reminder_minutes:   minutes,
          };
        }

        // Scheduler (3.12.0): saved with an edit.
        if (id && etSchedulingWrap && etLongStretch) {
          const hours = Number(etLongStretch.value);
          if (!Number.isInteger(hours) || hours < 0 || hours > 24) {
            showAlert(etFormStatus, "Long-stretch warning: a whole number of hours from 0 to 24 (0 = no limit).");
            etLongStretch.focus();
            return;
          }
          body.scheduling = { long_stretch_hours: hours };
        }

        try {
          await apiFetch(url, method, body);
          window.location.reload();
        } catch (err) {
          showAlert(etFormStatus, err.message);
        }
      }),
    );
  }

  // ── Sensitivity Toggle ────────────────────────────────────────────────

  const etSensitivityStatus = document.getElementById("etSensitivityStatus");

  /**
   * Wire sensitivity toggle buttons. Each click PATCHes the flag and
   * reloads so EJS re-renders the correct button state and access icon.
   */
  document.querySelectorAll(".et-sensitivity-btn").forEach((btn) => {
    btn.addEventListener("click", () =>
      withSpinner(btn, async () => {
        const id          = Number(btn.dataset.id);
        const isSensitive = btn.dataset.sensitive !== "true";
        try {
          await apiFetch(
            `/api/scheduler-categories/${id}/sensitivity`,
            "PATCH",
            { isSensitive },
          );
          window.location.reload();
        } catch (err) {
          if (etSensitivityStatus) showAlert(etSensitivityStatus, err.message);
        }
      }),
    );
  });

  // ── Access Management Panel ───────────────────────────────────────────

  const etAccessPanel = document.getElementById("etAccessPanel");
  if (etAccessPanel) {
    const etAccessTitle       = document.getElementById("etAccessTitle");
    const etAccessSearch      = document.getElementById("etAccessSearch");
    const etAccessDropdown    = document.getElementById("etAccessDropdown");
    const etAccessGrantBtn    = document.getElementById("etAccessGrantBtn");
    const etAccessGranteeList = document.getElementById("etAccessGranteeList");
    const etAccessEmpty       = document.getElementById("etAccessEmpty");
    const etAccessStatus      = document.getElementById("etAccessStatus");

    /** @type {number|null} */
    let activeEventTypeId = null;
    /** @type {{id:number, firstName:string, lastName:string}|null} */
    let selectedVolunteer = null;
    /** @type {ReturnType<typeof setTimeout>|null} */
    let searchTimeout = null;

    /** Clear the volunteer search field and dropdown back to empty state. */
    function resetSearch() {
      etAccessSearch.value = "";
      etAccessDropdown.innerHTML = "";
      etAccessDropdown.classList.remove("is-open");
      selectedVolunteer        = null;
      etAccessGrantBtn.disabled = true;
    }

    /**
     * Fetch and render current grantees for the active category.
     * @returns {Promise<void>}
     */
    async function loadGrantees() {
      try {
        const data = await fetch(
          `/api/scheduler-categories/${activeEventTypeId}/sensitivity`,
        ).then((r) => r.json());
        renderGrantees(data.volunteers || []);
      } catch {
        renderGrantees([]);
      }
    }

    /**
     * Render the list of volunteers currently granted access.
     * @param {Array<{volunteer_id:number, full_name:string}>} list
     */
    function renderGrantees(list) {
      Array.from(etAccessGranteeList.querySelectorAll(".et-grantee-row")).forEach(
        (el) => el.remove(),
      );
      if (!list.length) {
        etAccessEmpty.classList.remove("d-none");
        return;
      }
      etAccessEmpty.classList.add("d-none");
      list.forEach((v) => {
        const row = document.createElement("div");
        row.className = "et-grantee-row d-flex align-items-center justify-content-between";
        row.dataset.vid = v.volunteer_id;

        const nameSpan = document.createElement("span");
        nameSpan.className   = "small";
        nameSpan.textContent = v.full_name;

        const revokeBtn = document.createElement("button");
        revokeBtn.type      = "button";
        revokeBtn.className = "btn btn-outline-danger btn-sm";
        revokeBtn.dataset.vid = v.volunteer_id;
        revokeBtn.innerHTML = `<i class="fa-solid fa-xmark me-1"></i>Revoke`;

        revokeBtn.addEventListener("click", () =>
          withSpinner(revokeBtn, async () => {
            try {
              await apiFetch(
                `/api/scheduler-categories/${activeEventTypeId}/sensitivity/${v.volunteer_id}`,
                "DELETE",
              );
              await loadGrantees();
            } catch (err) {
              showAlert(etAccessStatus, err.message);
            }
          }),
        );

        row.appendChild(nameSpan);
        row.appendChild(revokeBtn);
        etAccessGranteeList.appendChild(row);
      });
    }

    document.querySelectorAll(".et-access-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeEventTypeId          = Number(btn.dataset.id);
        etAccessTitle.textContent  = `Schedule Access — ${btn.dataset.name}`;
        etAccessStatus.innerHTML   = "";
        resetSearch();
        loadGrantees();
        openPanel(etAccessPanel, etAccessSearch);
      });
    });

    // Volunteer typeahead search
    etAccessSearch.addEventListener("input", () => {
      clearTimeout(searchTimeout);
      selectedVolunteer        = null;
      etAccessGrantBtn.disabled = true;

      const q = etAccessSearch.value.trim();
      if (q.length < 2) {
        etAccessDropdown.innerHTML = "";
        etAccessDropdown.classList.remove("is-open");
        return;
      }

      searchTimeout = setTimeout(async () => {
        try {
          const data = await fetch(
            `/api/volunteers/search?q=${encodeURIComponent(q)}`,
          ).then((r) => r.json());

          etAccessDropdown.innerHTML = "";
          if (!data.results?.length) {
            etAccessDropdown.classList.remove("is-open");
            return;
          }

          data.results.forEach((v) => {
            const item = document.createElement("div");
            item.className   = "et-access-dropdown-item";
            item.textContent = `${v.lastName}, ${v.firstName}`;
            item.addEventListener("click", () => {
              selectedVolunteer        = v;
              etAccessSearch.value     = `${v.lastName}, ${v.firstName}`;
              etAccessDropdown.innerHTML = "";
              etAccessDropdown.classList.remove("is-open");
              etAccessGrantBtn.disabled = false;
            });
            etAccessDropdown.appendChild(item);
          });
          etAccessDropdown.classList.add("is-open");
        } catch {
          etAccessDropdown.classList.remove("is-open");
        }
      }, 300);
    });

    document.addEventListener("click", (e) => {
      if (
        !etAccessSearch.contains(e.target) &&
        !etAccessDropdown.contains(e.target)
      ) {
        etAccessDropdown.classList.remove("is-open");
      }
    });

    etAccessGrantBtn.addEventListener("click", () =>
      withSpinner(etAccessGrantBtn, async () => {
        if (!selectedVolunteer) return;
        const grantName = `${selectedVolunteer.lastName}, ${selectedVolunteer.firstName}`;
        try {
          await apiFetch(
            `/api/scheduler-categories/${activeEventTypeId}/sensitivity`,
            "POST",
            { volunteerId: selectedVolunteer.id },
          );
          resetSearch();
          showAlert(etAccessStatus, `Access granted to ${grantName}.`, "success");
          await loadGrantees();
        } catch (err) {
          showAlert(etAccessStatus, err.message);
        }
      }),
    );
  }

  // ══════════════════════════════════════════════════════════════════════
  // TIMELINES VIEW
  // ══════════════════════════════════════════════════════════════════════

  const yearPicker = document.getElementById("yearPicker");

  // Submit the year-picker form on change so no inline onchange is needed.
  yearPicker?.addEventListener("change", () => yearPicker.closest("form").submit());

  // ── Convention Days ───────────────────────────────────────────────────

  const dayFormPanel = document.getElementById("dayFormPanel");
  if (dayFormPanel) {
    const dayFormTitle = document.getElementById("dayFormTitle");
    const dayFormStatus = document.getElementById("dayFormStatus");
    const dayEditId = document.getElementById("dayEditId");
    const dayLabel = document.getElementById("dayLabel");
    const dayDate = document.getElementById("dayDate");
    const dayStart = document.getElementById("dayStart");
    const dayEnd = document.getElementById("dayEnd");
    const dayNotes = document.getElementById("dayNotes");
    const daySaveBtn = document.getElementById("daySaveBtn");
    const dayCancelBtn = document.getElementById("dayCancelBtn");
    const dayDeleteBtn = document.getElementById("dayDeleteBtn");
    const dayFormClose = document.getElementById("dayFormClose");
    const addDayBtn = document.getElementById("addDayBtn");

    /** Reset day form. */
    const daySchedulable = document.getElementById("daySchedulable");

    function resetDayForm() {
      dayEditId.value = "";
      dayLabel.value = "";
      dayDate.value = "";
      dayStart.value = "";
      dayEnd.value = "";
      dayNotes.value = "";
      if (daySchedulable) daySchedulable.checked = true;
      dayDeleteBtn.classList.add("d-none");
      dayFormTitle.textContent = "Add Convention Day";
      dayFormStatus.innerHTML = "";
    }

    addDayBtn.addEventListener("click", () => {
      resetDayForm();
      openPanel(dayFormPanel, dayLabel);
    });

    bindTimeInput("dayStart");
    bindTimeInput("dayEnd");

    document.querySelectorAll(".day-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        dayEditId.value = btn.dataset.id;
        dayLabel.value = btn.dataset.label || "";
        dayDate.value = btn.dataset.date || "";
        dayStart.value = btn.dataset.start || "";
        dayEnd.value = btn.dataset.end || "";
        dayNotes.value = btn.dataset.notes || "";
        if (daySchedulable) daySchedulable.checked = btn.dataset.schedulable !== "false";
        dayFormTitle.textContent = `Edit — ${btn.dataset.label || "Convention Day"}`;
        dayDeleteBtn.classList.remove("d-none");
        dayFormStatus.innerHTML = "";
        openPanel(dayFormPanel, dayLabel);
      });
    });

    [dayCancelBtn, dayFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(dayFormPanel)),
    );

    daySaveBtn.addEventListener("click", () =>
      withSpinner(daySaveBtn, async () => {
        if (
          !dayLabel.value.trim() ||
          !dayDate.value ||
          !dayStart.value ||
          !dayEnd.value
        ) {
          showAlert(
            dayFormStatus,
            "Label, date, program start, and end are required.",
          );
          return;
        }
        const id = dayEditId.value ? Number(dayEditId.value) : null;
        const year = Number(yearPicker?.value || new Date().getFullYear());
        if (year < 2000 || year > 2100) {
          showAlert(dayFormStatus, "Please select a valid year (2000–2100).");
          return;
        }
        const dayDateYear = new Date(
          dayDate.value + "T00:00:00Z",
        ).getUTCFullYear();
        if (dayDateYear < 2000 || dayDateYear > 2100) {
          showAlert(
            dayFormStatus,
            "Convention date is out of range. Please check the date.",
          );
          return;
        }
        const method = id ? "PUT" : "POST";
        const url = id
          ? `/oversight/tools/timelines/days/${id}`
          : "/oversight/tools/timelines/days";

        const parsedDayStart = validateTimeInput("dayStart");
        const parsedDayEnd   = validateTimeInput("dayEnd");
        if (!parsedDayStart || !parsedDayEnd) {
          showAlert(dayFormStatus, "Please correct the highlighted time fields.");
          return;
        }

        try {
          await apiFetch(url, method, {
            year,
            label: dayLabel.value.trim(),
            convention_date: dayDate.value,
            program_start: parsedDayStart,
            program_end: parsedDayEnd,
            notes: dayNotes.value.trim() || null,
            schedulable: daySchedulable ? daySchedulable.checked : true,
          });
          window.location.reload();
        } catch (err) {
          showAlert(dayFormStatus, err.message);
        }
      }),
    );

    dayDeleteBtn.addEventListener("click", async () => {
      const id = Number(dayEditId.value);
      if (
        !id ||
        !confirm("Delete this convention day and ALL its sessions, shifts, assignments, alert history, attendance, invitations, Schedule Analysis findings and publish history? Campaigns are kept. A day with parking counts can't be deleted.")
      )
        return;
      try {
        await apiFetch(`/oversight/tools/timelines/days/${id}`, "DELETE");
        window.location.reload();
      } catch (err) {
        showAlert(dayFormStatus, err.message);
      }
    });
  }

  // ── Copy Day ──────────────────────────────────────────────────────────

  const copyDayFormPanel = document.getElementById("copyDayFormPanel");
  if (copyDayFormPanel) {
    const copyDayFormTitle = document.getElementById("copyDayFormTitle");
    const copyDayFormStatus = document.getElementById("copyDayFormStatus");
    const copySourceDayId = document.getElementById("copySourceDayId");
    const copyDayLabel = document.getElementById("copyDayLabel");
    const copyDayDate = document.getElementById("copyDayDate");
    const copyDayStart = document.getElementById("copyDayStart");
    const copyDayEnd = document.getElementById("copyDayEnd");
    const copyDayNotes = document.getElementById("copyDayNotes");
    const copyDaySaveBtn = document.getElementById("copyDaySaveBtn");
    const copyDayCancelBtn = document.getElementById("copyDayCancelBtn");
    const copyDayFormClose = document.getElementById("copyDayFormClose");

    document.querySelectorAll(".day-copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        copySourceDayId.value = btn.dataset.id;
        copyDayLabel.value = btn.dataset.label || "";
        copyDayDate.value = "";
        copyDayStart.value = btn.dataset.start || "";
        copyDayEnd.value = btn.dataset.end || "";
        copyDayNotes.value = "";
        copyDayFormStatus.innerHTML = "";
        copyDayFormTitle.textContent = `Copy — ${btn.dataset.label}`;
        openPanel(copyDayFormPanel, copyDayDate);
      });
    });

    [copyDayCancelBtn, copyDayFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(copyDayFormPanel)),
    );

    bindTimeInput("copyDayStart");
    bindTimeInput("copyDayEnd");

    copyDaySaveBtn.addEventListener("click", () =>
      withSpinner(copyDaySaveBtn, async () => {
        if (
          !copyDayLabel.value.trim() ||
          !copyDayDate.value ||
          !copyDayStart.value ||
          !copyDayEnd.value
        ) {
          showAlert(
            copyDayFormStatus,
            "Label, date, program start, and end are required.",
          );
          return;
        }

        const year = Number(yearPicker?.value || new Date().getFullYear());
        if (year < 2000 || year > 2100) {
          showAlert(
            copyDayFormStatus,
            "Please select a valid year (2000–2100).",
          );
          return;
        }
        const parsedCopyStart = validateTimeInput("copyDayStart");
        const parsedCopyEnd   = validateTimeInput("copyDayEnd");
        if (!parsedCopyStart || !parsedCopyEnd) {
          showAlert(copyDayFormStatus, "Please correct the highlighted time fields.");
          return;
        }

        try {
          await apiFetch(
            `/oversight/tools/timelines/days/${copySourceDayId.value}/copy`,
            "POST",
            {
              year,
              label: copyDayLabel.value.trim(),
              convention_date: copyDayDate.value,
              program_start: parsedCopyStart,
              program_end: parsedCopyEnd,
              notes: copyDayNotes.value.trim() || null,
            },
          );
          window.location.reload();
        } catch (err) {
          showAlert(copyDayFormStatus, err.message);
        }
      }),
    );
  }
  // ── Sessions ──────────────────────────────────────────────────────────

  const sessionFormPanel = document.getElementById("sessionFormPanel");
  if (sessionFormPanel) {
    const sessionFormTitle = document.getElementById("sessionFormTitle");
    const sessionFormStatus = document.getElementById("sessionFormStatus");
    const sessionEditId = document.getElementById("sessionEditId");
    const sessionDayId = document.getElementById("sessionDayId");
    const sessionLabel = document.getElementById("sessionLabel");
    const sessionOrder = document.getElementById("sessionOrder");
    const sessionStart = document.getElementById("sessionStart");
    const sessionEnd = document.getElementById("sessionEnd");
    const sessionNotes = document.getElementById("sessionNotes");
    const sessionSaveBtn = document.getElementById("sessionSaveBtn");
    const sessionCancelBtn = document.getElementById("sessionCancelBtn");
    const sessionDeleteBtn = document.getElementById("sessionDeleteBtn");
    const sessionFormClose = document.getElementById("sessionFormClose");

    /** Reset session form. */
    function resetSessionForm() {
      sessionEditId.value = "";
      sessionLabel.value = "";
      sessionOrder.value = "";
      sessionStart.value = "";
      sessionEnd.value = "";
      sessionNotes.value = "";
      sessionDeleteBtn.classList.add("d-none");
      sessionFormTitle.textContent = "Add Session";
      sessionFormStatus.innerHTML = "";
    }

    document.getElementById("addSessionBtn")?.addEventListener("click", () => {
      resetSessionForm();
      openPanel(sessionFormPanel, sessionLabel);
    });

    document.querySelectorAll(".session-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        sessionEditId.value = btn.dataset.id;
        sessionLabel.value = btn.dataset.label || "";
        sessionOrder.value = btn.dataset.order || "";
        sessionStart.value = btn.dataset.start || "";
        sessionEnd.value = btn.dataset.end || "";
        sessionNotes.value = btn.dataset.notes || "";
        sessionDeleteBtn.classList.remove("d-none");
        sessionFormTitle.textContent = `Edit — ${btn.dataset.label}`;
        sessionFormStatus.innerHTML = "";
        openPanel(sessionFormPanel);
      });
    });

    [sessionCancelBtn, sessionFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(sessionFormPanel)),
    );

    bindTimeInput("sessionStart");
    bindTimeInput("sessionEnd");

    sessionSaveBtn.addEventListener("click", () =>
      withSpinner(sessionSaveBtn, async () => {
        if (
          !sessionLabel.value.trim() ||
          !sessionStart.value ||
          !sessionEnd.value
        ) {
          showAlert(sessionFormStatus, "Label, start, and end are required.");
          return;
        }
        const id = sessionEditId.value ? Number(sessionEditId.value) : null;
        const method = id ? "PUT" : "POST";
        const url = id
          ? `/oversight/tools/timelines/sessions/${id}`
          : "/oversight/tools/timelines/sessions";

        const parsedSessionStart = validateTimeInput("sessionStart");
        const parsedSessionEnd   = validateTimeInput("sessionEnd");
        if (!parsedSessionStart || !parsedSessionEnd) {
          showAlert(sessionFormStatus, "Please correct the highlighted time fields.");
          return;
        }

        try {
          await apiFetch(url, method, {
            convention_day_id: Number(sessionDayId.value),
            label: sessionLabel.value.trim(),
            session_order: sessionOrder.value ? Number(sessionOrder.value) : 0,
            start_time: parsedSessionStart,
            end_time: parsedSessionEnd,
            notes: sessionNotes.value.trim() || null,
          });
          if (id) storeLastAccordion(id);
          window.location.reload();
        } catch (err) {
          showAlert(sessionFormStatus, err.message);
        }
      }),
    );

    sessionDeleteBtn.addEventListener("click", async () => {
      const id = Number(sessionEditId.value);
      if (!id || !confirm("Delete this session and ALL its shifts, assignments, alert history, attendance, and invitations?")) return;
      try {
        await apiFetch(`/oversight/tools/timelines/sessions/${id}`, "DELETE");
        window.location.reload();
      } catch (err) {
        showAlert(sessionFormStatus, err.message);
      }
    });
  }

  // ── Shifts ────────────────────────────────────────────────────────────

  const shiftFormPanel = document.getElementById("shiftFormPanel");
  if (shiftFormPanel) {
    const shiftFormTitle = document.getElementById("shiftFormTitle");
    const shiftFormStatus = document.getElementById("shiftFormStatus");
    const shiftEditId = document.getElementById("shiftEditId");
    const shiftSessionId = document.getElementById("shiftSessionId");
    const shiftIsMeeting = document.getElementById("shiftIsMeeting");
    const shiftDeptGroup = document.getElementById("shiftDeptGroup");
    const shiftLabel = document.getElementById("shiftLabel");
    const shiftStart = document.getElementById("shiftStart");
    const shiftEnd = document.getElementById("shiftEnd");
    const shiftSmsCode = document.getElementById("shiftSmsCode");
    const shiftSmsCodeHint = document.getElementById("shiftSmsCodeHint");
    const shiftInvitable = document.getElementById("shiftInvitable");
    const shiftNotes = document.getElementById("shiftNotes");
    const shiftSaveBtn = document.getElementById("shiftSaveBtn");
    const shiftCancelBtn = document.getElementById("shiftCancelBtn");
    const shiftDeleteBtn = document.getElementById("shiftDeleteBtn");
    const shiftFormClose = document.getElementById("shiftFormClose");
    const shiftDoubleBookingGroup = document.getElementById("shiftDoubleBookingGroup");
    const shiftAllowDoubleBooking = document.getElementById("shiftAllowDoubleBooking");
    const shiftDoubleBookingCrews = document.getElementById("shiftDoubleBookingCrews");
    const shiftAllowSameCrew = document.getElementById("shiftAllowSameCrew");
    /** @type {HTMLInputElement[]} */
    const shiftDoubleBookingBoxes = Array.from(
      document.querySelectorAll(".shift-double-booking-crew"),
    );

    /**
     * Show the double-booking crew list only while the switch is on (3.1.0).
     * @returns {void}
     */
    function syncDoubleBookingList() {
      shiftDoubleBookingCrews?.classList.toggle(
        "d-none",
        !shiftAllowDoubleBooking?.checked,
      );
    }

    /**
     * Grey out the shift's own crew in the double-booking list (3.1.0): it
     * follows the Scheduler Dept picker; overlaps within the own crew use
     * the separate same-crew switch.
     * @returns {void}
     */
    function markOwnCrew() {
      const own = document.getElementById("shiftDepartment")?.value || "";
      for (const box of shiftDoubleBookingBoxes) {
        const isOwn = own !== "" && box.value === own;
        box.disabled = isOwn;
        if (isOwn) box.checked = false;
        box.closest(".form-check")
          ?.querySelector(".shift-own-crew-note")
          ?.classList.toggle("d-none", !isOwn);
      }
    }

    /**
     * Load a shift's double-booking settings into the form (3.1.0).
     * @param {number[]} ids - Other crews' scheduler_categories ids; empty = none.
     * @param {boolean} [sameCrew] - Overlapping shifts of the own crew allowed.
     * @returns {void}
     */
    function setDoubleBooking(ids, sameCrew = false) {
      const wanted = new Set(ids.map(String));
      for (const box of shiftDoubleBookingBoxes) box.checked = wanted.has(box.value);
      if (shiftAllowDoubleBooking) shiftAllowDoubleBooking.checked = wanted.size > 0;
      if (shiftAllowSameCrew) shiftAllowSameCrew.checked = sameCrew;
      syncDoubleBookingList();
      markOwnCrew();
    }

    /**
     * The other crews ticked in the form, or none when the switch is off (3.1.0).
     * @returns {number[]}
     */
    function getDoubleBooking() {
      if (!shiftAllowDoubleBooking?.checked) return [];
      return shiftDoubleBookingBoxes
        .filter((b) => b.checked && !b.disabled)
        .map((b) => Number(b.value));
    }

    document.getElementById("shiftDepartment")?.addEventListener("change", markOwnCrew);

    shiftAllowDoubleBooking?.addEventListener("change", syncDoubleBookingList);

    /** Convention date (YYYY-MM-DD) for the currently open add-shift form. */
    let shiftContextDate = "";

    /**
     * True when the SMS code field's current value was placed by auto-suggest.
     * Cleared on any manual keystroke so the user's input is never overwritten.
     * @type {boolean}
     */
    let codeAutoSuggested = false;

    /**
     * Fetch a suggested SMS code from the server and populate the code field
     * when the user has not already typed their own value.
     *
     * Runs only in add mode (shiftEditId empty). Skips when:
     *  - No department is selected
     *  - No convention date is stored for this form session
     *  - The field already contains a manually-entered value
     *
     * @returns {Promise<void>}
     */
    /**
     * Fetch a suggested SMS code from the server and populate the code field
     * when the user has not already typed their own value.
     *
     * Handles two paths:
     *  - Meeting shifts: passes is_meeting=true; no department needed.
     *  - Crew shifts:    passes department; bails if none selected.
     *
     * Runs only in add mode (shiftEditId empty).
     *
     * @returns {Promise<void>}
     */
    async function refreshSmsCodeSuggestion() {
      if (shiftEditId.value) return;
      if (!shiftContextDate) return;

      // Don't overwrite a value the user typed themselves
      if (!codeAutoSuggested && shiftSmsCode.value.trim() !== "") return;

      const isMeeting = shiftIsMeeting?.checked || false;
      const deptVal = document.getElementById("shiftDepartment")?.value || "";

      if (!isMeeting && !deptVal) return;

      try {
        const params = new URLSearchParams({ conventionDate: shiftContextDate });
        if (isMeeting) {
          params.set("is_meeting", "true");
        } else {
          params.set("category_id", deptVal);
        }
        const res = await fetch(`/api/shifts/suggest-code?${params}`);
        const data = await res.json();
        if (data.success && data.code) {
          shiftSmsCode.value = data.code;
          codeAutoSuggested = true;
          shiftSmsCodeHint?.classList.remove("d-none");
        }
      } catch {
        // Silent — suggestion is best-effort
      }
    }

    // Re-suggest when department changes (add mode only)
    document.getElementById("shiftDepartment")?.addEventListener("change", () => {
      if (!shiftEditId.value) refreshSmsCodeSuggestion();
    });

    // Meeting toggle — show/hide dept group and double booking, and re-suggest
    shiftIsMeeting?.addEventListener("change", () => {
      const isMeeting = shiftIsMeeting.checked;
      shiftDeptGroup?.classList.toggle("d-none", isMeeting);
      shiftDoubleBookingGroup?.classList.toggle("d-none", isMeeting);
      if (!shiftEditId.value) {
        codeAutoSuggested = false;
        shiftSmsCode.value = "";
        shiftSmsCodeHint?.classList.add("d-none");
        refreshSmsCodeSuggestion();
      }
    });

    // User typing in the code field takes ownership — stop auto-suggesting
    shiftSmsCode.addEventListener("input", () => {
      codeAutoSuggested = false;
      shiftSmsCodeHint?.classList.add("d-none");
    });

    /**
     * Reset the shift form to a clean add-mode state.
     */
    function resetShiftForm() {
      shiftEditId.value = "";
      shiftSessionId.value = "";
      if (shiftIsMeeting) shiftIsMeeting.checked = false;
      shiftDeptGroup?.classList.remove("d-none");
      shiftLabel.value = "";
      shiftStart.value = "";
      shiftEnd.value = "";
      shiftSmsCode.value = "";
      shiftNotes.value = "";
      shiftInvitable.checked = false;
      shiftDoubleBookingGroup?.classList.remove("d-none");
      setDoubleBooking([]);
      codeAutoSuggested = false;
      shiftSmsCodeHint?.classList.add("d-none");
      const shiftDepartment = document.getElementById("shiftDepartment");
      if (shiftDepartment) shiftDepartment.value = "";
      markOwnCrew();
      shiftDeleteBtn.classList.add("d-none");
      shiftFormTitle.textContent = "Add Shift";
      shiftFormStatus.innerHTML = "";
    }


    document.querySelectorAll(".add-shift-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        resetShiftForm();
        shiftSessionId.value = btn.dataset.sessionId;
        shiftContextDate = btn.dataset.conventionDate || "";
        openPanel(shiftFormPanel, shiftLabel);
        // Fire suggestion immediately if a department is already selected
        // (covers browser state restoration / repeated opens).
        refreshSmsCodeSuggestion();
      });
    });

    document.querySelectorAll(".shift-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const isMtg = btn.dataset.isMeeting === "true";
        shiftEditId.value = btn.dataset.id;
        shiftSessionId.value = btn.dataset.sessionId;
        if (shiftIsMeeting) shiftIsMeeting.checked = isMtg;
        shiftDeptGroup?.classList.toggle("d-none", isMtg);
        shiftLabel.value = btn.dataset.label || "";
        shiftStart.value = btn.dataset.start || "";
        shiftEnd.value = btn.dataset.end || "";
        shiftSmsCode.value = btn.dataset.smsCode || "";
        shiftNotes.value = btn.dataset.notes || "";
        shiftInvitable.checked = btn.dataset.invitable === "true";
        shiftDoubleBookingGroup?.classList.toggle("d-none", isMtg);
        setDoubleBooking(
          String(btn.dataset.doubleBooking || "")
            .split(",")
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0),
          btn.dataset.sameCrew === "true",
        );
        codeAutoSuggested = false;
        shiftSmsCodeHint?.classList.add("d-none");
        const shiftDeptSel = document.getElementById("shiftDepartment");
        if (shiftDeptSel) shiftDeptSel.value = btn.dataset.categoryId || "";
        markOwnCrew();
        shiftDeleteBtn.classList.remove("d-none");
        shiftFormTitle.textContent = `Edit Shift — ${btn.dataset.label}`;
        shiftFormStatus.innerHTML = "";
        openPanel(shiftFormPanel);
      });
    });

    [shiftCancelBtn, shiftFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(shiftFormPanel)),
    );
    shiftFormPanel.addEventListener("hidden.bs.modal", () => {
      pendingSlotConfirm = null;
    });

    bindTimeInput("shiftStart");
    bindTimeInput("shiftEnd");

    shiftSaveBtn.addEventListener("click", () =>
      withSpinner(shiftSaveBtn, async () => {
        const isMeeting = shiftIsMeeting?.checked || false;
        const deptVal = document.getElementById("shiftDepartment")?.value || "";

        if (!shiftLabel.value.trim() || !shiftStart.value || !shiftEnd.value) {
          showAlert(shiftFormStatus, "Label, start, and end are required.");
          return;
        }
        if (!isMeeting && !deptVal) {
          showAlert(shiftFormStatus, "Department is required for crew shifts.");
          return;
        }

        const id = shiftEditId.value ? Number(shiftEditId.value) : null;
        const method = id ? "PUT" : "POST";
        const url = id
          ? `/oversight/tools/timelines/shifts/${id}`
          : "/oversight/tools/timelines/shifts";

        const parsedShiftStart = validateTimeInput("shiftStart");
        const parsedShiftEnd   = validateTimeInput("shiftEnd");
        if (!parsedShiftStart || !parsedShiftEnd) {
          showAlert(shiftFormStatus, "Please correct the highlighted time fields.");
          return;
        }

        const shiftBody = {
          session_id:    Number(shiftSessionId.value),
          label:         shiftLabel.value.trim(),
          start_time:    parsedShiftStart,
          end_time:      parsedShiftEnd,
          category_id:   isMeeting ? null : (Number(deptVal) || null),
          sms_code:      shiftSmsCode.value.trim().toUpperCase() || null,
          notes:         shiftNotes.value.trim() || null,
          invitable:       shiftInvitable.checked,
          is_meeting:      isMeeting,
          // Crews this shift may overlap with in the Scheduler (3.1.0).
          double_booking_category_ids: isMeeting ? [] : getDoubleBooking(),
          allow_same_crew: isMeeting ? false : !!shiftAllowSameCrew?.checked,
        };

        try {
          if (id) {
            // Edits can take people off the Scheduler: ask first (3.1.0).
            if (!(await putWithSlotCheck(url, shiftBody, shiftFormStatus))) return;
          } else {
            await apiFetch(url, method, shiftBody);
          }
          window.location.reload();
        } catch (err) {
          showAlert(shiftFormStatus, err.message);
        }
      }),
    );

    shiftDeleteBtn.addEventListener("click", async () => {
      const id = Number(shiftEditId.value);
      if (
        !id ||
        !confirm("Delete this shift and ALL its assignments, alert history, attendance, and invitations?")
      )
        return;
      try {
        await apiFetch(`/oversight/tools/timelines/shifts/${id}`, "DELETE");
        storeLastAccordion(shiftSessionId.value);
        window.location.reload();
      } catch (err) {
        showAlert(shiftFormStatus, err.message);
      }
    });
  }

  // ── Schedule Assignments ──────────────────────────────────────────────

  const assignFormPanel = document.getElementById("assignFormPanel");
  if (assignFormPanel) {
    let assignContextSessionId = "";
    const assignFormTitle = document.getElementById("assignFormTitle");
    const assignFormStatus = document.getElementById("assignFormStatus");
    const assignShiftId = document.getElementById("assignShiftId");
    const assignEditId = document.getElementById("assignEditId");
    const assignLocTask = document.getElementById("assignLocationTask");
    const assignLocationNote = document.getElementById("assignLocationNote");
    const assignNotes = document.getElementById("assignNotes");
    const assignSaveBtn = document.getElementById("assignSaveBtn");
    const assignSaveBtnLabel = document.getElementById("assignSaveBtnLabel");
    const assignCancelBtn = document.getElementById("assignCancelBtn");
    const assignFormClose = document.getElementById("assignFormClose");
    const assignRoles = document.getElementById("assignRoles");
    const assignAddRoleBtn = document.getElementById("assignAddRoleBtn");
    const assignRolesTotal = document.getElementById("assignRolesTotal");

    /**
     * The department's active crew roles (3.4.0), from #timelinesCrewRolesJson.
     * @type {Array<{ id: number, categoryId: number|null, name: string,
     *                shortLabel: string, tier: string, defaultCount: number }>}
     */
    const crewRoles = (() => {
      try {
        const list = JSON.parse(document.getElementById("timelinesCrewRolesJson")?.textContent || "[]");
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    })();
    const TIER_RANK = { lead: 0, assistant: 1, member: 2 };

    /** Crew of the shift the form is open for. @type {number|null} */
    let assignCategoryId = null;

    /**
     * Roles the location form offers for a crew: its own, then the
     * department-wide ones; leads first.
     *
     * @param {number|null} categoryId
     * @returns {typeof crewRoles}
     */
    function rolesForCrew(categoryId) {
      return crewRoles
        .filter((r) => r.categoryId === categoryId || r.categoryId === null)
        .sort(
          (a, b) =>
            (a.categoryId === null) - (b.categoryId === null) ||
            TIER_RANK[a.tier] - TIER_RANK[b.tier],
        );
    }

    /**
     * Number input for a role row.
     *
     * @param {string} cls
     * @param {number|null} value
     * @param {string} label - Accessible name.
     * @returns {HTMLInputElement}
     */
    function numInput(cls, value, label) {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = "999";
      input.className = `form-control form-control-sm ${cls}`;
      input.value = value != null && value !== 0 ? String(value) : value === 0 ? "0" : "";
      input.setAttribute("aria-label", label);
      input.addEventListener("input", updateRolesTotal);
      return input;
    }

    /**
     * Add one role row to the location form (3.4.0).
     *
     * @param {{ role_id?: number, min?: number, target?: number, max?: number }} [row]
     * @returns {void}
     */
    function addRoleRow(row = {}) {
      const options = rolesForCrew(assignCategoryId);
      const tr = document.createElement("tr");
      const tdRole = document.createElement("td");
      const select = document.createElement("select");
      select.className = "form-select form-select-sm assign-role-id";
      select.setAttribute("aria-label", "Role");
      for (const r of options) {
        const opt = document.createElement("option");
        opt.value = String(r.id);
        opt.textContent = r.categoryId === null ? `${r.name} (${r.shortLabel}) — department` : `${r.name} (${r.shortLabel})`;
        select.append(opt);
      }
      // A role no longer offered (retired, or another crew's) stays visible.
      if (row.role_id && !options.some((r) => r.id === row.role_id)) {
        const opt = document.createElement("option");
        opt.value = String(row.role_id);
        opt.textContent = "Retired role (remove or change)";
        select.append(opt);
      }
      if (row.role_id) select.value = String(row.role_id);
      select.addEventListener("change", updateRolesTotal);
      tdRole.append(select);

      const cells = [
        numInput("assign-role-min", row.min ?? null, "Min"),
        numInput("assign-role-target", row.target ?? null, "Target"),
        numInput("assign-role-max", row.max ?? null, "Max"),
      ].map((input) => {
        const td = document.createElement("td");
        td.className = "assign-role-num";
        td.append(input);
        return td;
      });

      const tdRemove = document.createElement("td");
      tdRemove.className = "text-end";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-outline-danger btn-sm";
      remove.setAttribute("aria-label", "Remove this role");
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-xmark";
      remove.append(icon);
      remove.addEventListener("click", () => {
        tr.remove();
        updateRolesTotal();
      });
      tdRemove.append(remove);

      tr.append(tdRole, ...cells, tdRemove);
      assignRoles.append(tr);
      updateRolesTotal();
    }

    /**
     * The role rows as the server takes them: Max defaults to Target (or
     * Min) when left empty. Blank numbers count as 0.
     *
     * @returns {Array<{ role_id: number, min: number, target: number, max: number }>}
     */
    function collectRoles() {
      return Array.from(assignRoles.querySelectorAll("tr")).map((tr) => {
        const val = (cls) => {
          const v = tr.querySelector(`.${cls}`)?.value ?? "";
          return v === "" ? null : Math.max(0, Number(v) || 0);
        };
        const min = val("assign-role-min") ?? 0;
        const target = val("assign-role-target") ?? min;
        const max = val("assign-role-max") ?? Math.max(target, min);
        return {
          role_id: Number(tr.querySelector(".assign-role-id")?.value),
          min,
          target,
          max,
        };
      }).filter((r) => r.role_id > 0);
    }

    /**
     * Show the location's totals under the role rows.
     *
     * @returns {void}
     */
    function updateRolesTotal() {
      const rows = collectRoles();
      const sum = (k) => rows.reduce((t, r) => t + r[k], 0);
      assignRolesTotal.textContent = rows.length
        ? `Location total: Min ${sum("min")} · Target ${sum("target")} · Max ${sum("max")} seats`
        : "No seats: this location won't show in the Scheduler.";
    }

    /**
     * Fill the role rows: an existing location's, or for a new one the
     * crew's roles that have a default count, plus one empty row of its
     * first member role.
     *
     * @param {Array<{ role_id: number, min: number, target: number, max: number }>|null} rows
     * @returns {void}
     */
    function fillRoleRows(rows) {
      assignRoles.replaceChildren();
      if (rows) {
        rows.forEach((r) => addRoleRow(r));
      } else {
        const options = rolesForCrew(assignCategoryId);
        options
          .filter((r) => r.categoryId !== null && r.defaultCount > 0)
          .forEach((r) => addRoleRow({ role_id: r.id, min: r.defaultCount, target: r.defaultCount, max: r.defaultCount }));
        const member = options.find((r) => r.tier === "member");
        if (member) addRoleRow({ role_id: member.id });
      }
      updateRolesTotal();
    }

    assignAddRoleBtn.addEventListener("click", () => {
      const used = new Set(collectRoles().map((r) => r.role_id));
      const next = rolesForCrew(assignCategoryId).find((r) => !used.has(r.id));
      addRoleRow(next ? { role_id: next.id } : {});
    });

    document.querySelectorAll(".add-assignment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        assignEditId.value = "";
        assignShiftId.value = btn.dataset.shiftId;
        assignContextSessionId =
          btn.closest(".accordion-item")?.id?.replace("session-block-", "") ||
          "";
        assignLocTask.disabled = false;
        assignLocTask.value = "";
        assignLocationNote.classList.add("d-none");
        assignCategoryId = btn.dataset.categoryId ? Number(btn.dataset.categoryId) : null;
        fillRoleRows(null);
        assignNotes.value = "";
        assignFormStatus.innerHTML = "";
        assignFormTitle.textContent = `Assign to: ${btn.dataset.shiftLabel}`;
        assignSaveBtnLabel.textContent = "Assign";
        openPanel(assignFormPanel, assignLocTask);
      });
    });

    document.querySelectorAll(".edit-assignment-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        assignEditId.value = btn.dataset.assignmentId;
        assignContextSessionId =
          btn.closest(".accordion-item")?.id?.replace("session-block-", "") ||
          "";
        assignShiftId.value = "";
        assignLocTask.disabled = true;
        assignLocationNote.classList.remove("d-none");
        assignCategoryId = btn.dataset.categoryId ? Number(btn.dataset.categoryId) : null;
        let rows = [];
        try {
          rows = JSON.parse(btn.dataset.roles || "[]");
        } catch {
          rows = [];
        }
        fillRoleRows(Array.isArray(rows) ? rows : []);
        assignNotes.value = btn.dataset.notes || "";
        assignFormStatus.innerHTML = "";
        assignFormTitle.textContent = `Edit — ${btn.dataset.locationName}${btn.dataset.shiftLabel ? ` (${btn.dataset.shiftLabel})` : ""}`;
        assignSaveBtnLabel.textContent = "Save";
        openPanel(assignFormPanel, assignRoles.querySelector("input") || assignNotes);
      });
    });

    [assignCancelBtn, assignFormClose].forEach((el) =>
      el.addEventListener("click", () => closePanel(assignFormPanel)),
    );
    assignFormPanel.addEventListener("hidden.bs.modal", () => {
      pendingSlotConfirm = null;
    });

    assignSaveBtn.addEventListener("click", () =>
      withSpinner(assignSaveBtn, async () => {
        const editId = assignEditId.value ? Number(assignEditId.value) : null;

        if (editId) {
          // Edit mode — the location's seats by role (3.4.0) and notes.
          // Fewer seats can take people off the Scheduler: ask first (3.1.0).
          try {
            const saved = await putWithSlotCheck(
              `/oversight/tools/timelines/assignments/${editId}`,
              {
                roles: collectRoles(),
                notes: assignNotes.value.trim() || null,
              },
              assignFormStatus,
            );
            if (!saved) return;
            storeLastAccordion(assignContextSessionId);
            window.location.reload();
          } catch (err) {
            showAlert(assignFormStatus, err.message);
          }
          return;
        }

        // Create mode — one POST per selected location
        const selected = Array.from(assignLocTask.selectedOptions).map((o) =>
          Number(o.value),
        );
        if (selected.length === 0) {
          showAlert(assignFormStatus, "Please select at least one location.");
          return;
        }
        try {
          await Promise.all(
            selected.map((locationTaskId) =>
              apiFetch("/oversight/tools/timelines/assignments", "POST", {
                shift_id: Number(assignShiftId.value),
                location_task_id: locationTaskId,
                roles: collectRoles(),
                notes: assignNotes.value.trim() || null,
              }),
            ),
          );
          storeLastAccordion(assignContextSessionId);
          window.location.reload();
        } catch (err) {
          showAlert(assignFormStatus, err.message);
        }
      }),
    );

    // Remove assignment badges inline
    document.querySelectorAll(".remove-assignment-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.dataset.assignmentId);
        if (!id || !confirm("Remove this location/task from the shift?"))
          return;
        const sessionIdForRestore =
          btn.closest(".accordion-item")?.id?.replace("session-block-", "") ||
          "";
        try {
          await apiFetch(
            `/oversight/tools/timelines/assignments/${id}`,
            "DELETE",
          );
          storeLastAccordion(sessionIdForRestore);
          window.location.reload();
        } catch (err) {
          console.error("[timelines] remove assignment error:", err);
          alert("Failed to remove assignment — please try again.");
        }
      });
    });
  }
  // ── Shift invitable toggle ────────────────────────────────────────────

  /**
   * Wire the invitable toggle buttons on shift cards.
   * Fires a PATCH to flip the flag, then reloads to reflect the new state.
   * Stores the parent session accordion so it reopens after reload.
   */
  document.querySelectorAll(".shift-invitable-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.id);
      const current = btn.dataset.invitable === "true";
      const invitable = !current;

      const sessionId =
        btn.closest(".accordion-item")?.id?.replace("session-block-", "") || "";

      try {
        await apiFetch(
          `/oversight/tools/timelines/shifts/${id}/invitable`,
          "PATCH",
          { invitable },
        );
        storeLastAccordion(sessionId);
        window.location.reload();
      } catch (err) {
        console.error("[timelines] invitable toggle error:", err);
        alert("Failed to update invitable status — please try again.");
      }
    });
  });
  // Apply color swatches — inline style attributes are blocked by CSP,
  // so background color is set via JS from data-color attributes.
  document.querySelectorAll(".et-color-swatch").forEach((el) => {
    el.style.backgroundColor = el.dataset.color || "#6c757d";
  });

  // Apply shift card border colors from data-shift-color attributes.
  document.querySelectorAll(".shift-card").forEach((el) => {
    el.style.setProperty(
      "--shift-border-color",
      el.dataset.shiftColor || "#6c757d",
    );
  });

  // Apply shift badge background colors from data-badge-color attributes.
  document.querySelectorAll(".shift-badge").forEach((el) => {
    el.style.setProperty("--badge-color", el.dataset.badgeColor || "#6c757d");
  });
  // ── Date / time display formatting ───────────────────────────────────
  // EJS emits raw mssql values into data-raw attributes.
  // We format them here to keep all JS out of the template.

  document.querySelectorAll(".fmt-time").forEach((el) => {
    el.textContent = fmtTime(el.dataset.raw);
  });

  document.querySelectorAll(".fmt-date").forEach((el) => {
    el.textContent = fmtDate(el.dataset.raw);
  });

  // Fix <input type="time"> pre-fill values on edit buttons.
  // data-start / data-end are ISO strings from mssql — convert to HH:MM.
  document.querySelectorAll("[data-start]").forEach((el) => {
    el.dataset.start = fmtTimeInput(el.dataset.start);
  });
  document.querySelectorAll("[data-end]").forEach((el) => {
    el.dataset.end = fmtTimeInput(el.dataset.end);
  });

  // ── Rendezvous point buttons ──────────────────────────────────────

  /**
   * Toggle the "set" state class on a rendezvous pin icon based on
   * whether a rendezvous point exists in the cache for its assignment.
   *
   * @param {HTMLElement} btn - The .rv-assignment-btn element.
   * @returns {void}
   */
  function syncRvPinState(btn) {
    const icon = btn.querySelector(".rv-pin-icon");
    if (!icon) return;
    const assignmentId = Number(btn.dataset.assignmentId);
    const isSet = !!getCachedRendezvous(assignmentId);
    icon.classList.toggle("rv-pin-icon--set", isSet);
  }

  const rvButtons = document.querySelectorAll(".rv-assignment-btn");
  const rvDayId = Number(document.getElementById("addSessionBtn")?.dataset.dayId);

  if (rvButtons.length && rvDayId) {
    preloadRendezvousForDay(rvDayId).then(() => {
      rvButtons.forEach(syncRvPinState);
    });
  }

  rvButtons.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const assignmentId = Number(btn.dataset.assignmentId);
      const locationName = btn.dataset.locationName || "Location";
      const shiftLabel = btn.dataset.shiftLabel || "Shift";
      const convDate = btn.dataset.conventionDate || "";

      // Parse start time — mssql TIME comes as ISO epoch string
      let startTime = "";
      const raw = btn.dataset.startTime;
      if (raw) {
        const d = new Date(raw);
        if (!isNaN(d.valueOf())) {
          startTime = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
        } else {
          startTime = String(raw).slice(0, 5);
        }
      }

      const canManageRendezvous = window.AppPermissions?.can("rendezvous.manage") === true;
      openRendezvousPanel({
        assignmentId,
        shiftLabel,
        locationName,
        startTime,
        conventionDate: convDate,
        // Rendezvous editing is its own permission (phase 3d-4).
        canCreate: canManageRendezvous,
        canEdit: canManageRendezvous,
        canDelete: canManageRendezvous,
        anchorX: e.clientX,
        anchorY: e.clientY,
        onUpdate: () => syncRvPinState(btn),
      });
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") dismissRendezvousPanel();
  });
});
