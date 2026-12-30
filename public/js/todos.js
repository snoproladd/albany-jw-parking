/**
 * @file todos.js
 * @description The To-Do List page (3.34.0,
 * views/authentication_and_accounts/todos.ejs): lists, adds and changes items
 * through /api/todos. Everything typed by people is set as text, never HTML.
 * The CSRF token is added by csrfFetch.js. A past year only lists.
 */

import { dueLabel } from "./todoDates.js";

/** @typedef {import("../../lib/todos.js").Todo} Todo */

const page = JSON.parse(document.getElementById("todosJson").textContent);
const isOpenYear = page.year === page.activeYear;

/** @type {Todo[]} */
let items = [];
/** @type {Todo[]} */
let leftOver = [];
/** @type {Array<{ id: number, name: string }>} */
let people = [];

/** Which list shows: "open", "mine" or "done". */
let showing = "open";

/** Items whose details are open, kept across redraws. @type {Set<number>} */
const expanded = new Set();

/** The item in the edit window; null for a new one. @type {Todo|null} */
let editing = null;

/** The item in the delete window. @type {Todo|null} */
let deleting = null;

const $ = (id) => document.getElementById(id);

/**
 * An element with a class and text.
 *
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/**
 * A small button.
 *
 * @param {string} text
 * @param {string} style  Bootstrap's name for it, e.g. "outline-secondary".
 * @param {() => void} onClick
 * @param {string} [label]  For screen readers, when the text alone doesn't say which item.
 * @returns {HTMLButtonElement}
 */
function button(text, style, onClick, label = "") {
    const node = /** @type {HTMLButtonElement} */ (el("button", `btn btn-sm btn-${style}`, text));
    node.type = "button";
    if (label) node.setAttribute("aria-label", label);
    node.addEventListener("click", onClick);
    return node;
}

/**
 * Show or clear the message above the list.
 *
 * @param {string} [text]
 * @returns {void}
 */
function showError(text = "") {
    $("tdError").textContent = text;
    $("tdError").hidden = !text;
}

/**
 * A request to the server.
 *
 * @param {string} method
 * @param {string} url
 * @param {object} [body]
 * @returns {Promise<any>}
 * @throws {Error} With what to tell the person.
 */
async function send(method, url, body) {
    let res;
    try {
        res = await fetch(url, {
            method,
            headers: body ? { "Content-Type": "application/json" } : {},
            body: body ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new Error("The site couldn't be reached. Check your connection and try again.");
    }
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error || "That didn't work. Please try again.");
    return answer;
}

/**
 * Fetch the lists and draw them.
 *
 * @returns {Promise<void>}
 */
async function load() {
    const answer = await send("GET", `/api/todos?year=${page.year}`);
    ({ items, leftOver, people } = answer);
    draw();
}

/**
 * Do something on the server, then draw the lists afresh.
 *
 * @param {() => Promise<any>} action
 * @returns {Promise<boolean>} Whether it worked.
 */
async function change(action) {
    showError();
    try {
        await action();
        await load();
        return true;
    } catch (err) {
        showError(err.message);
        return false;
    }
}

/**
 * A moment as a short date.
 *
 * @param {string} iso
 * @returns {string}
 */
function shortDate(iso) {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The part of an item that opens: details, notes and buttons.
 *
 * @param {Todo} item
 * @returns {HTMLElement}
 */
function drawMore(item) {
    const more = el("div", "td-more");
    more.id = `td-more-${item.id}`;
    if (item.details) more.append(el("p", "td-text", item.details));

    const about = [`Added by ${item.createdByName || "someone"} ${shortDate(item.createdAt)}`];
    if (item.doneAt) about.push(`done by ${item.doneByName || "someone"} ${shortDate(item.doneAt)}`);
    if (item.repeatYearly) about.push("every year");
    if (item.lessonId) about.push("made into a lesson");
    more.append(el("p", "small text-muted mb-2", about.join(" · ")));

    if (item.notes.length) {
        const notes = el("ul", "td-notes");
        notes.append(...item.notes.map((n) => {
            const row = el("li", "td-text", n.note);
            row.append(el("span", "small text-muted ms-2", `${n.by || "Someone"}, ${shortDate(n.at)}`));
            return row;
        }));
        more.append(notes);
    }
    if (!isOpenYear) return more;

    const form = /** @type {HTMLFormElement} */ (el("form", "input-group input-group-sm mb-2"));
    const input = /** @type {HTMLInputElement} */ (el("input", "form-control"));
    input.type = "text";
    input.maxLength = page.limits.note;
    input.placeholder = "Add a note";
    input.setAttribute("aria-label", `Add a note to ${item.title}`);
    const add = /** @type {HTMLButtonElement} */ (el("button", "btn btn-outline-secondary", "Add note"));
    add.type = "submit";
    form.append(input, add);
    form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (!input.value.trim() || add.disabled) return;
        add.disabled = true;
        if (!await change(() => send("POST", `/api/todos/${item.id}/notes`, { note: input.value }))) add.disabled = false;
    });
    more.append(form);

    const buttons = el("div", "d-flex flex-wrap gap-2");
    if (page.canManage || item.createdBy === page.me.id) {
        buttons.append(
            button("Edit", "outline-secondary", () => openEdit(item), `Edit ${item.title}`),
            button("Delete", "outline-danger", () => openDelete(item), `Delete ${item.title}`),
        );
    }
    if (page.canLessons && !item.lessonId) buttons.append(lessonLink(item));
    if (buttons.childElementCount) more.append(buttons);
    return more;
}

