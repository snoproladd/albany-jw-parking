/**
 * @file public/js/crewRoles.js
 * @description Department Settings → Roles (3.16.1; was the Crews page's
 * Roles box, 3.4.0): each crew's roles — the seats on its shifts — and the
 * department-wide roles any crew can use, with a crew's own duties text for
 * those (2026-12-04: a small closed list, not a second table; 3.16.2: with
 * a "Not needed" switch per crew), in one accordion under the department's
 * standards. 3.16.3: roles are put in order by dragging their handle (or
 * its arrow keys) within their tier; there is no Order box any more.
 *
 * A role has a name and a short label (shown in texts, e.g. "K"), a tier
 * underneath (lead / assistant / member: what the app does with it —
 * leader rows, contacts, analysis), duties, an optional requirement (a
 * permission or a position; the Scheduler won't seat someone without it), a
 * default count (seats a new location gets), a colour (default: the
 * crew's), an order, an active switch, and (3.16.0) its standards: the
 * department's, or its own when "Use department standards" is off. 3.24.0:
 * the list says in words who a role's own standards let serve, and that they
 * replace the department's; saving own standards that ask for no standing
 * asks first.
 *
 * One roles panel (views/partials/rolesPanel.ejs) moves into whichever
 * crew section of the accordion is opened. Reads and saves through
 * /api/crew-roles and /api/department/roles/:id/standards. Retired roles
 * are hidden unless "Show retired roles" is on; shown, the ones not used
 * this year can be ticked and deleted. Opened on a crew by ?roles=<crew id
 * or "department"> (Scheduler links) or a "roles:open" event (the Crews
 * tab's Roles buttons). Built with textContent, so names are never parsed
 * as HTML.
 */

import { mountWaysEditor, getDepartmentWays, confirmWays } from "./roleStandardsEditor.js";
import { normalizeWays, waysInWords } from "./roleStandardsCore.js";

const panel = document.getElementById("crewRolesPanel");

