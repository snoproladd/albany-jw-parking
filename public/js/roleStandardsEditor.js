/**
 * @file public/js/roleStandardsEditor.js
 * @description Department Settings → Roles (3.16.0): who may serve in each
 * role.
 *
 *   - Department standards: a list of ways in, saved with
 *     PUT /api/department/standards.
 *   - Roles, by crew: each role has a "Use department standards" switch,
 *     on by default. Turning it off opens the role's own ways in (a copy of
 *     the department's to start from); Save stores them with
 *     PUT /api/department/roles/:id/standards. Turning it back on saves at
 *     once. Deviating is always a choice someone makes here.
 *
 * A way in is a set of conditions that must all hold; a person qualifies
 * through any one way in (public/js/roleStandardsCore.js). The roles
 * themselves (names, seats, requirements) open in the shared roles box
 * (/js/crewRoles.js) through the "Edit roles" buttons, for people who may
 * edit them.
 *
 * Only active roles are listed; retired ones are in the roles box ("Show
 * retired roles").
 *
 * Data: the page's #roleStandardsJson block ({ ways, roles, canEditRoles }).
 * Built with textContent, so names are never parsed as HTML.
 */

import {
    ASSIGNMENTS,
    STANDINGS,
    STAMINA_LABELS,
    MAX_WAYS,
    describeWay,
    normalizeWays,
} from "./roleStandardsCore.js";

/** @type {{ ways: any[], roles: any[], canEditRoles: boolean }|null} */
let data = null;
try {
    data = JSON.parse(document.getElementById("roleStandardsJson")?.textContent || "null");
} catch {
    data = null;
}

const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

/** Unique ids for the controls the editors build. */
let uid = 0;

/** Each role row's summary redraw, run when the department's standards change. @type {Array<() => void>} */
const summaryRefreshers = [];

/**
 * Create an element with classes and optional text.
 *
 * @param {string} tag
 * @param {string[]} [classes]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, classes = [], text) {
    const node = document.createElement(tag);
    if (classes.length) node.classList.add(...classes);
    if (text !== undefined) node.textContent = text;
    return node;
}

/**
 * Show a status line next to a Save button.
 *
 * @param {HTMLElement|null} target
 * @param {"muted"|"success"|"danger"} tone
 * @param {string} text
 * @returns {void}
 */
function showStatus(target, tone, text) {
    if (!target) return;
    target.className = `small text-${tone}`;
    target.textContent = text;
}

/**
 * PUT JSON; throws with the server's message.
 *
 * @param {string} url
 * @param {object} body
 * @returns {Promise<any>}
 */
async function put(url, body) {
    const res = await fetch(url, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.success) throw new Error(out.error || `Couldn't save (${res.status}).`);
    return out;
}

/**
 * A labelled control in a small column.
 *
 * @param {string} label
 * @param {HTMLElement} control
 * @returns {HTMLElement}
 */
function field(label, control) {
    const wrap = el("div", ["rs-field"]);
    const id = `rs-f-${++uid}`;
    control.id = id;
    const lab = /** @type {HTMLLabelElement} */ (el("label", ["form-label", "small", "mb-1"], label));
    lab.htmlFor = id;
    wrap.append(lab, control);
    return wrap;
}

/**
 * A select with [value, label] options.
 *
 * @param {Array<[string, string]>} options
 * @param {string} value
 * @returns {HTMLSelectElement}
 */
function select(options, value) {
    const s = /** @type {HTMLSelectElement} */ (el("select", ["form-select", "form-select-sm"]));
    for (const [v, label] of options) {
        const o = /** @type {HTMLOptionElement} */ (el("option", [], label));
        o.value = v;
        s.append(o);
    }
    s.value = value;
    return s;
}

/**
 * A small number box (empty = no limit).
 *
 * @param {number|null} value
 * @returns {HTMLInputElement}
 */
function numberBox(value) {
    const i = /** @type {HTMLInputElement} */ (el("input", ["form-control", "form-control-sm"]));
    i.type = "number";
    i.min = "0";
    i.max = "120";
    i.step = "1";
    i.placeholder = "Any";
    i.value = value === null || value === undefined ? "" : String(value);
    return i;
}

/**
 * Mount a ways-in editor: one card per way in (its conditions as chips,
 * opened to change them), "or" between them, and "+ Add a way in".
 *
 * @param {HTMLElement} host
 * @param {any[]} initial
 * @param {() => void} [onChange]  Called whenever a condition changes.
 * @returns {{ getWays: () => any[] }}  The ways as the form shows them (unchecked).
 */
