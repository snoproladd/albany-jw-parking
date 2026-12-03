/**
 * @file public/js/crewsEditor.js
 * @description Department Settings → Crews (3.16.1; moved from the Crews
 * page, timelines.js, where it was the "event-types" view): the crew
 * list, the Add / Edit Crew form (name, short label, icon, colour, order,
 * texts and schedules, the long-stretch limit), the Restricted / Open
 * switch and the Schedule Access box for restricted crews.
 *
 * Markup: views/partials/crewsPanel.ejs. Saves reload the page (the hash
 * keeps the Crews tab open). A crew row's Roles button opens that crew on
 * the Roles tab (public/js/crewRoles.js).
 */

const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";

/**
 * Render an inline status alert. The message is the app's own text or a
 * server error string.
 *
 * @param {HTMLElement} el
 * @param {string} msg
 * @param {'danger'|'success'|'warning'} [type]
 * @returns {void}
 */
function showAlert(el, msg, type = "danger") {
    const icon = type === "success" ? "circle-check" : "triangle-exclamation";
    const box = document.createElement("div");
    box.className = `alert alert-${type} alert-dismissible fade show py-2`;
    box.setAttribute("role", "alert");
    const i = document.createElement("i");
    i.className = `fa-solid fa-${icon} me-2`;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn-close";
    close.setAttribute("data-bs-dismiss", "alert");
    close.setAttribute("aria-label", "Close");
    box.append(i, String(msg), close);
    el.replaceChildren(box);
}

/**
 * JSON request; returns the parsed answer or throws with the server's message.
 *
 * @param {string} url
 * @param {'POST'|'PUT'|'DELETE'|'PATCH'} method
 * @param {object} [body]
 * @returns {Promise<object>}
 */
async function apiFetch(url, method, body) {
    const resp = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.success) throw new Error(data.error || "Request failed.");
    return data;
}

/**
 * Show a spinner on a button while an async op runs, then restore it.
 *
 * @param {HTMLButtonElement} btn
 * @param {() => Promise<void>} fn
 * @returns {Promise<void>}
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

/**
 * Open a form modal, focusing an optional element once it is shown.
 *
 * @param {HTMLElement} panel
 * @param {HTMLElement|null} [focusEl]
 * @returns {void}
 */
function openPanel(panel, focusEl = null) {
    if (focusEl) panel.addEventListener("shown.bs.modal", () => focusEl.focus(), { once: true });
    bootstrap.Modal.getOrCreateInstance(panel).show();
}

/**
 * Close a form modal.
 *
 * @param {HTMLElement} panel
 * @returns {void}
 */
function closePanel(panel) {
    bootstrap.Modal.getOrCreateInstance(panel).hide();
}

/**
 * Wire the Crews tab: the crew form, the Restricted switch, Schedule
 * Access, the colour swatches and the Roles buttons.
 *
 * @returns {void}
 */
function initCrews() {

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

    // Colour swatches: inline style attributes are blocked by CSP, so the
    // colour is set from data-color.
    document.querySelectorAll(".et-color-swatch").forEach((el) => {
        /** @type {HTMLElement} */ (el).style.backgroundColor = /** @type {HTMLElement} */ (el).dataset.color || "#6c757d";
    });

    // A crew's Roles button (3.16.1): open that crew on the Roles tab.
    document.querySelectorAll(".crew-roles-link").forEach((btn) => {
        btn.addEventListener("click", () => {
            const id = /** @type {HTMLElement} */ (btn).dataset.id || "department";
            document.dispatchEvent(new CustomEvent("roles:open", { detail: { crewId: id } }));
        });
    });
}

if (document.getElementById("etFormPanel")) initCrews();