if (panel) {
    const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || "";
    const introEl = document.getElementById("crewRolesIntro");
    const statusEl = document.getElementById("crewRolesStatus");
    const listEl = document.getElementById("crewRolesList");
    const sharedEl = document.getElementById("crewRolesShared");
    const addBtn = document.getElementById("crewRoleAddBtn");
    const form = /** @type {HTMLFormElement} */ (document.getElementById("crewRoleForm"));
    const formTitle = document.getElementById("crewRoleFormTitle");
    const f = {
        id: /** @type {HTMLInputElement} */ (document.getElementById("crRoleId")),
        name: /** @type {HTMLInputElement} */ (document.getElementById("crName")),
        short: /** @type {HTMLInputElement} */ (document.getElementById("crShort")),
        tier: /** @type {HTMLSelectElement} */ (document.getElementById("crTier")),
        defaultCount: /** @type {HTMLInputElement} */ (document.getElementById("crDefaultCount")),
        duties: /** @type {HTMLTextAreaElement} */ (document.getElementById("crDuties")),
        reqKind: /** @type {HTMLSelectElement} */ (document.getElementById("crReqKind")),
        reqPermission: /** @type {HTMLSelectElement} */ (document.getElementById("crReqPermission")),
        reqPermissionWrap: document.getElementById("crReqPermissionWrap"),
        reqPosition: /** @type {HTMLSelectElement} */ (document.getElementById("crReqPosition")),
        reqPositionWrap: document.getElementById("crReqPositionWrap"),
        color: /** @type {HTMLInputElement} */ (document.getElementById("crColor")),
        crewColor: /** @type {HTMLInputElement} */ (document.getElementById("crCrewColor")),
        active: /** @type {HTMLInputElement} */ (document.getElementById("crActive")),
        cancel: document.getElementById("crewRoleCancelBtn"),
        save: /** @type {HTMLButtonElement} */ (document.getElementById("crewRoleSaveBtn")),
        useDept: /** @type {HTMLInputElement} */ (document.getElementById("crUseDeptStandards")),
        deptSummary: document.getElementById("crDeptStandardsSummary"),
        own: document.getElementById("crOwnStandards"),
    };
    /** The role form's own-standards editor while it is open (3.16.1). @type {{ getWays: () => any[] }|null} */
    let ownEditor = null;
    /** Where the own editor starts for the role in the form. @type {any[]} */
    let formRoleWays = [];
    /** The role in the form (null = adding one). @type {any|null} */
    let formRole = null;
    /** The form's standards when it was opened, to ask only about changed ones (3.24.0). */
    let formStandardsStart = "";

    const TIER_LABEL = { lead: "Lead", assistant: "Assistant", member: "Member" };
    const TIER_RANK = { lead: 0, assistant: 1, member: 2 };

    /** The crew the box is open for; null = department-wide roles. @type {{ id: number, name: string, color: string }|null} */
    let crew = null;
    /** Last /api/crew-roles answer. @type {any} */
    let data = null;
    /** Something was saved; reload the page when the box closes. */
    let changed = false;
    /** Show retired roles in the list (3.16.0: hidden unless asked; kept while the page is open). */
    let showRetired = false;
    /** Retired roles ticked for Delete checked (3.16.0). @type {Set<number>} */
    const toDelete = new Set();
    /** The Delete checked button, when shown. @type {HTMLButtonElement|null} */
    let deleteBtn = null;
    /** Delete checked asks for a second click. */
    let deleteArmed = false;
    /** The crew's department-wide roles list is open (kept across reloads while the page is open). */
    let dutiesOpen = false;

    /**
     * Keep the Delete checked button's text in step with the ticks (3.16.0).
     *
     * @returns {void}
     */
    function syncDeleteButton() {
        if (!deleteBtn) return;
        deleteArmed = false;
        deleteBtn.className = "btn btn-outline-danger btn-sm";
        deleteBtn.textContent = toDelete.size ? `Delete checked (${toDelete.size})` : "Delete checked";
    }

    /**
     * Delete the ticked retired roles (3.16.0): asks for a second click, then
     * POST /api/crew-roles/delete. Roles used in past years are kept for
     * those years (the server marks them deleted); never-used ones go.
     *
     * @returns {Promise<void>}
     */
    async function deleteChecked() {
        if (!toDelete.size) {
            showStatus("Tick the retired roles to delete first.");
            return;
        }
        if (!deleteArmed) {
            deleteArmed = true;
            if (deleteBtn) {
                deleteBtn.className = "btn btn-danger btn-sm";
                deleteBtn.textContent = `Delete ${toDelete.size} role${toDelete.size === 1 ? "" : "s"}? Click again`;
            }
            return;
        }
        try {
            const out = await api("/api/crew-roles/delete", "POST", { ids: [...toDelete] });
            toDelete.clear();
            changed = true;
            await load();
            const gone = (out.removed || 0) + (out.hidden || 0);
            const kept = (out.kept || []).map((k) => k.name).join(", ");
            showStatus(
                `Deleted ${gone} role${gone === 1 ? "" : "s"}.` + (kept ? ` Kept (in use this year or active): ${kept}.` : ""),
                kept ? "danger" : "success",
            );
        } catch (err) {
            showStatus(err instanceof Error ? err.message : String(err));
            syncDeleteButton();
        }
    }

    /**
     * Show a message above the list.
     *
     * @param {string} msg
     * @param {"danger"|"success"} [type]
     * @returns {void}
     */
    function showStatus(msg, type = "danger") {
        const box = document.createElement("div");
        box.className = `alert alert-${type} py-2 small`;
        box.setAttribute("role", type === "danger" ? "alert" : "status");
        box.textContent = msg;
        statusEl.replaceChildren(box);
    }

    /**
     * JSON request to the roles API; throws with the server's message.
     *
     * @param {string} url
     * @param {"GET"|"POST"|"PUT"} method
     * @param {object} [body]
     * @returns {Promise<any>}
     */
    async function api(url, method = "GET", body = undefined) {
        const res = await fetch(url, {
            method,
            headers: method === "GET" ? {} : { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
            body: body ? JSON.stringify(body) : undefined,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) throw new Error(json.error || "Request failed.");
        return json;
    }

    /**
     * What a role needs, in words.
     *
     * @param {any} r
     * @returns {string}
     */
    function needsText(r) {
        if (r.requiredPermission) return r.requiredPermissionLabel || r.requiredPermission;
        if (r.requiredPositionId) return `Position: ${r.requiredPositionName || r.requiredPositionId}`;
        return "Anyone";
    }

    /**
     * A small colour dot for a role (its own colour, else the crew's).
     *
     * @param {string|null} color
     * @returns {HTMLElement}
     */
    function dot(color) {
        const el = document.createElement("span");
        el.className = "crew-dot me-1";
        el.setAttribute("aria-hidden", "true");
        const c = color || crew?.color || null;
        if (c) window.CrewColors?.paint(el, c);
        return el;
    }

    /**
     * Fill the requirement pickers from the API answer (once per load).
     *
     * @returns {void}
     */
    function fillPickers() {
        f.reqPermission.replaceChildren();
        /** @type {Map<string, HTMLOptGroupElement>} */
        const groups = new Map();
        for (const p of data.permissions) {
            if (!groups.has(p.category)) {
                const g = document.createElement("optgroup");
                g.label = p.category;
                groups.set(p.category, g);
                f.reqPermission.append(g);
            }
            const opt = document.createElement("option");
            opt.value = p.key;
            opt.textContent = p.label;
            groups.get(p.category).append(opt);
        }
        f.reqPosition.replaceChildren();
        for (const p of data.positions) {
            const opt = document.createElement("option");
            opt.value = String(p.id);
            opt.textContent = p.name;
            f.reqPosition.append(opt);
        }
    }

    /**
     * Show the permission or position picker for the chosen requirement.
     *
     * @returns {void}
     */
    function syncReqKind() {
        f.reqPermissionWrap.classList.toggle("d-none", f.reqKind.value !== "permission");
        f.reqPositionWrap.classList.toggle("d-none", f.reqKind.value !== "position");
    }

    /**
     * Build a table of roles.
     *
     * @param {any[]} roles
     * @param {{ editable: boolean, selectable?: Set<number>|null }} opts
     *        editable: Edit buttons; selectable (3.16.0): tick boxes on
     *        retired roles not used this year, kept in this set (Delete
     *        checked).
     * @returns {HTMLElement}
     */
    function rolesTable(roles, { editable, selectable = null }) {
        const table = document.createElement("table");
        table.className = "table table-sm align-middle crew-roles-table";
        const head = document.createElement("thead");
        head.className = "table-light";
        const hr = document.createElement("tr");
        // 3.16.3: the first column is the drag handle (was "Order").
        const cols = ["", "Role", "Short", "Tier", "Needs", "Default", "Duties", "Status", "Standards", ""];
        cols.forEach((c, i) => {
            const th = document.createElement("th");
            th.textContent = c;
            if (c === "") {
                const span = document.createElement("span");
                span.className = "visually-hidden";
                span.textContent = i === 0 ? "Move" : "Actions";
                th.append(span);
            }
            hr.append(th);
        });
        head.append(hr);
        const body = document.createElement("tbody");
        for (const r of roles) {
            const tr = document.createElement("tr");
            if (!r.active) tr.className = "table-secondary text-muted";
            tr.dataset.roleId = String(r.id);
            tr.dataset.tier = r.tier;
            const cells = [
                null,
                null,
                r.shortLabel,
                TIER_LABEL[r.tier] || r.tier,
                needsText(r),
                String(r.defaultCount),
                null,
                r.active ? (r.inUse ? `Active · ${r.inUse} location${r.inUse === 1 ? "" : "s"}` : "Active") : "Retired",
                null,
                null,
            ];
            cells.forEach((text, i) => {
                const td = document.createElement("td");
                if (i === 0) {
                    td.className = "rs-move-cell";
                    if (editable) td.append(dragHandle(tr, r));
                } else if (i === 1) {
                    // Maintenance (3.16.0): retired roles not used this year can be ticked for Delete checked.
                    if (selectable && !r.active && !r.inUse) {
                        const box = document.createElement("input");
                        box.type = "checkbox";
                        box.className = "form-check-input me-2";
                        box.checked = selectable.has(r.id);
                        box.setAttribute("aria-label", `Choose ${r.name} to delete`);
                        box.addEventListener("change", () => {
                            if (box.checked) selectable.add(r.id);
                            else selectable.delete(r.id);
                            syncDeleteButton();
                        });
                        td.append(box);
                    }
                    const strong = document.createElement("strong");
                    strong.textContent = r.name;
                    td.append(dot(r.color), strong);
                    if (selectable && !r.active && r.inUse) {
                        const note = document.createElement("span");
                        note.className = "small text-muted ms-1";
                        note.textContent = "(used this year — can't delete)";
                        td.append(note);
                    }
                } else if (i === 6) {
                    td.className = "small";
                    td.textContent = r.duties || "—";
                } else if (i === 8) {
                    td.className = "small";
                    fillStandards(td, r);
                } else if (i === 9) {
                    td.className = "text-end";
                    if (editable) {
                        const edit = document.createElement("button");
                        edit.type = "button";
                        edit.className = "btn btn-outline-secondary btn-sm";
                        edit.setAttribute("aria-label", `Edit ${r.name}`);
                        const icon = document.createElement("i");
                        icon.className = "fa-solid fa-pen";
                        edit.append(icon);
                        edit.addEventListener("click", () => openForm(r));
                        td.append(edit);
                    }
                } else {
                    td.textContent = text ?? "";
                    if (i === 5) td.className = "text-center small text-muted";
                }
                tr.append(td);
            });
            body.append(tr);
        }
        if (editable) wireDrag(body);
        table.append(head, body);
        return table;
    }

    /** The row being dragged (3.16.3). @type {HTMLTableRowElement|null} */
    let dragRow = null;
    /** The table's role order when the drag began, to skip saving an unchanged order. */
    let dragStartOrder = "";

    /**
     * A role's drag handle (3.16.3). Dragging it moves the row among the
     * roles of the same tier; Up / Down arrows do the same from the
     * keyboard. The new order is saved at once.
     *
     * @param {HTMLTableRowElement} tr
     * @param {any} r
     * @returns {HTMLButtonElement}
     */
    function dragHandle(tr, r) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rs-drag-handle";
        btn.dataset.roleId = String(r.id);
        btn.setAttribute("aria-label", `Move ${r.name} (drag, or use the up and down arrow keys)`);
        const icon = document.createElement("i");
        icon.className = "fa-solid fa-grip-vertical";
        icon.setAttribute("aria-hidden", "true");
        btn.append(icon);
        // The row is draggable only while the handle is held, so text in it stays selectable.
        btn.addEventListener("pointerdown", () => { tr.draggable = true; });
        btn.addEventListener("pointerup", () => { tr.draggable = false; });
        btn.addEventListener("keydown", (e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const sibling = e.key === "ArrowUp" ? tr.previousElementSibling : tr.nextElementSibling;
            if (!sibling || sibling.dataset.tier !== tr.dataset.tier) return;
            if (e.key === "ArrowUp") sibling.before(tr);
            else sibling.after(tr);
            btn.focus();
            saveOrder(tr);
        });
        return btn;
    }

    /**
     * Drag and drop for one roles table body (3.16.3): a row only lands
     * among rows of its own tier.
     *
     * @param {HTMLTableSectionElement} body
     * @returns {void}
     */
    function wireDrag(body) {
        body.addEventListener("dragstart", (e) => {
            const tr = /** @type {HTMLElement} */ (e.target).closest?.("tr");
            if (!tr || !tr.draggable) return;
            dragRow = /** @type {HTMLTableRowElement} */ (tr);
            dragStartOrder = [...body.querySelectorAll("tr")].map((row) => row.dataset.roleId).join(",");
            tr.classList.add("rs-dragging");
            // Roles of other tiers are dimmed: the role can't go among them.
            for (const row of body.querySelectorAll("tr")) {
                if (row.dataset.tier !== tr.dataset.tier) row.classList.add("rs-other-tier");
            }
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tr.dataset.roleId || "");
            }
        });
        body.addEventListener("dragover", (e) => {
            if (!dragRow) return;
            const over = /** @type {HTMLElement} */ (e.target).closest?.("tr");
            // Another tier's row (or another table) refuses the drop: the browser shows "not allowed".
            if (!over || over.parentElement !== body || over.dataset.tier !== dragRow.dataset.tier) return;
            // The dragged row itself, and rows of its tier, accept it (the row
            // moves under the pointer, so the pointer is often over itself).
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            if (over === dragRow) return;
            const box = over.getBoundingClientRect();
            if (e.clientY < box.top + box.height / 2) over.before(dragRow);
            else over.after(dragRow);
        });
        body.addEventListener("drop", (e) => {
            if (dragRow) e.preventDefault();
        });
        body.addEventListener("dragend", () => {
            if (!dragRow) return;
            const moved = dragRow;
            dragRow = null;
            moved.classList.remove("rs-dragging");
            for (const row of body.querySelectorAll("tr.rs-other-tier")) row.classList.remove("rs-other-tier");
            moved.draggable = false;
            const order = [...body.querySelectorAll("tr")].map((row) => row.dataset.roleId).join(",");
            if (order !== dragStartOrder) saveOrder(moved);
        });
    }

    /**
     * Save the order of the moved row's tier, as the table now shows it
     * (3.16.3), then reload and keep the focus on its handle.
     *
     * @param {HTMLTableRowElement} moved
     * @returns {Promise<void>}
     */
    async function saveOrder(moved) {
        const body = moved.parentElement;
        if (!body) return;
        const ids = [...body.querySelectorAll("tr")]
            .filter((row) => row.dataset.tier === moved.dataset.tier)
            .map((row) => Number(row.dataset.roleId));
        const roleId = moved.dataset.roleId;
        try {
            await api("/api/crew-roles/order", "POST", { ids });
            changed = true;
            await load();
            listEl.querySelector(`.rs-drag-handle[data-role-id="${roleId}"]`)?.focus();
        } catch (err) {
            showStatus(err instanceof Error ? err.message : String(err));
            await load();
        }
    }

    /**
     * Where a role goes in its tier when added, or moved to another tier
     * (3.16.3): after the others of that tier in the same list.
     *
     * @param {string} tier
     * @returns {number}
     */
    function nextSortOrder(tier) {
        const group = data.roles.filter((r) => (crew ? r.categoryId === crew.id : r.categoryId === null) && r.tier === tier);
        return group.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
    }

    /**
     * Draw the box for the current crew (or the department-wide roles).
     *
     * @returns {void}
     */
    function render() {
        const byOrder = (a, b) => (TIER_RANK[a.tier] - TIER_RANK[b.tier]) || (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name);
        const all = data.roles.filter((r) => (crew ? r.categoryId === crew.id : r.categoryId === null)).sort(byOrder);
        const retired = all.filter((r) => !r.active).length;
        const own = showRetired ? all : all.filter((r) => r.active);
        listEl.replaceChildren();
        // Retired roles are hidden unless asked for (3.16.0).
        if (retired) {
            const wrap = document.createElement("div");
            wrap.className = "form-check form-switch mb-2";
            const sw = document.createElement("input");
            sw.type = "checkbox";
            sw.className = "form-check-input";
            sw.id = "crewRolesShowRetired";
            sw.setAttribute("role", "switch");
            sw.checked = showRetired;
            sw.addEventListener("change", () => {
                showRetired = sw.checked;
                if (!showRetired) toDelete.clear();
                render();
                document.getElementById("crewRolesShowRetired")?.focus();
            });
            const lab = document.createElement("label");
            lab.className = "form-check-label small";
            lab.htmlFor = sw.id;
            lab.textContent = `Show retired roles (${retired})`;
            wrap.append(sw, lab);
            listEl.append(wrap);
        }
        // Maintenance (3.16.0): with retired roles shown, tick and delete them.
        deleteBtn = null;
        if (showRetired && retired) {
            const bar = document.createElement("div");
            bar.className = "d-flex align-items-center gap-2 mb-2 flex-wrap";
            deleteBtn = document.createElement("button");
            deleteBtn.type = "button";
            deleteBtn.addEventListener("click", deleteChecked);
            const hint = document.createElement("span");
            hint.className = "small text-muted";
            hint.textContent = "Retired roles not used this year can be deleted. Past years keep the ones they used.";
            bar.append(deleteBtn, hint);
            listEl.append(bar);
            syncDeleteButton();
        }
        if (own.length) {
            listEl.append(rolesTable(own, { editable: true, selectable: showRetired ? toDelete : null }));
        } else if (all.length) {
            const p = document.createElement("p");
            p.className = "text-muted small";
            p.textContent = "Only retired roles here.";
            listEl.append(p);
        } else {
            const p = document.createElement("p");
            p.className = "text-muted small";
            p.textContent = crew ? "This crew has no roles of its own yet." : "No department-wide roles yet.";
            listEl.append(p);
        }

        sharedEl.replaceChildren();
        if (crew) {
            const shared = data.roles.filter((r) => r.categoryId === null && r.active).sort(byOrder);
            if (shared.length) sharedEl.append(crewDutiesList(shared, crew));
        }
    }

    /**
     * The department-wide roles on a crew (2026-12-04): a closed list of
     * Role · Duties (this crew's own text) · Not needed (3.16.2), instead of
     * repeating the department-wide roles' whole table in every crew.
     *
     * @param {any[]} shared  Active department-wide roles, in order.
     * @param {{ id: number, name: string }} forCrew
     * @returns {HTMLDetailsElement}
     */
    function crewDutiesList(shared, forCrew) {
        const box = document.createElement("details");
        box.className = "rs-crew-duties";
        box.open = dutiesOpen;
        box.addEventListener("toggle", () => { dutiesOpen = box.open; });
        const mine = (r) => data.overrides.find((o) => o.roleId === r.id && o.categoryId === forCrew.id);
        const used = shared.filter((r) => !mine(r)?.notNeeded).length;
        const summary = document.createElement("summary");
        summary.className = "small";
        summary.textContent = `Department-wide roles on this crew (${used} of ${shared.length})`;
        const head = document.createElement("div");
        head.className = "rs-duties-row rs-duties-head";
        for (const text of ["Role", "Duties", "", "Not needed"]) {
            const cell = document.createElement("span");
            cell.textContent = text;
            head.append(cell);
        }
        box.append(summary, head);
        for (const r of shared) box.append(dutiesRow(r, forCrew));
        return box;
    }

    /**
     * One department-wide role on a crew: the crew's own duties text (blank
     * uses the role's own, shown as the placeholder) and (3.16.2) a "Not
     * needed" switch. Seats the role already has on the crew's locations
     * stay until removed in Timelines; the row says how many.
     *
     * @param {any} r  A department-wide role.
     * @param {{ id: number, name: string }} forCrew
     * @returns {HTMLElement}
     */
    function dutiesRow(r, forCrew) {
        const own = data.overrides.find((o) => o.roleId === r.id && o.categoryId === forCrew.id);
        const notNeeded = !!own?.notNeeded;
        const usedAt = Number(r.crewUse?.[String(forCrew.id)]) || 0;
        const row = document.createElement("div");
        row.className = `rs-duties-row${notNeeded ? " rs-duties-row--off" : ""}`;
        const name = document.createElement("span");
        name.className = "rs-duties-name";
        const strong = document.createElement("strong");
        strong.textContent = r.name;
        name.append(dot(r.color), strong);
        const input = document.createElement("input");
        input.type = "text";
        input.className = "form-control form-control-sm";
        input.maxLength = 300;
        input.value = own?.duties || "";
        input.placeholder = r.duties || "Same as the role's";
        input.setAttribute("aria-label", `Duties of ${r.name} for ${forCrew.name}`);
        input.disabled = notNeeded;
        const save = document.createElement("button");
        save.type = "button";
        save.className = "btn btn-outline-secondary btn-sm";
        save.textContent = "Save";
        save.addEventListener("click", async () => {
            save.disabled = true;
            try {
                await api(`/api/crew-roles/${r.id}/overrides/${forCrew.id}`, "PUT", { duties: input.value });
                changed = true;
                await load();
                showStatus(`Duties for ${r.name} saved.`, "success");
            } catch (err) {
                showStatus(err instanceof Error ? err.message : String(err));
                save.disabled = false;
            }
        });
        save.disabled = notNeeded;

        // Not needed (3.16.2): the crew doesn't use this role.
        const swWrap = document.createElement("div");
        swWrap.className = "form-check form-switch m-0";
        const sw = document.createElement("input");
        sw.type = "checkbox";
        sw.className = "form-check-input";
        sw.setAttribute("role", "switch");
        sw.id = `rsNotNeeded-${forCrew.id}-${r.id}`;
        sw.checked = notNeeded;
        sw.setAttribute("aria-label", `${r.name} not needed on ${forCrew.name}`);
        sw.addEventListener("change", async () => {
            sw.disabled = true;
            try {
                await api(`/api/crew-roles/${r.id}/overrides/${forCrew.id}`, "PUT", { notNeeded: sw.checked });
                changed = true;
                await load();
                showStatus(sw.checked
                    ? `${r.name} is not needed on ${forCrew.name}.${usedAt ? ` It still has seats at ${usedAt} location${usedAt === 1 ? "" : "s"}; remove them in Timelines.` : ""}`
                    : `${r.name} is used on ${forCrew.name} again.`, "success");
            } catch (err) {
                sw.checked = !sw.checked;
                sw.disabled = false;
                showStatus(err instanceof Error ? err.message : String(err));
            }
        });
        swWrap.append(sw);
        if (notNeeded && usedAt) {
            const note = document.createElement("span");
            note.className = "rs-duties-note";
            note.textContent = `seats at ${usedAt} location${usedAt === 1 ? "" : "s"}`;
            swWrap.append(note);
        }
        row.append(name, input, save, swWrap);
        return row;
    }

    /**
     * A role's standards in the table (3.24.0): that it follows the
     * department's, or a badge and its own standards in words.
     *
     * @param {HTMLElement} cell
     * @param {any} r
     * @returns {void}
     */
    function fillStandards(cell, r) {
        if (r.useDepartmentStandards) {
            cell.classList.add("text-muted");
            cell.textContent = "Department's";
            return;
        }
        const badge = document.createElement("span");
        badge.className = "badge rs-own-badge";
        badge.textContent = "Own — replaces the department's";
        const words = document.createElement("div");
        words.className = "rs-own-words";
        words.textContent = waysInWords(r.ways);
        cell.append(badge, words);
    }

    /**
     * The form's standards as one string, to see whether they changed.
     *
     * @returns {string}
     */
    function formStandardsKey() {
        return JSON.stringify([f.useDept.checked, ownEditor ? ownEditor.getWays() : null]);
    }

    /**
     * Write each section header's count of active roles.
     *
     * @param {Array<{ categoryId: number|null, active: boolean }>} roles
     * @returns {void}
     */
    function writeCounts(roles) {
        document.querySelectorAll("[data-role-count-for]").forEach((elx) => {
            const key = /** @type {HTMLElement} */ (elx).dataset.roleCountFor;
            const n = roles.filter((r) => r.active && (key === "department" ? r.categoryId === null : String(r.categoryId) === key)).length;
            elx.textContent = n ? `${n} role${n === 1 ? "" : "s"}` : "no roles yet";
        });
    }

    /**
     * First counts, from the page's data block (before any section is opened).
     *
     * @returns {void}
     */
    function loadCounts() {
        try {
            const block = JSON.parse(document.getElementById("roleStandardsJson")?.textContent || "null");
            if (block?.roles) writeCounts(block.roles);
        } catch {
            // counts stay blank
        }
    }

    /**
     * Show the role form's standards: the department's summary, and the
     * role's own ways in when the switch is off (3.16.1).
     *
     * @param {any[]} ownWays  Where the own editor starts.
     * @returns {void}
     */
    function drawFormStandards(ownWays) {
        if (f.deptSummary) {
            const kept = f.useDept.checked && formRole?.ways?.length
                ? " This role's own ways in are kept, but not used."
                : "";
            f.deptSummary.textContent = `Department standards: ${waysInWords(getDepartmentWays())}${kept}`;
        }
        if (!f.own) return;
        f.own.replaceChildren();
        ownEditor = null;
        if (f.useDept.checked) {
            f.own.classList.add("d-none");
            return;
        }
        f.own.classList.remove("d-none");
        const p = document.createElement("p");
        p.className = "small fw-semibold mb-1";
        p.textContent = "These replace the department's standards for this role.";
        const host = document.createElement("div");
        f.own.append(p, host);
        ownEditor = mountWaysEditor(host, ownWays);
    }

    /**
     * Load roles from the server and redraw.
     *
     * @returns {Promise<void>}
     */
    async function load() {
        data = await api("/api/crew-roles");
        fillPickers();
        render();
        writeCounts(data.roles);
    }

    /**
     * Open the role form, empty (add) or for one role (edit).
     *
     * @param {any|null} role
     * @returns {void}
     */
    function openForm(role) {
        form.classList.remove("d-none");
        statusEl.replaceChildren();
        f.id.value = role ? String(role.id) : "";
        f.name.value = role?.name || "";
        f.short.value = role?.shortLabel || "";
        f.tier.value = role?.tier || "member";
        f.defaultCount.value = String(role?.defaultCount ?? 1);  // new roles start at 1 (2026-12-04)
        f.duties.value = role?.duties || "";
        f.reqKind.value = role?.requiredPermission ? "permission" : role?.requiredPositionId ? "position" : "none";
        if (role?.requiredPermission) f.reqPermission.value = role.requiredPermission;
        if (role?.requiredPositionId) f.reqPosition.value = String(role.requiredPositionId);
        f.crewColor.checked = !role?.color;
        f.color.value = role?.color || crew?.color || "#6c757d";
        f.color.disabled = f.crewColor.checked;
        f.active.checked = role ? role.active : true;
        syncReqKind();
        // Standards (3.16.1): the switch, and the role's own ways in (a copy
        // of the department's to start from when it has none).
        formRole = role;
        f.useDept.checked = role ? role.useDepartmentStandards !== false : true;
        formRoleWays = role?.ways?.length ? role.ways : getDepartmentWays();
        drawFormStandards(formRoleWays);
        formStandardsStart = formStandardsKey();
        formTitle.textContent = role ? `Edit — ${role.name}` : "Add Role";
        f.name.focus();
        form.scrollIntoView({ block: "nearest" });
    }

    f.reqKind.addEventListener("change", syncReqKind);
    f.useDept.addEventListener("change", () => drawFormStandards(ownEditor ? ownEditor.getWays() : formRoleWays));
    f.crewColor.addEventListener("change", () => { f.color.disabled = f.crewColor.checked; });
    f.cancel.addEventListener("click", () => form.classList.add("d-none"));
    addBtn.addEventListener("click", () => openForm(null));

    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        f.save.disabled = true;
        const id = f.id.value ? Number(f.id.value) : null;
        const body = {
            categoryId: crew ? crew.id : null,
            name: f.name.value,
            shortLabel: f.short.value,
            tier: f.tier.value,
            duties: f.duties.value,
            requirementKind: f.reqKind.value,
            requiredPermission: f.reqKind.value === "permission" ? f.reqPermission.value : null,
            requiredPositionId: f.reqKind.value === "position" ? Number(f.reqPosition.value) : null,
            defaultCount: Number(f.defaultCount.value) || 0,
            color: f.crewColor.checked ? null : f.color.value,
            // 3.16.3: order comes from dragging; a new role, or one moved to
            // another tier, goes after the others of its tier.
            sortOrder: formRole && formRole.tier === f.tier.value ? formRole.sortOrder : nextSortOrder(f.tier.value),
            active: f.active.checked,
        };
        // Standards (3.16.1): checked before anything is saved.
        const useDepartmentStandards = f.useDept.checked;
        // On the department's standards the role keeps any own ways it had (unused).
        const checkedWays = normalizeWays(useDepartmentStandards ? (formRole?.ways || []) : (ownEditor ? ownEditor.getWays() : []));
        if (!useDepartmentStandards && !checkedWays.ok) {
            showStatus(checkedWays.error);
            f.save.disabled = false;
            return;
        }
        // 3.24.0: own standards that were changed and ask for no standing (or
        // let anyone in) are pointed out first.
        if (!useDepartmentStandards && checkedWays.ok && (!id || formStandardsKey() !== formStandardsStart)
            && !(await confirmWays(checkedWays.ways, f.name.value.trim() || "this role"))) {
            f.save.disabled = false;
            return;
        }
        try {
            const saved = await api(id ? `/api/crew-roles/${id}` : "/api/crew-roles", id ? "PUT" : "POST", body);
            const roleId = id || saved.id;
            if (roleId) {
                await api(`/api/department/roles/${roleId}/standards`, "PUT", {
                    useDepartmentStandards,
                    ways: checkedWays.ok ? checkedWays.ways : [],
                });
            }
            changed = true;
            form.classList.add("d-none");
            await load();
            showStatus(`${body.name.trim()} saved.`, "success");
        } catch (err) {
            showStatus(err instanceof Error ? err.message : String(err));
        } finally {
            f.save.disabled = false;
        }
    });

    /**
     * Open one section of the accordion: move the panel into it and load
     * that crew's roles (or the department-wide ones).
     *
     * @param {HTMLElement} collapse  A .rs-roles-collapse element.
     * @returns {Promise<void>}
     */
    async function openSection(collapse) {
        const slot = collapse.querySelector(".rs-roles-slot");
        if (!slot) return;
        const id = collapse.dataset.crewId;
        crew = id ? { id: Number(id), name: collapse.dataset.name || "", color: collapse.dataset.color || "" } : null;
        introEl.textContent = crew
            ? `The seats on ${crew.name}'s shifts. Leads run a location and are the contact for the others; members can be split into as many roles as you need (Wand, Radio, Driver…). Each location's numbers per role are set in Timelines.`
            : "Roles any crew can use, next to its own. A crew can give one of these its own duties text (open that crew's section).";
        form.classList.add("d-none");
        toDelete.clear();
        statusEl.replaceChildren();
        listEl.replaceChildren();
        sharedEl.replaceChildren();
        slot.append(panel);
        panel.hidden = false;
        try {
            await load();
        } catch (err) {
            showStatus(err instanceof Error ? err.message : String(err));
        }
    }

    document.querySelectorAll(".rs-roles-collapse").forEach((c) => {
        c.addEventListener("show.bs.collapse", () => openSection(/** @type {HTMLElement} */ (c)));
    });

    /**
     * Show the Roles tab and open one crew's section.
     *
     * @param {string} key  A crew id, or "department" / "" for the department-wide roles.
     * @returns {void}
     */
    function openCrew(key) {
        const id = !key || key === "department" ? "department" : String(Number(key));
        const collapse = document.getElementById(`rsCrew-${id}`);
        if (!collapse) return;
        const tabBtn = document.getElementById("deptTabRoles");
        if (tabBtn && window.bootstrap?.Tab) {
            window.bootstrap.Tab.getOrCreateInstance(tabBtn).show();
            window.history.replaceState(null, "", `${window.location.pathname}#roles`);
        }
        window.bootstrap?.Collapse.getOrCreateInstance(collapse, { toggle: false }).show();
        collapse.scrollIntoView({ block: "start", behavior: "smooth" });
    }

    // The Crews tab's Roles buttons (crewsEditor.js) and the Scheduler's
    // links (?roles=<crew id|department>, also via the old Crews address).
    document.addEventListener("roles:open", (e) => openCrew(String(/** @type {CustomEvent} */ (e).detail?.crewId ?? "")));
    const wanted = new URLSearchParams(window.location.search).get("roles");
    if (wanted) window.addEventListener("load", () => openCrew(wanted));

    // The department's standards changed: redraw the open section's summaries.
    document.addEventListener("standards:department-saved", () => {
        if (data && !panel.hidden) render();
    });

    // Role counts on the section headers (from the server, refreshed on load).
    loadCounts();
}