/**
 * The link that starts a lesson from an item.
 *
 * @param {Todo} item
 * @returns {HTMLAnchorElement}
 */
function lessonLink(item) {
    const link = /** @type {HTMLAnchorElement} */ (el("a", "btn btn-sm btn-outline-secondary", "To Lessons Learned"));
    link.href = `/oversight/tools/lessons-learned?todo=${item.id}`;
    link.setAttribute("aria-label", `Start a lesson from ${item.title}`);
    return link;
}

/**
 * One item.
 *
 * @param {Todo} item
 * @returns {HTMLElement}
 */
function drawItem(item) {
    const row = el("li", `td-item${item.doneAt ? " td-item--done" : ""}`);
    const line = el("div", "td-line");

    const box = /** @type {HTMLInputElement} */ (el("input", "form-check-input td-check"));
    box.type = "checkbox";
    box.checked = Boolean(item.doneAt);
    box.disabled = !isOpenYear;
    box.setAttribute("aria-label", `Done: ${item.title}`);
    box.addEventListener("change", async () => {
        box.disabled = true;
        if (!await change(() => send("POST", `/api/todos/${item.id}/done`, { done: box.checked }))) draw();
    });

    const isExpanded = expanded.has(item.id);
    const title = /** @type {HTMLButtonElement} */ (el("button", "td-title", item.title));
    title.type = "button";
    title.setAttribute("aria-expanded", String(isExpanded));
    title.setAttribute("aria-controls", `td-more-${item.id}`);
    title.addEventListener("click", () => {
        if (!expanded.delete(item.id)) expanded.add(item.id);
        draw();
        document.querySelector(`[aria-controls="td-more-${item.id}"]`)?.focus();
    });

    const facts = el("span", "td-facts");
    const due = item.doneAt ? null : dueLabel(item.dueDate, page.today);
    if (due) facts.append(el("span", `td-due td-due--${due.tone}`, due.text));
    if (item.assignedName) facts.append(el("span", "small text-muted", item.assignedTo === page.me.id ? "You" : item.assignedName));
    if (item.notes.length) facts.append(el("span", "small text-muted", item.notes.length === 1 ? "1 note" : `${item.notes.length} notes`));

    line.append(box, title, facts);
    const more = drawMore(item);
    more.hidden = !isExpanded;
    row.append(line, more);
    return row;
}

/**
 * Last year's items, each to bring over or make into a lesson.
 *
 * @returns {void}
 */
function drawLeftOver() {
    const box = $("tdLeftOver");
    if (!box) return;
    box.hidden = !leftOver.length;
    $("tdLeftOverList").replaceChildren(...leftOver.map((item) => {
        const row = el("li", "td-line td-left");
        const what = el("span", "td-left-title", item.title);
        const why = item.doneAt ? "every year" : item.repeatYearly ? "left open, every year" : "left open";
        what.append(el("span", "small text-muted ms-2", why));
        const buttons = el("span", "d-flex flex-wrap gap-2");
        const bring = button(`Bring into ${page.activeYear}`, "primary", async () => {
            bring.disabled = true;
            if (!await change(() => send("POST", `/api/todos/${item.id}/carry`))) bring.disabled = false;
        }, `Bring into ${page.activeYear}: ${item.title}`);
        buttons.append(bring);
        if (page.canLessons && !item.lessonId) buttons.append(lessonLink(item));
        row.append(what, buttons);
        return row;
    }));
}

/**
 * Draw everything from what was fetched.
 *
 * @returns {void}
 */