function mountWaysEditor(host, initial, onChange = () => {}) {
    /** @type {any[]} */
    let ways = initial.map((w) => ({ ...w, assignments: [...(w.assignments || [])] }));
    /** The way that is open, by index (-1 = none). */
    let open = -1;

    /**
     * Draw everything again.
     *
     * @returns {void}
     */
    function draw() {
        host.replaceChildren();
        host.classList.add("rs-ways");
        if (!ways.length) host.append(el("p", ["small", "text-muted", "mb-2"], "No ways in: anyone."));
        ways.forEach((way, i) => {
            if (i > 0) host.append(el("div", ["rs-or"], "or"));
            host.append(wayCard(way, i));
        });
        if (ways.length < MAX_WAYS) {
            const add = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-outline-secondary", "btn-sm", "mt-1"], "+ Add a way in"));
            add.type = "button";
            add.addEventListener("click", () => {
                ways.push({ gender: null, minAge: null, maxAge: null, assignments: [], minStamina: null, standing: null });
                open = ways.length - 1;
                draw();
                onChange();
            });
            host.append(add);
        }
    }

    /**
     * One way in: a header with its chips, and (when open) its conditions.
     *
     * @param {any} way
     * @param {number} i
     * @returns {HTMLElement}
     */
    function wayCard(way, i) {
        const card = el("div", ["rs-way"]);
        const head = el("div", ["rs-way-head"]);
        head.append(el("span", ["rs-way-title"], `Way in ${i + 1} · all of these`));
        const chips = el("span", ["rs-chips"]);
        const labels = describeWay(way);
        if (!labels.length) chips.append(el("span", ["rs-chip", "rs-chip--empty"], "No conditions yet"));
        labels.forEach((t) => chips.append(el("span", [t === "Exemplary" || t === "Good standing" ? "rs-chip--standing" : "rs-chip-plain", "rs-chip"], t)));
        head.append(chips);
        const tools = el("span", ["rs-way-tools"]);
        const edit = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-link", "btn-sm", "p-0"], open === i ? "Done" : "Change"));
        edit.type = "button";
        edit.setAttribute("aria-expanded", open === i ? "true" : "false");
        edit.addEventListener("click", () => {
            open = open === i ? -1 : i;
            draw();
        });
        const remove = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-link", "btn-sm", "p-0", "text-danger"], "Remove"));
        remove.type = "button";
        remove.addEventListener("click", () => {
            ways.splice(i, 1);
            open = -1;
            draw();
            onChange();
        });
        tools.append(edit, remove);
        head.append(tools);
        card.append(head);
        if (open === i) card.append(wayForm(way));
        return card;
    }

    /**
     * The conditions of one way in.
     *
     * @param {any} way
     * @returns {HTMLElement}
     */
    function wayForm(way) {
        const form = el("div", ["rs-way-form"]);
        /**
         * Re-draw the chips after a change, keeping focus where it was.
         *
         * @returns {void}
         */
        const changed = () => {
            const active = document.activeElement?.id;
            draw();
            if (active) document.getElementById(active)?.focus();
            onChange();
        };

        const gender = select([["", "Brother or sister"], ["male", "Brother"], ["female", "Sister"]], way.gender || "");
        gender.addEventListener("change", () => { way.gender = gender.value || null; changed(); });
        const minAge = numberBox(way.minAge);
        minAge.addEventListener("change", () => { way.minAge = minAge.value === "" ? null : Number(minAge.value); changed(); });
        const maxAge = numberBox(way.maxAge);
        maxAge.addEventListener("change", () => { way.maxAge = maxAge.value === "" ? null : Number(maxAge.value); changed(); });
        const stamina = select([["", "Any"], ...STAMINA_LABELS.map((l, n) => /** @type {[string, string]} */ ([String(n + 1), `${n + 1} – ${l} or more`]))], way.minStamina ? String(way.minStamina) : "");
        stamina.addEventListener("change", () => { way.minStamina = stamina.value ? Number(stamina.value) : null; changed(); });
        const standing = select([["", "Any"], ...Object.entries(STANDINGS).map(([k, v]) => /** @type {[string, string]} */ ([k, k === "good" ? `${v.label} or exemplary` : v.label]))], way.standing || "");
        standing.addEventListener("change", () => { way.standing = standing.value || null; changed(); });

        const row = el("div", ["rs-way-row"]);
        row.append(field("Who", gender), field("Minimum age", minAge), field("Maximum age", maxAge),
            field("Stamina", stamina), field("Standing", standing));
        form.append(row);

        const fs = el("fieldset", ["rs-assignments"]);
        const legend = el("legend", ["form-label", "small", "mb-1"], "Assignments — any one of (none ticked = not needed)");
        fs.append(legend);
        for (const a of ASSIGNMENTS) {
            const id = `rs-a-${++uid}`;
            const wrap = el("div", ["form-check", "form-check-inline"]);
            const box = /** @type {HTMLInputElement} */ (el("input", ["form-check-input"]));
            box.type = "checkbox";
            box.id = id;
            box.checked = way.assignments.includes(a.key);
            box.addEventListener("change", () => {
                way.assignments = ASSIGNMENTS.map((x) => x.key).filter((k) =>
                    k === a.key ? box.checked : way.assignments.includes(k));
                changed();
            });
            const lab = /** @type {HTMLLabelElement} */ (el("label", ["form-check-label", "small"], a.label));
            lab.htmlFor = id;
            wrap.append(box, lab);
            fs.append(wrap);
        }
        form.append(fs);
        form.append(el("p", ["small", "text-muted", "mb-0"],
            "Ages are on the first convention day. Standing is checked by Volunteer Services; departments only see whether someone meets it."));
        return form;
    }

    draw();
    return { getWays: () => ways.map((w) => ({ ...w, assignments: [...w.assignments] })) };
}

