/**
 * @file customMessagesEditor.js
 * @description Editor for customizable messages (3.10.0, TODO #29), used by
 * Crew Messages (one crew's wording) and Department Settings → Messages (the
 * department's wording).
 *
 * Reads a JSON data block written by the page:
 *   { catalog, rows, categoryId, scopeName, bodyMax, siteName, canEdit }
 *   catalog     lib/customMessages.js catalogForClient(): key, group, label,
 *               description, crew, line, builtin, placeholders
 *   rows        dbo.custom_messages rows of the department (every crew)
 *   categoryId  the crew being edited, or null for the department
 *
 * For each message it shows the text in use and where it comes from (this
 * crew / the department / built-in), a box to reword it, placeholder chips
 * that insert at the cursor, a live preview with sample values, and Save /
 * Clear. Saving and clearing go through PUT /api/custom-messages and
 * POST /api/custom-messages/clear; the server checks the person's rights.
 *
 *     window.CustomMessagesEditor.mount(container, data)
 */
(function () {
    "use strict";

    /** CSRF token from the page's meta tag. */
    const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";

    /**
     * Sample values for the preview. Already formatted like the real texts
     * (e.g. {duty} starts with a new line).
     *
     * @param {string} siteName
     * @returns {Record<string, string>}
     */
    function sampleValues(siteName) {
        return {
            siteName: siteName || "Site",
            firstName: "Jake",
            googleEmail: "jake@gmail.com",
            shiftType: "Security",
            crew: "Security",
            shiftLabel: "Gate AM",
            time: "7:00 AM",
            endTime: "9:00 AM",
            date: "Saturday, July 4",
            location: "Gate B",
            code: "SASE",
            role: " as Keyman",
            roleName: "Keyman",
            duty: "\nDuty: East door",
            leads: "\nKeyman: Sam Rivera (518-555-0142)",
            place: " (Gate B)",
            rendezvous: "\nMeet-up: Gate B. By the north doors.",
            meetup: "\nMeet-up: Gate B. Radio table.",
            minutes: "10",
            people: "Ann Lee (518-555-0199)",
            before: "\nBefore you: Ann Lee (518-555-0199)",
            after: "\nNext: Bo Diaz (518-555-0111)",
            // Scheduler callouts (3.12.0)
            other: "Signs · Afternoon at Lot C",
            when: "after",
            gap: "10",
            start: "7:00 AM",
            end: "3:00 PM",
            hours: "8",
            limit: "6",
            shifts: "3",
            // Scheduler callout and account messages (3.14.0)
            name: "Ann Lee",
            departmentName: "Parking",
            link: "https://example.org/my-account",
            // Campaign Center (3.20.0)
            year: "2027",
        };
    }

    /**
     * Fill {placeholders} the same way the server does: known names are
     * replaced, unknown ones are left as typed.
     *
     * @param {string} body
     * @param {Record<string, string>} values
     * @returns {string}
     */
    function fill(body, values) {
        return String(body || "").replace(/\{(\w+)\}/g, (whole, name) =>
            Object.prototype.hasOwnProperty.call(values, name) ? values[name] : whole);
    }

    /**
     * Placeholder names in `body` that the message does not know.
     *
     * @param {string} body
     * @param {string[]} allowed
     * @returns {string[]}
     */
    function unknownPlaceholders(body, allowed) {
        const names = [...String(body || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
        return [...new Set(names.filter((n) => !allowed.includes(n)))];
    }

    /**
     * The wording in use for a message at this scope, and where it comes from.
     *
     * @param {Array<object>} rows
     * @param {object} def           Catalogue entry
     * @param {number|null} categoryId
     * @returns {{ own: object|null, body: string, source: "crew"|"department"|"builtin",
     *             inherited: string, inheritedSource: "department"|"builtin" }}
     */
    function resolve(rows, def, categoryId) {
        const deptRow = rows.find((r) => r.template_key === def.key && r.category_id == null) || null;
        const crewRow = categoryId == null
            ? null
            : rows.find((r) => r.template_key === def.key && r.category_id != null
                && Number(r.category_id) === Number(categoryId)) || null;
        const own = categoryId == null ? deptRow : crewRow;
        const inheritedSource = categoryId != null && deptRow ? "department" : "builtin";
        const inherited = inheritedSource === "department" ? deptRow.body : def.builtin;
        if (own) return { own, body: own.body, source: categoryId == null ? "department" : "crew", inherited, inheritedSource };
        return { own: null, body: inherited, source: inheritedSource, inherited, inheritedSource };
    }

    /** Labels for where a wording comes from. */
    const SOURCE_LABEL = { crew: "This crew's wording", department: "Department wording", builtin: "Built-in" };

    /**
     * Create an element with classes and optional text.
     *
     * @param {string} tag
     * @param {string} [className]
     * @param {string} [text]
     * @returns {HTMLElement}
     */
    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    /**
     * Send a save or clear request.
     *
     * @param {string} url
     * @param {string} method
     * @param {object} body
     * @returns {Promise<Array<object>>} The department's rows after the change
     * @throws {Error} With the server's message
     */
    async function send(url, method, body) {
        const resp = await fetch(url, {
            method,
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
            body: JSON.stringify(body),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success) throw new Error(data.error || "Something went wrong.");
        return data.rows || [];
    }

    /**
     * Build one collapsed accordion item for a message group (3.12.1,
     * Department Settings → Messaging): the group's name, whether crews can
     * override it, and how many of its messages have been reworded.
     *
     * @param {HTMLElement} container  The `.accordion` element
     * @param {string} group
     * @param {boolean} crewOverridable
     * @param {number} index  For unique ids
     * @returns {{ body: HTMLElement, count: HTMLElement }}
     */
    function accordionItem(container, group, crewOverridable, index) {
        const item = el("div", "accordion-item");
        const headerId = `cm-acc-h-${index}`;
        const bodyId = `cm-acc-b-${index}`;
        const header = el("h3", "accordion-header");
        header.id = headerId;
        const btn = el("button", "accordion-button collapsed");
        btn.type = "button";
        btn.setAttribute("data-bs-toggle", "collapse");
        btn.setAttribute("data-bs-target", `#${bodyId}`);
        btn.setAttribute("aria-expanded", "false");
        btn.setAttribute("aria-controls", bodyId);
        btn.appendChild(el("span", "me-auto", group));
        btn.appendChild(el(
            "span",
            `badge cm-scope-badge ${crewOverridable ? "cm-scope-crew" : "cm-scope-department"} me-2`,
            crewOverridable ? "Crews can override" : "Department only",
        ));
        const count = el("span", "badge cm-count-badge me-2");
        btn.appendChild(count);
        header.appendChild(btn);
        const collapse = el("div", "accordion-collapse collapse");
        collapse.id = bodyId;
        collapse.setAttribute("aria-labelledby", headerId);
        const body = el("div", "accordion-body");
        collapse.appendChild(body);
        item.append(header, collapse);
        container.appendChild(item);
        return { body, count };
    }

    /**
     * Mount the editor.
     *
     * @param {HTMLElement} container
     * @param {{ catalog: Array<object>, rows: Array<object>, categoryId: number|null,
     *           scopeName: string, bodyMax: number, siteName: string, canEdit: boolean }} data
     * @param {{ accordion?: boolean }} [options]
     *        accordion (3.12.1): each group is a collapsed Bootstrap accordion
     *        item in `container` (which should have the `accordion` class),
     *        with a "Crews can override" / "Department only" badge and a
     *        reworded count; otherwise groups are headings, as before.
     * @returns {void}
     */
    function mount(container, data, options = {}) {
        if (!container || !data) return;
        let rows = Array.isArray(data.rows) ? data.rows : [];
        const categoryId = data.categoryId == null ? null : Number(data.categoryId);
        const samples = sampleValues(data.siteName);
        const max = Number(data.bodyMax) || 1600;
        const catalog = (data.catalog || []).filter((m) => categoryId == null || m.crew);
        const accordion = options.accordion === true;

        container.replaceChildren();
        let lastGroup = null;
        /** @type {HTMLElement} Where the current group's messages go. */
        let target = container;
        /** @type {Map<string, { count: HTMLElement, defs: object[] }>} accordion groups */
        const groups = new Map();

        /**
         * Repaint a group's "N of M reworded" badge (accordion only).
         *
         * @param {string} group
         * @returns {void}
         */
        function paintGroupCount(group) {
            const g = groups.get(group);
            if (!g) return;
            const own = g.defs.filter((d) => resolve(rows, d, categoryId).own).length;
            g.count.textContent = `${own} of ${g.defs.length} reworded`;
            g.count.classList.toggle("cm-count-some", own > 0);
        }

        catalog.forEach((def) => {
            if (def.group !== lastGroup) {
                lastGroup = def.group;
                if (accordion) {
                    const defs = catalog.filter((d) => d.group === def.group);
                    const item = accordionItem(container, def.group, defs.some((d) => d.crew), groups.size);
                    groups.set(def.group, { count: item.count, defs });
                    target = item.body;
                } else {
                    container.appendChild(el("h3", "h6 cm-group-heading", def.group));
                }
            }

            const card = el("div", "cm-message");
            const head = el("div", "d-flex align-items-center justify-content-between flex-wrap gap-2");
            head.appendChild(el("span", "cm-message-label", def.label));
            const badge = el("span", "badge cm-source-badge");
            head.appendChild(badge);
            card.appendChild(head);
            card.appendChild(el("p", "small text-muted mb-2", def.description));

            const fieldId = `cm-${def.key.replace(/\W/g, "-")}`;
            const label = el("label", "visually-hidden", `${def.label} text`);
            label.htmlFor = fieldId;
            const box = /** @type {HTMLTextAreaElement} */ (el("textarea", "form-control cm-body"));
            box.id = fieldId;
            box.rows = def.line ? 2 : 4;
            box.maxLength = max;
            box.disabled = !data.canEdit;
            card.appendChild(label);
            card.appendChild(box);

            const chips = el("div", "cm-chips mt-1");
            chips.appendChild(el("span", "small text-muted me-1", "Insert:"));
            def.placeholders.forEach((name) => {
                const chip = el("button", "btn btn-sm btn-outline-secondary cm-chip", `{${name}}`);
                chip.type = "button";
                chip.disabled = !data.canEdit;
                chip.addEventListener("click", () => {
                    const start = box.selectionStart ?? box.value.length;
                    const end = box.selectionEnd ?? box.value.length;
                    box.setRangeText(`{${name}}`, start, end, "end");
                    box.focus();
                    box.dispatchEvent(new Event("input"));
                });
                chips.appendChild(chip);
            });
            card.appendChild(chips);

            const warn = el("div", "small text-danger mt-1 d-none");
            card.appendChild(warn);

            const previewLabel = el("div", "small fw-semibold mt-2", "Preview (sample details)");
            const preview = el("div", "cm-preview");
            preview.setAttribute("aria-live", "polite");
            card.appendChild(previewLabel);
            card.appendChild(preview);

            const actions = el("div", "d-flex align-items-center gap-2 mt-2 flex-wrap");
            const saveBtn = el("button", "btn btn-secondary btn-sm", "Save");
            saveBtn.type = "button";
            const clearBtn = el("button", "btn btn-outline-secondary btn-sm");
            clearBtn.type = "button";
            const count = el("span", "small text-muted");
            const status = el("span", "small");
            status.setAttribute("role", "status");
            actions.append(saveBtn, clearBtn, count, status);
            card.appendChild(actions);
            target.appendChild(card);

            /** Repaint everything that depends on the saved rows. */
            function paintSaved() {
                const r = resolve(rows, def, categoryId);
                box.value = r.body;
                badge.textContent = SOURCE_LABEL[r.source];
                badge.className = `badge cm-source-badge cm-source-${r.source}`;
                clearBtn.textContent = r.inheritedSource === "department"
                    ? "Clear (use department wording)"
                    : "Clear (use built-in)";
                clearBtn.disabled = !data.canEdit || !r.own;
                saveBtn.disabled = !data.canEdit;
                paintPreview();
                paintGroupCount(def.group);
            }

            /** Repaint the preview, count and placeholder warning from the box. */
            function paintPreview() {
                const text = box.value;
                const filled = fill(text, samples).trim();
                preview.textContent = filled || (def.line ? "(left out)" : "(empty)");
                count.textContent = `${text.length} / ${max}`;
                const unknown = unknownPlaceholders(text, def.placeholders);
                warn.textContent = unknown.length
                    ? `Not a placeholder for this message: ${unknown.map((n) => `{${n}}`).join(", ")} (it will be sent as typed).`
                    : "";
                warn.classList.toggle("d-none", unknown.length === 0);
            }

            box.addEventListener("input", () => {
                paintPreview();
                status.className = "small text-muted";
                status.textContent = "Not saved yet.";
            });

            saveBtn.addEventListener("click", async () => {
                saveBtn.disabled = true;
                status.className = "small text-muted";
                status.textContent = "Saving…";
                try {
                    rows = await send("/api/custom-messages", "PUT", { key: def.key, categoryId, body: box.value });
                    paintSaved();
                    status.className = "small text-success";
                    status.textContent = "Saved.";
                } catch (err) {
                    status.className = "small text-danger";
                    status.textContent = err.message;
                    saveBtn.disabled = !data.canEdit;
                }
            });

            clearBtn.addEventListener("click", async () => {
                clearBtn.disabled = true;
                status.className = "small text-muted";
                status.textContent = "Clearing…";
                try {
                    rows = await send("/api/custom-messages/clear", "POST", { key: def.key, categoryId });
                    paintSaved();
                    status.className = "small text-success";
                    status.textContent = "Cleared.";
                } catch (err) {
                    status.className = "small text-danger";
                    status.textContent = err.message;
                    paintSaved();
                }
            });

            paintSaved();
        });
    }

    /**
     * Read the page's JSON data block.
     *
     * @param {string} id
     * @returns {object|null}
     */
    function readData(id) {
        const node = document.getElementById(id);
        if (!node) return null;
        try {
            return JSON.parse(node.textContent || "null");
        } catch (err) {
            console.error("[customMessagesEditor] could not read", id, err);
            return null;
        }
    }

    window.CustomMessagesEditor = { mount, readData };
})();