function draw() {
    const lists = {
        open: items.filter((t) => !t.doneAt),
        mine: items.filter((t) => !t.doneAt && t.assignedTo === page.me.id),
        done: items.filter((t) => t.doneAt),
    };
    for (const [name, list] of Object.entries(lists)) {
        document.querySelector(`[data-td-count="${name}"]`).textContent = String(list.length);
        const tab = document.querySelector(`[data-td-show="${name}"]`);
        tab.classList.toggle("active", name === showing);
        tab.setAttribute("aria-pressed", String(name === showing));
    }
    const empty = {
        open: items.length ? "Everything is done." : isOpenYear ? "Nothing on the list yet. Add the first item above." : "Nothing was on the list that year.",
        mine: "Nothing is assigned to you.",
        done: "Nothing is done yet.",
    };
    $("tdEmpty").textContent = lists[showing].length ? "" : empty[showing];
    $("tdEmpty").hidden = lists[showing].length > 0;
    $("tdList").replaceChildren(...lists[showing].map(drawItem));
    drawLeftOver();
}

/**
 * The Bootstrap window of an element.
 *
 * @param {string} id
 * @returns {{ show: () => void, hide: () => void }}
 */
const windowOf = (id) => window.bootstrap.Modal.getOrCreateInstance($(id));

/**
 * Open the edit window.
 *
 * @param {Todo|null} item  null for a new one.
 * @param {string} [title]  What was typed already, for a new one.
 * @returns {void}
 */
function openEdit(item, title = "") {
    editing = item;
    $("tdEditTitle").textContent = item ? "Edit to-do" : "New to-do";
    $("tdEditError").hidden = true;
    $("tdTitle").value = item?.title ?? title;
    $("tdDetails").value = item?.details ?? "";
    $("tdDue").value = item?.dueDate ?? "";
    $("tdYearly").checked = item?.repeatYearly ?? false;

    const who = $("tdWho");
    // Whoever is on it now, and the person using the page, can always be chosen.
    const choices = new Map(people.map((p) => [p.id, p.name]));
    choices.set(page.me.id, `${page.me.name} (you)`);
    if (item?.assignedTo && !choices.has(item.assignedTo)) choices.set(item.assignedTo, item.assignedName || "Someone");
    who.replaceChildren(new Option("Nobody yet", ""), ...[...choices].map(([id, name]) => new Option(name, String(id))));
    who.value = item?.assignedTo ? String(item.assignedTo) : "";
    windowOf("tdEdit").show();
}

/**
 * Open the delete window.
 *
 * @param {Todo} item
 * @returns {void}
 */
function openDelete(item) {
    deleting = item;
    $("tdDeleteName").textContent = item.title;
    windowOf("tdDelete").show();
}

/**
 * Wire the forms of an open year.
 *
 * @returns {void}
 */
function wireForms() {
    $("tdAdd").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const input = $("tdAddTitle");
        const add = ev.target.querySelector("[type=submit]");
        if (!input.value.trim() || add.disabled) return;
        add.disabled = true;
        if (await change(() => send("POST", "/api/todos", { title: input.value }))) input.value = "";
        add.disabled = false;
        input.focus();
    });
    $("tdAddMore").addEventListener("click", () => openEdit(null, $("tdAddTitle").value));

    $("tdEditForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const save = $("tdSave");
        if (save.disabled) return;
        save.disabled = true;
        $("tdEditError").hidden = true;
        try {
            await send(editing ? "PUT" : "POST", editing ? `/api/todos/${editing.id}` : "/api/todos", {
                title: $("tdTitle").value,
                details: $("tdDetails").value,
                dueDate: $("tdDue").value,
                assignedTo: Number($("tdWho").value) || null,
                repeatYearly: $("tdYearly").checked,
            });
            if (!editing) $("tdAddTitle").value = "";
            windowOf("tdEdit").hide();
            await change(async () => {});
        } catch (err) {
            $("tdEditError").textContent = err.message;
            $("tdEditError").hidden = false;
        } finally {
            save.disabled = false;
        }
    });

    $("tdDeleteYes").addEventListener("click", async () => {
        windowOf("tdDelete").hide();
        if (deleting) await change(() => send("DELETE", `/api/todos/${deleting.id}`));
    });
}

document.querySelectorAll("[data-td-show]").forEach((tab) => tab.addEventListener("click", () => {
    showing = tab.dataset.tdShow;
    draw();
}));
if (isOpenYear) wireForms();
load().catch((err) => {
    $("tdEmpty").hidden = true;
    showError(err.message);
});