/**
 * Wire the department standards card.
 *
 * @returns {void}
 */
function initDepartment() {
    const host = document.getElementById("rsDepartmentWays");
    const save = /** @type {HTMLButtonElement|null} */ (document.getElementById("rsDepartmentSave"));
    const status = document.getElementById("rsDepartmentStatus");
    if (!host || !save || !data) return;
    const editor = mountWaysEditor(host, data.ways || [], () => showStatus(status, "muted", "Not saved yet."));
    save.addEventListener("click", async () => {
        const checked = normalizeWays(editor.getWays());
        if (!checked.ok) {
            showStatus(status, "danger", checked.error);
            return;
        }
        save.disabled = true;
        showStatus(status, "muted", "Saving…");
        try {
            const out = await put("/api/department/standards", { ways: checked.ways });
            if (data) data.ways = out.ways;
            showStatus(status, "success", "Saved.");
            summaryRefreshers.forEach((f) => f());
        } catch (err) {
            showStatus(status, "danger", err instanceof Error ? err.message : "Couldn't save.");
        } finally {
            save.disabled = false;
        }
    });
}

/**
 * One role's row: name, tier, the switch, and (switch off) its own ways in.
 *
 * @param {any} role
 * @returns {HTMLElement}
 */
function roleRow(role) {
    const li = el("li", ["rs-role"]);
    if (!role.active) li.classList.add("rs-role--retired");
    const head = el("div", ["rs-role-head"]);
    const name = el("span", ["rs-role-name"], role.name);
    if (role.shortLabel) name.append(el("span", ["text-muted", "small", "ms-1"], `(${role.shortLabel})`));
    if (!role.active) name.append(el("span", ["badge", "text-bg-light", "ms-2"], "Retired"));
    head.append(name);

    const switchWrap = el("div", ["form-check", "form-switch", "mb-0"]);
    const id = `rs-use-${role.id}`;
    const sw = /** @type {HTMLInputElement} */ (el("input", ["form-check-input"]));
    sw.type = "checkbox";
    sw.setAttribute("role", "switch");
    sw.id = id;
    sw.checked = role.useDepartmentStandards;
    const lab = /** @type {HTMLLabelElement} */ (el("label", ["form-check-label", "small"], "Use department standards"));
    lab.htmlFor = id;
    switchWrap.append(sw, lab);
    head.append(switchWrap);
    li.append(head);

    const summary = el("div", ["rs-role-summary", "small", "text-muted"]);
    const status = el("span", ["small"]);
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    /**
     * The summary line under the role: whose standards apply, in chips.
     *
     * @returns {void}
     */
    function drawSummary() {
        summary.replaceChildren();
        const ways = role.useDepartmentStandards ? (data?.ways || []) : role.ways;
        if (!ways.length) {
            summary.append(role.useDepartmentStandards ? "Department standards: anyone." : "Own standards: anyone.");
            return;
        }
        summary.append(role.useDepartmentStandards ? "Department standards: " : "Own standards: ");
        ways.forEach((w, i) => {
            if (i) summary.append(el("span", ["rs-or-inline"], " or "));
            summary.append(el("span", ["rs-chips-inline"], describeWay(w).join(" · ")));
        });
    }

    /** @type {HTMLElement|null} */
    let ownBox = null;

    /**
     * Open the role's own editor (switch off, not saved yet).
     *
     * @returns {void}
     */
    function openOwn() {
        if (ownBox) return;
        ownBox = el("div", ["rs-own"]);
        const editorHost = el("div");
        const start = role.ways.length ? role.ways : (data?.ways || []);
        const editor = mountWaysEditor(editorHost, start, () => showStatus(status, "muted", "Not saved yet."));
        const bar = el("div", ["d-flex", "align-items-center", "gap-2", "mt-2", "flex-wrap"]);
        const saveBtn = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-secondary", "btn-sm"], "Save own standards"));
        saveBtn.type = "button";
        const cancel = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-outline-secondary", "btn-sm"], "Cancel"));
        cancel.type = "button";
        saveBtn.addEventListener("click", async () => {
            const checked = normalizeWays(editor.getWays());
            if (!checked.ok) {
                showStatus(status, "danger", checked.error);
                return;
            }
            saveBtn.disabled = true;
            showStatus(status, "muted", "Saving…");
            try {
                const out = await put(`/api/department/roles/${role.id}/standards`, { useDepartmentStandards: false, ways: checked.ways });
                role.useDepartmentStandards = false;
                role.ways = out.ways;
                closeOwn();
                drawSummary();
                showStatus(status, "success", "Saved: this role uses its own standards.");
            } catch (err) {
                showStatus(status, "danger", err instanceof Error ? err.message : "Couldn't save.");
            } finally {
                saveBtn.disabled = false;
            }
        });
        cancel.addEventListener("click", () => {
            closeOwn();
            sw.checked = role.useDepartmentStandards;
            showStatus(status, "muted", "");
        });
        bar.append(saveBtn, cancel);
        ownBox.append(el("p", ["small", "mb-1"], `${role.name}'s own ways in (instead of the department's):`), editorHost, bar);
        li.append(ownBox);
    }

    /**
     * Close the role's own editor.
     *
     * @returns {void}
     */
    function closeOwn() {
        ownBox?.remove();
        ownBox = null;
    }

    sw.addEventListener("change", async () => {
        if (!sw.checked) {
            openOwn();
            return;
        }
        closeOwn();
        if (role.useDepartmentStandards) {
            showStatus(status, "muted", "");
            return;
        }
        sw.disabled = true;
        showStatus(status, "muted", "Saving…");
        try {
            await put(`/api/department/roles/${role.id}/standards`, { useDepartmentStandards: true, ways: role.ways });
            role.useDepartmentStandards = true;
            drawSummary();
            showStatus(status, "success", "Saved: back on the department's standards.");
        } catch (err) {
            sw.checked = false;
            showStatus(status, "danger", err instanceof Error ? err.message : "Couldn't save.");
        } finally {
            sw.disabled = false;
        }
    });

    drawSummary();
    summaryRefreshers.push(drawSummary);
    const line = el("div", ["rs-role-line"]);
    line.append(summary, status);
    li.append(line);
    // A role on its own standards can change them.
    const change = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-link", "btn-sm", "p-0"], "Change own standards"));
    change.type = "button";
    change.hidden = role.useDepartmentStandards;
    change.addEventListener("click", openOwn);
    line.append(change);
    sw.addEventListener("change", () => { change.hidden = sw.checked; });
    return li;
}

