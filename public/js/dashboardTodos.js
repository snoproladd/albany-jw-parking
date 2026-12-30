/**
 * @file dashboardTodos.js
 * @description The To-Do List card on the dashboard (3.34.0, views/index.ejs):
 * how many items are open, overdue and yours, and the next three
 * (GET /api/todos/summary).
 */

import { dueLabel } from "./todoDates.js";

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
 * Fill the card.
 *
 * @returns {Promise<void>}
 */
async function fillTodos() {
    const body = document.getElementById("dbTodosBody");
    if (!body) return;
    try {
        const res = await fetch("/api/todos/summary");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { open, overdue, mine, next, today } = await res.json();
        if (!open) {
            body.replaceChildren(el("p", "text-muted mb-0", "Nothing on the list."));
            return;
        }
        const counts = el("p", "mb-2");
        counts.append(el("strong", "", `${open} open`));
        if (overdue) counts.append(" · ", el("strong", "text-danger", `${overdue} overdue`));
        if (mine) counts.append(` · ${mine} yours`);
        const list = el("ul", "mb-0 ps-3");
        list.append(...next.map((item) => {
            const due = dueLabel(item.dueDate, today);
            const more = [due?.text, item.assignedName].filter(Boolean).join(" · ");
            const row = el("li", "", item.title);
            if (more) row.append(" ", el("span", due?.tone === "late" ? "small text-danger" : "small text-muted", `(${more})`));
            return row;
        }));
        body.replaceChildren(counts, list);
    } catch {
        body.replaceChildren(el("p", "text-muted mb-0", "The to-do list couldn't be loaded."));
    }
}

fillTodos();
