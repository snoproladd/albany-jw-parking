/**
 * @file recipientPasteModal.js
 * @description Paste a list in the Campaign Center (3.35.0): the window that
 * takes a pasted list, shows who was found, asks about the lines that aren't
 * certain, and hands the chosen people to campaignCenter.js with an
 * "mc:add-people" event on #messagingCenterRoot. Reading and matching are in
 * recipientPaste.js. Nothing is sent to the server: the people are the ones
 * the page already has (#mc-volunteer-data).
 */

import { matchList, readList } from "./recipientPaste.js";

/**
 * @typedef {import("./recipientPaste.js").Match} Match
 * @typedef {import("./recipientPaste.js").Person & { active_current_year?: boolean,
 *   smsCapable?: boolean, smsOptedIn?: boolean, crews?: number[] }} Volunteer
 */

/** Why a line needs a choice, in words. @type {Record<string, string>} */
const WHY = {
    several: "More than one person has this name.",
    similar: "Nobody has exactly this name.",
    contact: "Only the phone number or email matches.",
    differs: "The name and the phone number or email belong to different people.",
};

/** Most people shown while looking someone up. */
const MOST_FOUND = 6;

/**
 * An element with a class and text.
 *
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[T]}
 */
function el(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/**
 * "1 person", "3 people".
 *
 * @param {number} n
 * @returns {string}
 */
function peopleText(n) {
    return `${n} ${n === 1 ? "person" : "people"}`;
}

/**
 * Set the window up.
 *
 * @returns {void}
 */
function initPasteList() {
    const root = document.getElementById("messagingCenterRoot");
    const openBtn = document.getElementById("mcPasteListBtn");
    const modalEl = document.getElementById("mcPasteModal");
    const data = document.getElementById("mc-volunteer-data");
    if (!root || !openBtn || !modalEl || !data) return;

    const pasteStep = document.getElementById("mcPasteStep");
    const review = document.getElementById("mcPasteReview");
    const summary = document.getElementById("mcPasteSummary");
    const results = document.getElementById("mcPasteResults");
    const hint = document.getElementById("mcPasteHint");
    const text = /** @type {HTMLTextAreaElement} */ (document.getElementById("mcPasteText"));
    const cancelBtn = document.getElementById("mcPasteCancelBtn");
    const backBtn = document.getElementById("mcPasteBackBtn");
    const checkBtn = /** @type {HTMLButtonElement} */ (document.getElementById("mcPasteCheckBtn"));
    const addBtn = /** @type {HTMLButtonElement} */ (document.getElementById("mcPasteAddBtn"));

    /** @type {Volunteer[]} */
    const volunteers = JSON.parse(data.textContent || "[]") || [];
    const byId = new Map(volunteers.map((v) => [v.id, v]));
    /** Crew names by id, from the page's Crew filter. @type {Map<number, string>} */
    const crewNames = new Map([...document.querySelectorAll("#mcCrewFilter option")]
        .map((o) => [Number(/** @type {HTMLOptionElement} */ (o).value), o.textContent || ""]));

    /**
     * Each line and who is chosen for it; null is nobody.
     * @type {Array<{ match: Match, chosen: number|null, answered: boolean }>}
     */
    let rows = [];

    /**
     * "Smith, Sam Jr", as in the volunteer list.
     *
     * @param {Volunteer} v
     * @returns {string}
     */
    const nameOf = (v) => `${v.lastName}, ${v.firstName}${v.suffix ? ` ${v.suffix}` : ""}`;

    /**
     * What helps to know about someone: crews, the end of their phone number,
     * and anything that affects sending to them.
     *
     * @param {Volunteer} v
     * @returns {HTMLElement}
     */
    function about(v) {
        const li = document.querySelector(`#mcVolunteerList .mc-volunteer-item[data-id="${v.id}"]`);
        const digits = String(v.phone || "").replace(/\D/g, "");
        const canText = !!v.phone && !!v.smsCapable && !!v.smsOptedIn;
        const facts = [
            ...(v.crews || []).map((id) => crewNames.get(id) || ""),
            digits.length >= 4 ? `phone ends ${digits.slice(-4)}` : "",
        ].filter(Boolean);
        const wrap = el("span", "mc-paste-about");
        if (facts.length) wrap.append(el("span", "text-muted", facts.join(" · ")));
        const marks = [
            li?.getAttribute("aria-selected") === "true" ? "Already selected" : "",
            li?.querySelector(".mc-invite-status")?.textContent || "",
            v.active_current_year ? "" : "Inactive this year",
            !v.email && !canText ? "No email or texts" : !v.email ? "No email" : !canText ? "No texts" : "",
        ].filter(Boolean);
        marks.forEach((m) => wrap.append(el("span", "mc-paste-mark", m)));
        return wrap;
    }

    /**
     * Bring the button, hint and copy button up to date with the choices.
     *
     * @returns {void}
     */
    function refresh() {
        const chosen = new Set(rows.map((r) => r.chosen).filter((id) => id !== null));
        const open = rows.filter((r) => r.match.kind === "choose" && !r.answered).length;
        addBtn.disabled = !chosen.size;
        addBtn.textContent = chosen.size ? `Add ${peopleText(chosen.size)}` : "Add";
        if (hint) hint.textContent = open ? `${open} still to choose; unchosen lines are left out.` : "";
        document.getElementById("mcPasteCopyBtn")?.classList.toggle("d-none", !rows.some((r) => r.chosen === null));
    }

    /**
     * One person as a radio button.
     *
     * @param {number} index  The row.
     * @param {number|null} id  Null for Skip.
     * @returns {HTMLElement}
     */
    function choice(index, id) {
        const wrap = el("div", "form-check mc-paste-choice");
        const input = el("input", "form-check-input");
        input.type = "radio";
        input.name = `mcPasteRow${index}`;
        input.id = `mcPasteRow${index}_${id ?? "skip"}`;
        input.value = String(id ?? "");
        const label = el("label", "form-check-label");
        label.htmlFor = input.id;
        const v = id === null ? null : byId.get(id);
        label.append(el("span", v ? "mc-paste-name" : "", v ? nameOf(v) : "Skip this line"));
        if (v) label.append(about(v));
        input.addEventListener("change", () => {
            rows[index].chosen = id;
            rows[index].answered = true;
            refresh();
        });
        wrap.append(input, label);
        return wrap;
    }

    /**
     * A box for finding the person by hand. Picking one adds and chooses them.
     *
     * @param {number} index
     * @param {HTMLElement} choices  Where the row's radio buttons are.
     * @returns {HTMLElement}
     */
    function finder(index, choices) {
        const wrap = el("div", "mc-paste-find");
        const input = el("input", "form-control form-control-sm");
        input.type = "search";
        input.placeholder = "Look for someone else…";
        input.autocomplete = "off";
        input.setAttribute("aria-label", `Look for the person meant by "${rows[index].match.raw}"`);
        const found = el("div", "mc-paste-found");
        input.addEventListener("input", () => {
            const words = input.value.toLowerCase().split(/[\s,]+/).filter(Boolean);
            const hits = words.length
                ? volunteers.filter((v) => words.every((w) => nameOf(v).toLowerCase().includes(w)))
                : [];
            found.replaceChildren(...hits.slice(0, MOST_FOUND).map((v) => {
                const btn = el("button", "btn btn-light btn-sm mc-paste-pick");
                btn.type = "button";
                btn.append(el("span", "mc-paste-name", nameOf(v)), about(v));
                btn.addEventListener("click", () => {
                    const radioId = `mcPasteRow${index}_${v.id}`;
                    if (!document.getElementById(radioId)) {
                        choices.insertBefore(choice(index, v.id), choices.lastElementChild);
                    }
                    const radio = /** @type {HTMLInputElement} */ (document.getElementById(radioId));
                    radio.checked = true;
                    radio.dispatchEvent(new Event("change"));
                    input.value = "";
                    found.replaceChildren();
                    radio.focus();
                });
                return btn;
            }));
            if (words.length && !hits.length) found.append(el("span", "text-muted small", "Nobody on this page has that name."));
            if (hits.length > MOST_FOUND) found.append(el("span", "text-muted small", `${hits.length - MOST_FOUND} more. Keep typing.`));
        });
        wrap.append(input, found);
        return wrap;
    }

    /**
     * A line someone has to look at.
     *
     * @param {number} index
     * @returns {HTMLElement}
     */
    function askRow(index) {
        const { match } = rows[index];
        const field = el("fieldset", "mc-paste-row");
        field.append(el("legend", "mc-paste-raw", match.raw));
        if (match.kind === "choose") field.append(el("p", "small text-muted mb-1", WHY[match.why]));
        const choices = el("div");
        if (match.kind === "choose") match.ids.forEach((id) => choices.append(choice(index, id)));
        choices.append(choice(index, null));
        if (match.kind === "missing") {
            const skip = choices.querySelector("input");
            if (skip) skip.checked = true;
        }
        field.append(choices, finder(index, choices));
        return field;
    }

    /**
     * A line whose person is certain: a tick to leave them out.
     *
     * @param {number} index
     * @returns {HTMLElement}
     */
    function foundRow(index) {
        const id = /** @type {number} */ (rows[index].chosen);
        const v = /** @type {Volunteer} */ (byId.get(id));
        const wrap = el("div", "form-check mc-paste-choice");
        const input = el("input", "form-check-input");
        input.type = "checkbox";
        input.checked = true;
        input.id = `mcPasteRow${index}`;
        input.addEventListener("change", () => {
            rows[index].chosen = input.checked ? id : null;
            refresh();
        });
        const label = el("label", "form-check-label");
        label.htmlFor = input.id;
        label.append(el("span", "mc-paste-name", nameOf(v)), about(v));
        wrap.append(input, label);
        return wrap;
    }

    /**
     * A group of lines with its heading, or nothing when it is empty.
     *
     * @param {string} title
     * @param {string} note
     * @param {Match["kind"]} kind
     * @returns {HTMLElement[]}
     */
    function group(title, note, kind) {
        const indexes = rows.flatMap((r, i) => (r.match.kind === kind ? [i] : []));
        if (!indexes.length) return [];
        const section = el("section", "mc-paste-group");
        section.append(el("h3", "mc-paste-heading", `${title} (${indexes.length})`));
        if (note) section.append(el("p", "small text-muted mb-2", note));
        indexes.forEach((i) => section.append(kind === "found" ? foundRow(i) : askRow(i)));
        return [section];
    }

    /**
     * A button that copies the lines nobody is chosen for.
     *
     * @returns {HTMLElement}
     */
    function copyButton() {
        const btn = el("button", "btn btn-outline-secondary btn-sm mb-3", "Copy the lines left out");
        btn.type = "button";
        btn.id = "mcPasteCopyBtn";
        btn.addEventListener("click", async () => {
            const left = rows.filter((r) => r.chosen === null).map((r) => r.match.raw);
            try {
                await navigator.clipboard.writeText(left.join("\n"));
                if (hint) hint.textContent = `Copied ${left.length} ${left.length === 1 ? "line" : "lines"}.`;
            } catch {
                if (hint) hint.textContent = "Couldn't copy the lines.";
            }
        });
        return btn;
    }

    /**
     * Show the paste box or the review.
     *
     * @param {boolean} reviewing
     * @returns {void}
     */
    function show(reviewing) {
        pasteStep?.classList.toggle("d-none", reviewing);
        review?.classList.toggle("d-none", !reviewing);
        cancelBtn?.classList.toggle("d-none", reviewing);
        backBtn?.classList.toggle("d-none", !reviewing);
        checkBtn.classList.toggle("d-none", reviewing);
        addBtn.classList.toggle("d-none", !reviewing);
        if (hint) hint.textContent = "";
    }

    /**
     * Read what was pasted and show who was found.
     *
     * @returns {void}
     */
    function check() {
        const { matches, repeats } = matchList(readList(text.value), volunteers);
        if (!matches.length) {
            if (hint) hint.textContent = "There are no names in that.";
            return;
        }
        rows = matches.map((match) => ({
            match,
            chosen: match.kind === "found" ? match.id : null,
            answered: match.kind !== "choose",
        }));
        const count = (/** @type {Match["kind"]} */ kind) => matches.filter((m) => m.kind === kind).length;
        show(true);
        if (summary) {
            summary.textContent = [
                `${count("found")} found`,
                count("choose") ? `${count("choose")} to choose` : "",
                count("missing") ? `${count("missing")} not found` : "",
                repeats ? `${repeats} repeated` : "",
            ].filter(Boolean).join(", ") + ".";
        }
        results?.replaceChildren(
            copyButton(),
            ...group("Choose one", "", "choose"),
            ...group("Not found", "They may not have finished registering, may not be in this department, or may be spelled differently here.", "missing"),
            ...group("Found", "Untick anyone who shouldn't get this.", "found"),
        );
        refresh();
        summary?.focus();
    }

    openBtn.addEventListener("click", () => {
        show(false);
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
    });
    modalEl.addEventListener("shown.bs.modal", () => text.focus());
    text.addEventListener("input", () => {
        checkBtn.disabled = !text.value.trim();
        if (hint) hint.textContent = "";
    });
    checkBtn.addEventListener("click", check);
    backBtn?.addEventListener("click", () => {
        show(false);
        text.focus();
    });
    addBtn.addEventListener("click", () => {
        const ids = [...new Set(rows.map((r) => r.chosen).filter((id) => id !== null))];
        const leftOut = rows.filter((r) => r.chosen === null).length;
        root.dispatchEvent(new CustomEvent("mc:add-people", { detail: { ids, leftOut } }));
        text.value = "";
        checkBtn.disabled = true;
        window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    });
}

initPasteList();
