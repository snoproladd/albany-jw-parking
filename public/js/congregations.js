/**
 * @file congregations.js
 * @description The Congregations page (3.26.0): add, edit, attending or not,
 * delete, and upload a CSV with a preview. Every save goes to
 * /api/convention/congregations/... (routes/congregationRoutes.js), then the
 * page reloads with the message.
 */
(() => {
    "use strict";

    const API = "/api/convention/congregations";
    const MESSAGE_KEY = "congregations.message";
    const byId = (id) => document.getElementById(id);

    const statusBox = byId("cgStatus");
    const table = byId("cgTable");
    if (!table) return;
    const rows = Array.from(table.tBodies[0].rows);

    // ── Helpers ──────────────────────────────────────────────────────────

    /**
     * Show a message at the top of the page.
     *
     * @param {string} text
     * @param {"success"|"danger"|"warning"} [kind]
     * @returns {void}
     */
    function showStatus(text, kind = "danger") {
        const box = document.createElement("div");
        box.className = `alert alert-${kind}`;
        box.textContent = text;
        statusBox.replaceChildren(box);
        box.scrollIntoView({ block: "nearest" });
    }

    /**
     * POST to the server.
     *
     * @param {string} action
     * @param {object|Blob} body  JSON, or a file sent as it is.
     * @returns {Promise<any>} The answer.
     * @throws {Error} With a message to show.
     */
    async function send(action, body) {
        const isFile = body instanceof Blob;
        let res;
        try {
            res = await fetch(`${API}/${action}`, {
                method: "POST",
                headers: {
                    "Content-Type": isFile ? "application/octet-stream" : "application/json",
                    "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]')?.content || "",
                    Accept: "application/json",
                },
                body: isFile ? body : JSON.stringify(body),
            });
        } catch {
            throw new Error("The site couldn't be reached. Please try again.");
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "That didn't work. Reload the page and try again.");
        return data;
    }

    /**
     * Reload, and show a message afterwards.
     *
     * @param {string} message
     * @returns {void}
     */
    function reloadWith(message) {
        try { sessionStorage.setItem(MESSAGE_KEY, message); } catch { /* the list shows it anyway */ }
        window.location.reload();
    }

    try {
        const message = sessionStorage.getItem(MESSAGE_KEY);
        sessionStorage.removeItem(MESSAGE_KEY);
        if (message) showStatus(message, "success");
    } catch { /* storage is off */ }

    /**
     * The congregation a table row is about.
     *
     * @param {HTMLTableRowElement} row
     * @returns {{ name: string, state: string }}
     */
    const congregationOf = (row) => ({ name: row.dataset.name, state: row.dataset.state });

    /**
     * "1 volunteer", "4 volunteers".
     *
     * @param {number} n
     * @param {string} one
     * @returns {string}
     */
    const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

    // ── Search and filter ────────────────────────────────────────────────

    const search = byId("cgSearch");
    const filter = byId("cgFilter");

    /** Show the rows that match, and how many. @returns {void} */
    function applyFilter() {
        const text = search.value.trim().toLowerCase();
        let shown = 0;
        rows.forEach((row) => {
            const match = `${row.dataset.name}, ${row.dataset.state}`.toLowerCase().includes(text)
                && (filter.value === "all" || row.dataset.attending === filter.value);
            row.classList.toggle("d-none", !match);
            if (match) shown++;
        });
        const attending = rows.filter((r) => r.dataset.attending === "yes").length;
        byId("cgCount").textContent = shown === rows.length
            ? `(${rows.length}, ${attending} attending)`
            : `(${shown} of ${rows.length})`;
        byId("cgNone").classList.toggle("d-none", shown > 0);
    }
    search.addEventListener("input", applyFilter);
    filter.addEventListener("change", applyFilter);
    applyFilter();

    // ── Add one ──────────────────────────────────────────────────────────

    byId("cgAddForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const button = ev.target.querySelector("button");
        button.disabled = true;
        try {
            const data = await send("add", { name: byId("cgAddName").value, state: byId("cgAddState").value });
            reloadWith(data.message);
        } catch (err) {
            showStatus(err.message);
            button.disabled = false;
        }
    });

    // ── Attending or not ─────────────────────────────────────────────────

    table.addEventListener("change", async (ev) => {
        const box = ev.target.closest('[data-action="attending"]');
        if (!box) return;
        const row = box.closest("tr");
        box.disabled = true;
        try {
            await send("attending", { ...congregationOf(row), attending: box.checked });
            row.dataset.attending = box.checked ? "yes" : "no";
            statusBox.replaceChildren();
            applyFilter();
        } catch (err) {
            box.checked = !box.checked;
            showStatus(err.message);
        }
        box.disabled = false;
    });

    // ── A new list every year (3.27.0) ───────────────────────────────────

    /**
     * Send something from a button, then reload with the answer.
     *
     * @param {HTMLButtonElement} button
     * @param {string} action
     * @param {object} body
     * @returns {Promise<void>}
     */
    async function sendFrom(button, action, body) {
        button.disabled = true;
        try {
            const data = await send(action, body);
            reloadWith(data.message || "Saved.");
        } catch (err) {
            showStatus(err.message);
            button.disabled = false;
        }
    }

    byId("cgPending")?.addEventListener("click", (ev) => {
        const button = ev.target.closest("[data-ready]");
        if (button) sendFrom(button, "ready", { useLast: button.dataset.ready === "last" });
    });

    byId("cgNewList")?.addEventListener("click", () => {
        bootstrap.Modal.getOrCreateInstance(byId("cgNewListModal")).show();
    });
    byId("cgNewListYes").addEventListener("click", (ev) => {
        bootstrap.Modal.getOrCreateInstance(byId("cgNewListModal")).hide();
        sendFrom(ev.currentTarget, "new-list", {});
    });

    byId("cgUnmatched")?.addEventListener("click", (ev) => {
        const button = ev.target.closest("button[data-action]");
        if (!button) return;
        const group = button.closest("[data-label]");
        const { label } = group.dataset;
        if (button.dataset.action === "move") {
            sendFrom(button, "move", { label, to: group.querySelector("select").value });
            return;
        }
        const at = label.lastIndexOf(",");
        const listed = button.dataset.listed === "yes";
        const name = at < 0 ? label : label.slice(0, at);
        const state = at < 0 ? "" : label.slice(at + 1).trim();
        if (listed) sendFrom(button, "attending", { name, state, attending: true });
        else sendFrom(button, "add", { name, state });
    });

    // ── Edit and delete ──────────────────────────────────────────────────

    const modalEl = byId("cgModal");
    const modalError = byId("cgModalError");
    const editName = byId("cgEditName");
    const editState = byId("cgEditState");

    /** @type {{ action: "edit"|"delete", row: HTMLTableRowElement }|null} */
    let open = null;

    /**
     * Open the box for editing or deleting a row.
     *
     * @param {"edit"|"delete"} action
     * @param {HTMLTableRowElement} row
     * @returns {void}
     */
    function openModal(action, row) {
        open = { action, row };
        const { name, state } = congregationOf(row);
        const people = Number(row.dataset.volunteers);
        const editing = action === "edit";
        byId("cgModalTitle").textContent = editing ? `Edit ${name}, ${state}` : `Delete ${name}, ${state}?`;
        byId("cgModalFields").classList.toggle("d-none", !editing);
        editName.value = name;
        editState.value = state;
        byId("cgModalNote").textContent = editing
            ? (people
                ? `${count(people, "volunteer")} ${people === 1 ? "has" : "have"} it. Saving changes it on their record${people === 1 ? "" : "s"} too.`
                : "No volunteer has it yet.")
            : "It comes off the list for good. To only stop offering it, turn off Attending instead.";
        const save = byId("cgModalSave");
        save.textContent = editing ? "Save" : "Delete";
        save.className = `btn ${editing ? "btn-primary" : "btn-danger"}`;
        save.disabled = false;
        modalError.classList.add("d-none");
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }

    table.addEventListener("click", (ev) => {
        const button = ev.target.closest('button[data-action="edit"], button[data-action="delete"]');
        if (button) openModal(button.dataset.action, button.closest("tr"));
    });

    byId("cgModalForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (!open) return;
        const save = byId("cgModalSave");
        save.disabled = true;
        const congregation = congregationOf(open.row);
        try {
            const data = open.action === "edit"
                ? await send("rename", { from: congregation, to: { name: editName.value, state: editState.value } })
                : await send("delete", congregation);
            reloadWith(data.message);
        } catch (err) {
            modalError.textContent = err.message;
            modalError.classList.remove("d-none");
            save.disabled = false;
        }
    });

    // ── Upload ───────────────────────────────────────────────────────────

    const fileInput = byId("cgFile");
    const preview = byId("cgPreview");
    const previewBody = byId("cgPreviewBody");
    const importButton = byId("cgImport");
    const markMissing = byId("cgMarkMissing");

    /** @type {{ rows: Array<{ name: string, state: string }>, added: any[], again: any[], missing: any[] }|null} */
    let upload = null;

    /**
     * A heading with a list under it, for the preview.
     *
     * @param {string} title
     * @param {string[]} items
     * @param {{ open?: boolean, className?: string }} [opts]
     * @returns {HTMLElement}
     */
    function group(title, items, { open: isOpen = false, className = "" } = {}) {
        const details = document.createElement("details");
        details.open = isOpen;
        const summary = document.createElement("summary");
        summary.textContent = title;
        summary.className = className;
        const list = document.createElement("ul");
        list.className = "cg-list";
        list.append(...items.map((text) => {
            const li = document.createElement("li");
            li.textContent = text;
            return li;
        }));
        details.append(summary, list);
        return details;
    }

    /** Whether Save has anything to do. @returns {void} */
    function syncImport() {
        importButton.disabled = !upload || !upload.rows.length
            || !(upload.added.length || upload.again.length || (markMissing.checked && upload.missing.length));
    }

    /** Put the upload away. @returns {void} */
    function closePreview() {
        upload = null;
        preview.classList.add("d-none");
        fileInput.value = "";
    }

    /**
     * Show what an upload would do.
     *
     * @param {any} data  The answer to /preview.
     * @returns {void}
     */
    function showPreview(data) {
        upload = data;
        const label = (c) => `${c.name}, ${c.state}`;
        const similar = data.added.filter((c) => c.similar);
        const parts = [];

        if (data.problems.length) {
            parts.push(group(
                `${count(data.problems.length, "row")} can't be used and will be left out`,
                data.problems.map((p) => `Line ${p.line}: ${p.text || "(blank)"} — ${p.reason}`),
                { open: true, className: "text-danger fw-semibold" },
            ));
        }
        if (similar.length) {
            parts.push(group(
                `${similar.length} new ${similar.length === 1 ? "one looks" : "ones look"} like one already on the list`,
                similar.map((c) => `Line ${c.line}: ${label(c)} — already there: ${c.similar}`),
                { open: true, className: "text-warning-emphasis fw-semibold" },
            ));
            const hint = document.createElement("p");
            hint.className = "form-text";
            hint.textContent = "If they're the same, cancel and use Edit on the one in the list, or correct the file.";
            parts.push(hint);
        }
        if (data.added.length) parts.push(group(`${data.added.length} new`, data.added.map(label)));
        if (data.again.length) parts.push(group(`${data.again.length} attending again`, data.again.map(label)));
        const same = document.createElement("p");
        same.className = "mb-0";
        same.textContent = `${data.same} already on the list.`;
        parts.push(same);
        previewBody.replaceChildren(...parts);

        markMissing.checked = false;
        byId("cgMissingBox").classList.toggle("d-none", !data.missing.length || !data.rows.length);
        byId("cgMissingLabel").textContent =
            `Mark the ${data.missing.length} that ${data.missing.length === 1 ? "isn't" : "aren't"} in this file as not attending`;
        byId("cgMissingList").replaceChildren(...data.missing.map((c) => {
            const li = document.createElement("li");
            li.textContent = `${label(c)}${c.volunteers ? ` (${count(c.volunteers, "volunteer")}, who keep it)` : ""}`;
            return li;
        }));

        preview.classList.remove("d-none");
        syncImport();
        preview.focus();
    }

    fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        if (!file) return;
        statusBox.replaceChildren();
        preview.classList.add("d-none");
        upload = null;
        try {
            // Copied first, so the file can be corrected and chosen again.
            showPreview(await send("preview", new Blob([await file.arrayBuffer()])));
        } catch (err) {
            showStatus(err.message);
        }
        fileInput.value = "";
    });

    markMissing.addEventListener("change", syncImport);
    byId("cgCancelPreview").addEventListener("click", closePreview);

    importButton.addEventListener("click", async () => {
        if (!upload) return;
        importButton.disabled = true;
        try {
            const data = await send("import", {
                rows: upload.rows.map(({ name, state }) => ({ name, state })),
                markMissing: markMissing.checked,
            });
            reloadWith(data.message);
        } catch (err) {
            showStatus(err.message);
            syncImport();
        }
    });
})();