/**
 * Draw the roles, grouped: department-wide first, then each crew, with an
 * "Edit roles" button per crew for people who may edit roles.
 *
 * @returns {void}
 */
function drawRoles() {
    const host = document.getElementById("rsRoles");
    if (!host || !data) return;
    host.replaceChildren();
    /** @type {Map<string, { title: string, crew: any|null, roles: any[] }>} */
    const groups = new Map();
    // Retired roles aren't shown here (3.16.0); the roles box can show them.
    for (const r of (data.roles || []).filter((x) => x.active)) {
        const key = r.categoryId === null ? "dept" : `crew:${r.categoryId}`;
        if (!groups.has(key)) {
            groups.set(key, {
                title: r.categoryId === null ? "Department-wide roles" : (r.crewName || "Crew"),
                crew: r.categoryId === null ? null : { id: r.categoryId, name: r.crewName || "", color: r.crewColor || "" },
                roles: [],
            });
        }
        groups.get(key)?.roles.push(r);
    }
    if (!groups.size) {
        host.append(el("p", ["small", "text-muted"], "No roles yet. Crews & Roles sets them up."));
        return;
    }
    for (const g of groups.values()) {
        const sec = el("section", ["rs-group"]);
        const head = el("div", ["rs-group-head"]);
        head.append(el("h4", ["h6", "mb-0"], g.title));
        if (data.canEditRoles && g.crew) {
            const b = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-outline-secondary", "btn-sm", "crew-roles-btn"], "Edit roles"));
            b.type = "button";
            b.dataset.id = String(g.crew.id);
            b.dataset.name = g.crew.name;
            b.dataset.color = g.crew.color || "#6c757d";
            b.setAttribute("aria-label", `Edit ${g.crew.name}'s roles`);
            head.append(b);
        }
        sec.append(head);
        const list = el("ul", ["list-unstyled", "mb-0", "rs-role-list"]);
        g.roles.forEach((r) => list.append(roleRow(r)));
        sec.append(list);
        host.append(sec);
    }
}

if (data) {
    initDepartment();
    drawRoles();
}
