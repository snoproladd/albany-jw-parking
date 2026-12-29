/**
 * @file public/js/roleStandardsEditor.js
 * @description Department Settings → Roles (3.16.0): who may serve in each
 * role. 3.16.1: this module keeps the department's standards and the
 * ways-in editor (mountWaysEditor, also used by the role form in
 * /js/crewRoles.js); the roles themselves are drawn by crewRoles.js.
 *
 *   - Department standards: a list of ways in, saved with
 *     PUT /api/department/standards. 3.24.0: the Save button works only
 *     when there is something to save, the section header says "Unsaved
 *     changes", and leaving the page with unsaved changes asks first.
 *   - Roles, by crew: each role has a "Use department standards" switch,
 *     on by default. Turning it off opens the role's own ways in (a copy of
 *     the department's to start from), which replace the department's. Both
 *     are saved with the role (crewRoles.js), through
 *     PUT /api/department/roles/:id/standards.
 *
 * 3.24.0: the editor says in words who the ways in let serve, marks a way in
 * that asks for no standing, and confirmWays() asks before one is saved.
 *
 * A way in is a set of conditions that must all hold; a person qualifies
 * through any one way in (public/js/roleStandardsCore.js).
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
    waysInWords,
    waysToCheck,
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
 * Ask before saving standards worth a second look (waysToCheck()): no ways
 * in, or ways in that ask for no standing (3.24.0). Resolves true at once
 * when there is nothing to point out.
 *
 * @param {any[]} ways
 * @param {string} whose  "the department" or the role's name.
 * @returns {Promise<boolean>}  Whether to save.
 */
export function confirmWays(ways, whose) {
    const points = waysToCheck(ways);
    const box = document.getElementById("rsConfirmModal");
    const yes = document.getElementById("rsConfirmSave");
    const list = document.getElementById("rsConfirmList");
    const Modal = window.bootstrap?.Modal;
    if (!points.length || !box || !yes || !list || !Modal) return Promise.resolve(true);

    const title = document.getElementById("rsConfirmTitle");
    if (title) title.textContent = `Check the standards for ${whose}`;
    list.replaceChildren(...points.map((text) => el("li", [], text)));

    return new Promise((resolve) => {
        let ok = false;
        const modal = Modal.getOrCreateInstance(box);
        const accept = () => {
            ok = true;
            modal.hide();
        };
        yes.addEventListener("click", accept);
        box.addEventListener("hidden.bs.modal", () => {
            yes.removeEventListener("click", accept);
            resolve(ok);
        }, { once: true });
        modal.show();
    });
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
export function mountWaysEditor(host, initial, onChange = () => {}) {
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
        if (!ways.length) host.append(el("p", ["small", "text-muted", "mb-2"], "No ways in yet."));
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
        // 3.24.0: the whole thing in words, kept up to date.
        const words = el("p", ["rs-words", "small", "mb-0", "mt-2"]);
        words.append(el("strong", [], "Who may serve: "), document.createTextNode(waysInWords(ways)));
        host.append(words);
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
        if (labels.length && !way.standing) chips.append(el("span", ["rs-chip", "rs-chip--warn"], "No standing asked"));
        head.append(chips);
        const tools = el("span", ["rs-way-tools"]);
        const edit = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-link", "btn-sm", "p-0"], open === i ? "Close" : "Change"));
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
    const badge = document.getElementById("rsDepartmentDirty");
    if (!host || !save || !data) return;

    /** Whether the form differs from what is saved (3.24.0). */
    let dirty = false;
    /** A save is on its way. */
    let saving = false;
    /** The ways as last saved, as the form would give them back. */
    let savedKey = "";

    /**
     * Keep the Save button and the header badge in step with the form.
     *
     * @returns {void}
     */
    const sync = () => {
        dirty = JSON.stringify(editor.getWays()) !== savedKey;
        save.disabled = saving || !dirty;
        save.classList.toggle("btn-primary", dirty);
        save.classList.toggle("btn-secondary", !dirty);
        badge?.classList.toggle("d-none", !dirty);
    };

    const editor = mountWaysEditor(host, data.ways || [], () => {
        sync();
        showStatus(status, "muted", dirty ? "Not saved yet." : "");
    });
    savedKey = JSON.stringify(editor.getWays());
    sync();

    window.addEventListener("beforeunload", (e) => {
        if (dirty) e.preventDefault();
    });

    save.addEventListener("click", async () => {
        const checked = normalizeWays(editor.getWays());
        if (!checked.ok) {
            showStatus(status, "danger", checked.error);
            return;
        }
        if (!(await confirmWays(checked.ways, "the department"))) return;
        const sentKey = JSON.stringify(editor.getWays());
        saving = true;
        sync();
        showStatus(status, "muted", "Saving…");
        try {
            const out = await put("/api/department/standards", { ways: checked.ways });
            if (data) data.ways = out.ways;
            savedKey = sentKey;
            showStatus(status, "success", "Saved. Every role that uses the department standards follows them now.");
            drawCount();
            document.dispatchEvent(new CustomEvent("standards:department-saved"));
        } catch (err) {
            showStatus(status, "danger", err instanceof Error ? err.message : "Couldn't save.");
        } finally {
            saving = false;
            sync();
        }
    });
}

/**
 * The department's standards as last saved (3.16.1: read by crewRoles.js
 * for each role's summary).
 *
 * @returns {any[]}
 */
export function getDepartmentWays() {
    return data?.ways || [];
}

/**
 * The Department standards header count ("2 ways in" / "anyone").
 *
 * @returns {void}
 */
function drawCount() {
    const n = (data?.ways || []).length;
    const count = document.getElementById("rsDepartmentCount");
    if (count) count.textContent = n ? `${n} way${n === 1 ? "" : "s"} in` : "anyone";
}

if (data) {
    initDepartment();
    drawCount();
}
