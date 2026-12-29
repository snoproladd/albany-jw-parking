/**
 * @file dashboardAsk.js
 * @description "What would you like to do?" on the dashboard (3.33.0,
 * views/index.ejs). While typing it lists the pages that fit, without a
 * request (smartSearch.js). Enter or Ask lets AI choose (POST /api/ask), then,
 * for people with tools, brings how-to steps from the guide
 * (POST /api/ask/steps). When AI doesn't answer, the pages found while typing
 * stay. The CSRF token is added by csrfFetch.js.
 */

import { entry, rank } from "./smartSearch.js";

/** @typedef {{ id: string, name: string, desc: string, icon: string, path: string, group: string, asks: string[] }} Place */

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
 * Set up the box.
 *
 * @returns {void}
 */
function initAsk() {
    const box = document.getElementById("dbAsk");
    const data = document.getElementById("dbAskData");
    if (!box || !data) return;

    /** @type {Place[]} */
    const places = JSON.parse(data.textContent);
    const byId = new Map(places.map((p) => [p.id, p]));
    const byWords = new Map(places.map((p) => [entry(`${p.name} ${p.group}`, p.desc, p.asks), p]));
    const words = [...byWords.keys()];

    const hasAi = box.dataset.ai === "1";
    const input = /** @type {HTMLInputElement} */ (document.getElementById("dbAskInput"));
    const button = /** @type {HTMLButtonElement|null} */ (document.getElementById("dbAskButton"));
    const status = document.getElementById("dbAskStatus");
    const list = document.getElementById("dbAskPlaces");
    const steps = document.getElementById("dbAskSteps");

    /** Goes up with each change, so a late answer to an older question is dropped. */
    let turn = 0;

    /**
     * Say something under the box; nothing hides the line.
     *
     * @param {string} text
     * @returns {void}
     */
    function say(text) {
        status.textContent = text;
        status.hidden = !text;
    }

    /**
     * Show links to places.
     *
     * @param {Array<{ place: Place, tip: string }>} found
     * @returns {void}
     */
    function showPlaces(found) {
        list.replaceChildren(...found.map(({ place, tip }) => {
            const item = el("li");
            const link = /** @type {HTMLAnchorElement} */ (el("a", "db-ask-place"));
            link.href = place.path;
            const icon = el("i", `${place.icon} db-ask-icon`);
            icon.setAttribute("aria-hidden", "true");
            const text = el("span");
            text.append(el("strong", "d-block", place.name), el("span", "db-ask-tip", tip));
            link.append(icon, text);
            item.append(link);
            return item;
        }));
        list.hidden = !found.length;
    }

    /**
     * The places that fit what is typed so far.
     *
     * @returns {Array<{ place: Place, tip: string }>}
     */
    function matches() {
        return rank(input.value, words).map((e) => byWords.get(e)).map((place) => ({ place, tip: place.desc }));
    }

    /**
     * Send a question.
     *
     * @param {string} url
     * @param {object} body
     * @returns {Promise<any>}
     * @throws {Error} With the server's words when it refused.
     */
    async function post(url, body) {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        const answer = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(answer.error || "");
            err.name = res.status === 429 ? "TooMany" : "NoAnswer";
            throw err;
        }
        return answer;
    }

    /**
     * Fetch and show the how-to steps.
     *
     * @param {string} question
     * @param {string[]} ids
     * @param {number} mine
     * @returns {Promise<void>}
     */
    async function showSteps(question, ids, mine) {
        steps.replaceChildren(el("p", "text-muted mb-0", "Getting the steps…"));
        steps.hidden = false;
        let answer = null;
        try {
            answer = await post("/api/ask/steps", { question, ids });
        } catch {
            /* the links are enough */
        }
        if (mine !== turn) return;
        if (!answer) {
            steps.hidden = true;
            return;
        }
        if (!answer.steps.length) {
            steps.replaceChildren(el("p", "text-muted mb-0", "The guide doesn't have steps for this."));
            return;
        }
        const how = el("ol", "mb-2");
        how.append(...answer.steps.map((s) => el("li", "", s)));
        const parts = [el("h3", "h6", "How to do it"), how];
        if (answer.warning) {
            const warning = el("p", "alert alert-warning py-2 px-3 mb-2");
            warning.append(el("strong", "", "Before you do: "), answer.warning);
            parts.push(warning);
        }
        parts.push(el("p", "form-text mb-0", "Written by AI from the site's guide. If the screen looks different, go by the screen."));
        steps.replaceChildren(...parts);
    }

    input.addEventListener("input", () => {
        turn++;
        if (button) button.disabled = false;
        steps.hidden = true;
        const found = matches();
        showPlaces(found);
        const typed = input.value.trim().length >= 3;
        say(typed && !found.length ? (hasAi ? "Nothing matches yet. Press Ask to look further." : "Nothing matches.") : "");
    });

    document.getElementById("dbAskForm").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const question = input.value.trim();
        if (!hasAi || !question || button.disabled) return;
        const mine = ++turn;
        button.disabled = true;
        steps.hidden = true;
        say("Looking…");
        try {
            const answer = await post("/api/ask", { question });
            if (mine !== turn) return;
            const found = answer.places.filter((p) => byId.has(p.id))
                .map((p) => ({ place: byId.get(p.id), tip: p.tip || byId.get(p.id).desc }));
            if (found.length) {
                showPlaces(found);
                say("");
            } else if (answer.steps) {
                showPlaces([]);
                say("");
            } else {
                const close = matches();
                showPlaces(close);
                say(close.length ? "Nothing fits exactly. These are the closest." : "Nothing you can open here does that. Your overseer may be able to help.");
            }
            if (answer.steps) await showSteps(question, answer.places.map((p) => p.id), mine);
        } catch (err) {
            if (mine !== turn) return;
            const close = matches();
            showPlaces(close);
            if (err.name === "TooMany") say(err.message);
            else say(close.length ? "The AI didn't answer. These pages match your words." : "The AI didn't answer. Try again, or use fewer words.");
        } finally {
            if (mine === turn) button.disabled = false;
        }
    });
}

initAsk();
