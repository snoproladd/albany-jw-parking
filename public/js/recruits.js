/**
 * @file recruits.js
 * @description Recruits page (3.15.0,
 * views/authentication_and_accounts/recruits.ejs): draws this year's
 * requests from #recruitsJson and sends the buttons to
 * /api/recruits/department and /api/recruits/convention. After a change
 * the page reloads, so the lists always match the database.
 *
 * Department view: steps 1–5 in order (2–4 read only), confirmed, not
 * approved by the congregation, not approved by Volunteer Services (send
 * again), declined by you (re-invite) and said No.
 * Volunteer Services view: one row per person; Approve / Decline open a
 * menu of the departments that asked for them (none ticked) when there is
 * more than one. At step 4, approving someone who doesn't meet the
 * requirements (or has no standing) takes a second click (3.16.5).
 * 3.16.5: every list is an accordion item with a count; lists that need
 * action start open, and what is open is kept for this browser tab
 * (sessionStorage) so the reload after each action keeps it.
 * Decently history: runs, one run's people (with CSV download, and from
 * 3.17.0 the original file), and a comparison of an export with an import.
 *
 * Names and details are data: everything is built with DOM nodes.
 */
(() => {
    "use strict";

    /** @type {any} */
    let data = null;
    try {
        data = JSON.parse(document.getElementById("recruitsJson")?.textContent || "null");
    } catch {
        data = null;
    }
    if (!data) return;

    /**
     * The CSRF token from the page's meta tag.
     *
     * @returns {string}
     */
    function csrf() {
        return document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    }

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
     * A small button.
     *
     * @param {string} label
     * @param {string} style  Bootstrap button style, e.g. "outline-secondary".
     * @param {() => void} onClick
     * @returns {HTMLButtonElement}
     */
    function button(label, style, onClick) {
        const b = /** @type {HTMLButtonElement} */ (el("button", ["btn", "btn-sm", `btn-${style}`], label));
        b.type = "button";
        b.addEventListener("click", onClick);
        return b;
    }

    /**
     * "Last, First Suffix".
     *
     * @param {{ firstName: string, lastName: string, suffix: string|null }} p
     * @returns {string}
     */
    function personName(p) {
        const first = [p.firstName, p.suffix].filter(Boolean).join(" ");
        return [p.lastName, first].filter(Boolean).join(", ") || "(no name)";
    }

    /**
     * A short date ("Dec 3").
     *
     * @param {string|null} iso
     * @returns {string}
     */
    function shortDate(iso) {
        if (!iso) return "";
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    /** How a request started, for the detail line. */
    const SOURCE_LABELS = Object.freeze({
        link: "signed up with the link",
        question: "signed up, chose you",
        invite_yes: "answered Yes",
        invite_maybe: "answered Maybe",
        reinvite: "re-invited",
        ask: "asked to join",
        decently: "from the Decently file",
        manual: "added",
    });

    /** Answer words for the detail line and flags (3.16.4). */
    const ANSWER_LABELS = Object.freeze({ yes: "Yes", maybe: "Maybe", no: "No" });

    /**
     * How a request started, for the detail line. An invitation answer
     * shows the person's answer now, not the one that opened the request
     * (3.16.4).
     *
     * @param {any} r
     * @returns {string}
     */
    function sourceLabel(r) {
        if ((r.source === "invite_yes" || r.source === "invite_maybe") && ANSWER_LABELS[r.answer]) {
            return `answered ${ANSWER_LABELS[r.answer]}`;
        }
        return SOURCE_LABELS[r.source] || r.source;
    }

    /**
     * Post an action and reload on success; show the error otherwise.
     *
     * @param {string} url
     * @param {object} body
     * @param {HTMLElement|null} status
     * @returns {Promise<void>}
     */
    async function post(url, body, status) {
        if (status) {
            status.className = "small text-muted d-block mb-2";
            status.textContent = "Saving…";
        }
        try {
            const res = await fetch(url, {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf() },
                body: JSON.stringify(body),
            });
            const out = await res.json().catch(() => ({}));
            if (!res.ok || !out.success) throw new Error(out.error || `Request failed (${res.status}).`);
            window.location.reload();
        } catch (err) {
            if (status) {
                status.className = "small text-danger d-block mb-2";
                status.textContent = err instanceof Error ? err.message : "Could not save.";
            }
        }
    }

    /**
     * A button that asks for a second click before it acts (bulk actions,
     * and 3.16.4's Remove for the year).
     *
     * @param {string} label
     * @param {string} confirmLabel
     * @param {() => void} onConfirm
     * @param {string} [tone="primary"]  Bootstrap colour: outline until armed, solid when armed.
     * @returns {HTMLButtonElement}
     */
    function twoStepButton(label, confirmLabel, onConfirm, tone = "primary") {
        let armed = false;
        const b = button(label, `outline-${tone}`, () => {
            if (!armed) {
                armed = true;
                b.textContent = confirmLabel;
                b.classList.replace(`btn-outline-${tone}`, `btn-${tone}`);
                setTimeout(() => {
                    armed = false;
                    b.textContent = label;
                    b.classList.replace(`btn-${tone}`, `btn-outline-${tone}`);
                }, 4000);
                return;
            }
            onConfirm();
        });
        return b;
    }

    /** sessionStorage key prefix for open accordion items (3.16.5). */
    const OPEN_KEY = "recruits.open.";

    /**
     * Whether an accordion item was left open in this tab, or its default.
     *
     * @param {string} key
     * @param {boolean} fallback
     * @returns {boolean}
     */
    function wasOpen(key, fallback) {
        try {
            const v = window.sessionStorage.getItem(OPEN_KEY + key);
            return v === null ? fallback : v === "1";
        } catch {
            return fallback;
        }
    }

    /**
     * Remember an accordion item's state for this tab.
     *
     * @param {string} key
     * @param {boolean} open
     * @returns {void}
     */
    function rememberOpen(key, open) {
        try {
            window.sessionStorage.setItem(OPEN_KEY + key, open ? "1" : "0");
        } catch {
            /* storage unavailable: the defaults apply next time */
        }
    }

    /**
     * One section as an accordion item (3.16.5): heading with a count,
     * then the optional bulk button, hint and rows. Items that need action
     * start open (`open`); the state is kept for this tab.
     *
     * @param {{ key: string, title: string, hint?: string, tone?: string, rows: HTMLElement[],
     *           bulk?: HTMLElement|null, empty?: string|null, open?: boolean }} s
     * @returns {HTMLElement|null}  null when empty and no empty text.
     */
    function section(s) {
        if (!s.rows.length && !s.empty) return null;
        const id = `rc-acc-${s.key}`;
        const open = wasOpen(s.key, !!s.open);
        const item = el("div", ["accordion-item", "rc-step"]);

        const header = el("h3", ["accordion-header"]);
        const toggle = /** @type {HTMLButtonElement} */ (el("button", ["accordion-button", "rc-step-toggle"]));
        toggle.type = "button";
        toggle.setAttribute("data-bs-toggle", "collapse");
        toggle.setAttribute("data-bs-target", `#${id}`);
        toggle.setAttribute("aria-controls", id);
        toggle.setAttribute("aria-expanded", String(open));
        if (!open) toggle.classList.add("collapsed");
        if (s.tone === "done") toggle.append(el("span", ["rc-pill", "rc-pill--done"], "Done"));
        toggle.append(el("span", ["rc-step-title"], s.title));
        toggle.append(el("span", ["badge", "rounded-pill", "rc-count", s.rows.length ? `rc-count--${s.tone || "plain"}` : "rc-count--plain"], String(s.rows.length)));
        header.append(toggle);
        item.append(header);

        const collapse = el("div", ["accordion-collapse", "collapse"]);
        collapse.id = id;
        if (open) collapse.classList.add("show");
        collapse.addEventListener("shown.bs.collapse", () => rememberOpen(s.key, true));
        collapse.addEventListener("hidden.bs.collapse", () => rememberOpen(s.key, false));
        const body = el("div", ["accordion-body", "rc-step-body"]);
        if (s.bulk || s.hint) {
            const head = el("div", ["rc-step-head"]);
            head.append(el("p", ["small", "text-muted", "mb-0"], s.hint || ""));
            if (s.bulk) head.append(s.bulk);
            body.append(head);
        }
        if (!s.rows.length) {
            body.append(el("p", ["small", "text-muted", "mb-0"], s.empty || ""));
        } else {
            const list = el("ul", ["list-unstyled", "mb-0", "rc-list"]);
            s.rows.forEach((r) => list.append(r));
            body.append(list);
        }
        collapse.append(body);
        item.append(collapse);
        return item;
    }

    /**
     * Open an accordion item and bring it into view (step bar, 3.16.5).
     *
     * @param {string} key  The section's key.
     * @returns {void}
     */
    function openSection(key) {
        const target = document.getElementById(`rc-acc-${key}`);
        if (!target) return;
        const bs = /** @type {any} */ (window).bootstrap;
        if (bs?.Collapse) bs.Collapse.getOrCreateInstance(target, { toggle: false }).show();
        else {
            target.classList.add("show");
            rememberOpen(key, true);
        }
        target.closest(".accordion-item")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /**
     * The step bar above a card's lists (3.16.5): one chip per step with
     * its count, highlighted where people wait on this viewer; a second
     * line for side lists that have someone. A chip opens its section.
     * A locked chip (someone else's step) shows a lock and says whose step
     * it is on hover; with no key it opens nothing.
     *
     * @param {string} label  aria-label for the bar.
     * @param {Array<{ key: string|null, n?: string, short: string, full: string, count: number,
     *                 yours?: boolean, locked?: string }>} steps  locked: whose step, for the hover.
     * @param {Array<{ key: string, short: string, full: string, count: number }>} [side]
     * @returns {HTMLElement}
     */
    function stepBar(label, steps, side = []) {
        const nav = el("nav", ["rc-steps", "mb-3"]);
        nav.setAttribute("aria-label", label);
        /**
         * One chip.
         *
         * @param {{ key: string, n?: string, short: string, full: string, count: number, yours?: boolean }} st
         * @param {string} tone
         * @returns {HTMLElement}
         */
        const chip = (st, tone) => {
            const li = el("li", ["rc-steps-item"]);
            const b = /** @type {HTMLButtonElement} */ (el("button", ["rc-step-chip", `rc-step-chip--${tone}`]));
            b.type = "button";
            const full = st.locked ? `${st.full} — ${st.locked}` : st.full;
            b.title = full;
            b.setAttribute("aria-label", `${full}: ${st.count}`);
            if (st.locked) {
                const lock = el("i", ["fa-solid", "fa-lock", "rc-step-chip-lock"]);
                lock.setAttribute("aria-hidden", "true");
                b.append(lock);
            }
            if (st.n) b.append(el("span", ["rc-step-chip-n"], st.n));
            b.append(el("span", ["rc-step-chip-label"], st.short));
            b.append(el("span", ["rc-step-chip-count"], String(st.count)));
            if (st.key) b.addEventListener("click", () => openSection(st.key));
            else b.disabled = true;
            li.append(b);
            return li;
        };
        const main = el("ol", ["rc-steps-main", "list-unstyled", "mb-0"]);
        steps.forEach((st) => main.append(chip(st, st.locked ? "locked" : st.yours && st.count ? "yours" : st.count ? "some" : "none")));
        nav.append(main);
        const shown = side.filter((st) => st.count > 0);
        if (shown.length) {
            const extra = el("ul", ["rc-steps-side", "list-unstyled", "mb-0"]);
            shown.forEach((st) => extra.append(chip(st, "side")));
            nav.append(extra);
        }
        return nav;
    }

    /**
     * Put a step bar before a card's accordion, replacing an earlier one.
     *
     * @param {HTMLElement} host  The accordion.
     * @param {HTMLElement} bar
     * @returns {void}
     */
    function placeStepBar(host, bar) {
        host.previousElementSibling?.classList.contains("rc-steps") && host.previousElementSibling.remove();
        host.before(bar);
    }

    /**
     * One person's row: name, detail line, and buttons.
     *
     * @param {any} r  A request (or pool person).
     * @param {string} detail
     * @param {HTMLElement[]} actions
     * @param {HTMLElement[]} [extras]  Flags shown after the detail (3.16.0).
     * @returns {HTMLElement}
     */
    function row(r, detail, actions, extras = []) {
        const li = el("li", ["rc-row"]);
        // Haven't checked their details this year (3.27.0). Pool people carry no answer.
        if (r.detailsChecked === false) li.classList.add("rc-row--unchecked");
        const main = el("div", ["rc-row-main"]);
        main.append(el("span", ["rc-name"], personName(r)));
        if (detail) main.append(el("span", ["rc-detail"], detail));
        extras.forEach((x) => main.append(x));
        if (r.detailsChecked === false) main.append(flag(`Not checked for ${data.year}`, "warn"));
        // Decently uses the same list (3.29.0); it no longer matters once they've been sent.
        if (r.congregationHeld && ["requested", "department_ok"].includes(r.status)) {
            main.append(flag(r.congregation ? `Congregation not on the list: ${r.congregation}` : "No congregation", "warn"));
        }
        li.append(main);
        const side = el("div", ["rc-row-actions"]);
        actions.forEach((a) => side.append(a));
        li.append(side);
        return li;
    }

    // ── Role standards flags (3.16.0) ────────────────────────────────────

    /**
     * A small flag.
     *
     * @param {string} text
     * @param {"ok"|"warn"|"info"} tone
     * @returns {HTMLElement}
     */
    function flag(text, tone) {
        return el("span", ["rc-flag", `rc-flag--${tone}`], text);
    }

    /**
     * Flags for one request's fit against its department's role standards:
     * the roles they fit or what they miss, and an under-18 note. A flag
     * only; nobody is told by the app.
     *
     * @param {any} r
     * @param {string} [prefix]  The department name (Volunteer Services view).
     * @returns {HTMLElement[]}
     */
    function fitFlags(r, prefix = "") {
        const f = r.fit;
        if (!f) return [];
        const out = [];
        const p = prefix ? `${prefix}: ` : "";
        if (f.hasStandards) {
            if (f.fits) {
                const roles = f.roles?.length ? ` (${f.roles.join(", ")})` : "";
                out.push(flag(`${p}meets requirements${roles}`, "ok"));
            } else {
                out.push(flag(`${p}fits no role${f.misses?.length ? ` — ${f.misses.join(", ")}` : ""}`, "warn"));
            }
        } else if (prefix) {
            out.push(flag(`${p}no standards set`, "info"));
        }
        return out;
    }

    /**
     * The under-18 note (once per person).
     *
     * @param {any} r
     * @returns {HTMLElement[]}
     */
    function ageFlags(r) {
        return r.fit?.under18 ? [flag("Under 18 — your call", "info")] : [];
    }

    // ── Department view ──────────────────────────────────────────────────

    /**
     * Draw the department's lists.
     *
     * @returns {void}
     */
    function drawDepartment() {
        const host = document.getElementById("rcDepartmentLists");
        const status = document.getElementById("rcStatus");
        if (!host) return;
        if (!data.chain) {
            host.append(el("p", ["small", "text-muted", "mb-0"], "No requests this year."));
            return;
        }
        /** @type {any[]} */
        const all = data.requests || [];
        const by = (s) => all.filter((r) => r.status === s);
        const act = (action, ids) => post("/api/recruits/department", { action, ids }, status);
        const detail = (r, extra = "") => [
            r.returning ? "returning" : "new",
            sourceLabel(r),
            shortDate(r.createdAt),
            extra,
        ].filter(Boolean).join(" · ");

        const step1 = by("requested");
        const step5 = by("convention_ok");
        const confirmable = step5.filter((r) => r.answer !== "maybe");
        const saidNo = all.filter((r) => r.status === "denied_department" && r.note === "Said No");
        const declined = all.filter((r) =>
            r.status === "denied_final" || (r.status === "denied_department" && r.note !== "Said No"));

        const sections = [
            section({
                key: "d-step1",
                title: "Step 1 · Asked to serve — your review",
                tone: "warn",
                open: true,
                bulk: step1.length > 1
                    ? twoStepButton("Approve all", `Approve all ${step1.length}?`, () => act("approve", step1.map((r) => r.id)))
                    : null,
                hint: "Flags compare each person with your role standards (Department Settings → Roles). They are only for you: the app tells nobody.",
                rows: step1.map((r) => row(r, detail(r, r.fit?.profile || ""), [
                    button("Decline", "outline-secondary", () => act("deny", [r.id])),
                    button("Approve", "primary", () => act("approve", [r.id])),
                ], [...fitFlags(r), ...ageFlags(r)])),
                empty: "Nobody waiting.",
            }),
            section({
                key: "d-step2",
                title: "Step 2 · With Volunteer Services",
                hint: "Approved by you. Sent with your next Decently export.",
                rows: by("department_ok").map((r) => row(r, detail(r), [])),
                empty: "Nobody here.",
            }),
            section({
                key: "d-step3",
                title: "Step 3 · Waiting on the congregation",
                hint: "Waiting for the volunteer's congregation to answer through the Decently app.",
                rows: by("sent_to_congregation").map((r) => row(r, detail(r, `since ${shortDate(r.statusAt)}`), [])),
                empty: "Nobody here.",
            }),
            section({
                key: "d-step4",
                title: "Step 4 · Approved by the volunteer's congregation (through the Decently app)",
                hint: "With Volunteer Services for the final check.",
                rows: by("congregation_ok").map((r) => row(r, detail(r, `since ${shortDate(r.statusAt)}`), [])),
                empty: "Nobody here.",
            }),
            section({
                key: "d-step5",
                title: "Step 5 · Ready to confirm",
                tone: "ok",
                open: true,
                bulk: confirmable.length > 1
                    ? twoStepButton("Confirm all", `Confirm all ${confirmable.length}?`, () => act("confirm", confirmable.map((r) => r.id)))
                    : null,
                rows: step5.map((r) => row(r, detail(r, r.answer === "maybe" ? "Maybe — waiting for Yes" : ""), r.answer === "maybe"
                    ? [button("Decline", "outline-secondary", () => act("deny_final", [r.id]))]
                    : [
                        button("Decline", "outline-secondary", () => act("deny_final", [r.id])),
                        button("Confirm", "primary", () => act("confirm", [r.id])),
                    ], [...fitFlags(r), ...ageFlags(r)])),
                empty: "Nobody waiting.",
            }),
            section({
                key: "d-confirmed",
                title: "Confirmed",
                tone: "done",
                hint: "Remove for the year takes someone off this year's roster (inactive); they move to Declined by you, where Re-invite brings them back. Shifts they already hold stay until you change them in the Scheduler.",
                // 3.16.4: an answer changed after confirming is flagged, and
                // anyone confirmed can be removed for the year.
                rows: by("confirmed").map((r) => row(r, detail(r, `confirmed ${shortDate(r.statusAt)}`), [
                    twoStepButton("Remove for the year", `Remove for ${data.year}?`, () => act("deny_final", [r.id]), "secondary"),
                ], r.answer === "no" || r.answer === "maybe"
                    ? [flag(`Now says ${ANSWER_LABELS[r.answer]}`, "warn")]
                    : [])),
                empty: "Nobody yet.",
            }),
            section({
                key: "d-no-congregation",
                title: "Not approved by the congregation",
                rows: by("denied_congregation").map((r) => row(r, detail(r, `not approved ${shortDate(r.statusAt)}`), [])),
            }),
            section({
                key: "d-no-vs",
                title: "Not approved by Volunteer Services",
                rows: by("denied_convention").map((r) => row(r, detail(r, `not approved ${shortDate(r.statusAt)}`), [
                    button("Send again", "outline-secondary", () => act("send_again", [r.id])),
                ])),
            }),
            section({
                key: "d-declined",
                title: "Declined by you",
                hint: "They can't ask again until you re-invite them.",
                rows: declined.map((r) => row(r, detail(r, `declined ${shortDate(r.statusAt)}`), [
                    button("Re-invite", "outline-secondary", () => act("reinvite", [r.id])),
                ])),
            }),
            section({
                key: "d-said-no",
                title: "Said No",
                rows: saidNo.map((r) => row(r, detail(r), [])),
            }),
        ].filter(Boolean);
        host.replaceChildren(...sections);
        // 3.16.5: the whole chain at a glance; yours = waiting on the
        // department. Steps 2–4 are Volunteer Services' and the
        // congregation's: locked (their lists are view only), unless this
        // person is Volunteer Services too — then they open its lists below.
        const vs = !!data.canConvention;
        /**
         * A step that isn't the department's.
         *
         * @param {string} n
         * @param {string} own  The department's (view-only) list.
         * @param {string} theirs  Volunteer Services' list.
         * @param {string} whose  Hover note when locked.
         * @returns {{ key: string, n: string, locked?: string, yours?: boolean }}
         */
        const other = (n, own, theirs, whose) => (vs ? { key: theirs, n, yours: true } : { key: own, n, locked: whose });
        placeStepBar(host, stepBar("Request steps", [
            { key: "d-step1", n: "1", short: "Asked to serve", full: "Step 1 · Asked to serve — your review", count: step1.length, yours: true },
            { ...other("2", "d-step2", "c-step2", "done by Volunteer Services"), short: "Volunteer Services", full: "Step 2 · With Volunteer Services", count: by("department_ok").length },
            { ...other("3", "d-step3", "c-step3", "answered through the Decently app"), short: "Waiting on congregation", full: "Step 3 · Waiting on the congregation", count: by("sent_to_congregation").length },
            { ...other("4", "d-step4", "c-step4", "final check by Volunteer Services"), short: "Congregation approved", full: "Step 4 · Approved by the volunteer's congregation (through the Decently app)", count: by("congregation_ok").length },
            { key: "d-step5", n: "5", short: "Ready to confirm", full: "Step 5 · Ready to confirm", count: step5.length, yours: true },
            { key: "d-confirmed", n: "✓", short: "Confirmed", full: "Confirmed", count: by("confirmed").length },
        ], [
            { key: "d-no-congregation", short: "Not approved by the congregation", full: "Not approved by the congregation", count: by("denied_congregation").length },
            { key: "d-no-vs", short: "Not approved by Volunteer Services", full: "Not approved by Volunteer Services", count: by("denied_convention").length },
            { key: "d-declined", short: "Declined by you", full: "Declined by you", count: declined.length },
            { key: "d-said-no", short: "Said No", full: "Said No", count: saidNo.length },
        ]));
    }

    // ── Volunteer Services view ──────────────────────────────────────────

    /**
     * Group requests by person.
     *
     * @param {any[]} list
     * @returns {Array<{ person: any, requests: any[] }>}
     */
    function byPerson(list) {
        /** @type {Map<number, { person: any, requests: any[] }>} */
        const map = new Map();
        for (const r of list) {
            if (!map.has(r.volunteerId)) map.set(r.volunteerId, { person: r, requests: [] });
            map.get(r.volunteerId).requests.push(r);
        }
        return [...map.values()];
    }

    const menu = document.getElementById("rcDeptMenu");
    const menuList = document.getElementById("rcDeptMenuList");
    const menuTitle = document.getElementById("rcDeptMenuTitle");
    const menuOk = /** @type {HTMLButtonElement|null} */ (document.getElementById("rcDeptMenuOk"));
    /** @type {((ids: number[]) => void)|null} */
    let menuDone = null;

    /**
     * Open the department menu under a button: every department that asked
     * for the person, none ticked.
     *
     * @param {HTMLElement} anchor
     * @param {any[]} requests
     * @param {string} verb  "Approve" / "Decline" / "Approved" / "Not approved"
     * @param {(ids: number[]) => void} done
     * @returns {void}
     */
    function openMenu(anchor, requests, verb, done) {
        if (!menu || !menuList || !menuOk || !menuTitle) return;
        menuTitle.textContent = `${verb} for`;
        menuOk.textContent = `${verb} selected`;
        menuList.replaceChildren(...requests.map((r) => {
            const label = el("label", ["form-check", "d-flex", "gap-2", "align-items-center", "mb-1"]);
            const box = /** @type {HTMLInputElement} */ (el("input", ["form-check-input"]));
            box.type = "checkbox";
            box.value = String(r.id);
            label.append(box, document.createTextNode(r.departmentName || "Department"));
            return label;
        }));
        menuOk.disabled = true;
        menuDone = done;
        const rect = anchor.getBoundingClientRect();
        menu.style.setProperty("--rc-menu-top", `${rect.bottom + window.scrollY + 4}px`);
        menu.style.setProperty("--rc-menu-left", `${Math.max(8, rect.right + window.scrollX - 260)}px`);
        menu.hidden = false;
        menuList.querySelector("input")?.focus();
    }

    /**
     * Close the department menu.
     *
     * @returns {void}
     */
    function closeMenu() {
        if (menu) menu.hidden = true;
        menuDone = null;
    }

    menuList?.addEventListener("change", () => {
        if (menuOk) menuOk.disabled = !menuList.querySelector("input:checked");
    });
    document.getElementById("rcDeptMenuCancel")?.addEventListener("click", closeMenu);
    menuOk?.addEventListener("click", () => {
        const ids = [...(menuList?.querySelectorAll("input:checked") || [])].map((b) => Number(/** @type {HTMLInputElement} */ (b).value));
        const done = menuDone;
        closeMenu();
        if (done && ids.length) done(ids);
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && menu && !menu.hidden) closeMenu();
    });

    /**
     * A per-person button: with one department it acts at once; with more
     * it opens the department menu. With a warning (3.16.5) the first click
     * only shows it ("… — approve anyway?") and a second click within 4
     * seconds goes ahead.
     *
     * @param {string} verb
     * @param {string} style
     * @param {any[]} requests
     * @param {(ids: number[]) => void} act
     * @param {string|null} [warning]  Shown on the first click, e.g. "Doesn't meet requirements".
     * @returns {HTMLButtonElement}
     */
    function personButton(verb, style, requests, act, warning = null) {
        const label = requests.length > 1 ? `${verb} ▾` : verb;
        let armed = false;
        const b = button(label, style, () => {
            if (warning && !armed) {
                armed = true;
                b.textContent = `${warning} — ${verb.toLowerCase()} anyway?`;
                b.classList.replace(`btn-${style}`, "btn-warning");
                setTimeout(() => {
                    armed = false;
                    b.textContent = label;
                    b.classList.replace("btn-warning", `btn-${style}`);
                }, 4000);
                return;
            }
            if (requests.length === 1) act([requests[0].id]);
            else openMenu(b, requests, verb, act);
        });
        return b;
    }

    /**
     * Why approving a person at step 4 needs a second click (3.16.5), or
     * null when they meet every department's requirements and have a
     * standing.
     *
     * @param {any} person
     * @param {any[]} requests
     * @returns {string|null}
     */
    function approveWarning(person, requests) {
        if (!person.standing) return "No standing set";
        if (requests.some((r) => r.fit?.hasStandards && !r.fit.fits)) return "Doesn't meet requirements";
        return null;
    }

    /**
     * Volunteer Services' standing picker for a person (3.16.0): saves at
     * once and reloads. Departments never see it.
     *
     * @param {any} person  A request row (volunteerId, standing).
     * @param {HTMLElement|null} status
     * @returns {HTMLElement}
     */
    function standingPicker(person, status) {
        const id = `rc-standing-${person.volunteerId}-${Math.random().toString(36).slice(2, 7)}`;
        const wrap = el("span", ["rc-standing"]);
        const lab = /** @type {HTMLLabelElement} */ (el("label", ["visually-hidden"], `Standing of ${personName(person)}`));
        lab.htmlFor = id;
        const s = /** @type {HTMLSelectElement} */ (el("select", ["form-select", "form-select-sm"]));
        s.id = id;
        for (const [v, t] of [["", "Standing not set"], ["good", "Good standing"], ["exemplary", "Exemplary"]]) {
            const o = /** @type {HTMLOptionElement} */ (el("option", [], t));
            o.value = v;
            s.append(o);
        }
        s.value = person.standing || "";
        s.addEventListener("change", () => post("/api/recruits/standing", { volunteerId: person.volunteerId, standing: s.value || null }, status));
        wrap.append(lab, s);
        return wrap;
    }

    /**
     * Draw Volunteer Services' lists.
     *
     * @returns {void}
     */
    function drawConvention() {
        const host = document.getElementById("rcConventionLists");
        const status = document.getElementById("rcConventionStatus");
        if (!host) return;
        /** @type {any[]} */
        const all = data.convention || [];
        const act = (action) => (ids) => post("/api/recruits/convention", { action, ids }, status);
        const deptChips = (requests) => requests.map((r) => r.departmentName).join(", ");
        /**
         * Profile line for a person (3.16.0).
         *
         * @param {any} person
         * @param {any[]} requests
         * @returns {string}
         */
        const profileDetail = (person, requests) => [person.fit?.profile, deptChips(requests)].filter(Boolean).join(" · ");
        /**
         * Standing picker, the "expected exemplary" hint, each department's
         * flag and the under-18 note (3.16.0). Standing is seen only here.
         *
         * @param {any} person
         * @param {any[]} requests
         * @returns {HTMLElement[]}
         */
        const vsExtras = (person, requests) => [
            standingPicker(person, status),
            ...(person.fit?.expectedExemplary && !person.standing ? [flag("Elder or ministerial servant: expected exemplary — confirm", "info")] : []),
            ...requests.flatMap((r) => fitFlags(r, r.departmentName || "")),
            ...ageFlags(person),
        ];

        const step2 = byPerson(all.filter((r) => r.status === "department_ok"));
        const step3 = byPerson(all.filter((r) => r.status === "sent_to_congregation"));
        const step4list = all.filter((r) => r.status === "congregation_ok");
        // 3.16.0: who "Approve all that meet requirements" would move (the server works it out again).
        const meeting = step4list.filter((r) => r.standing && r.fit?.fits);
        const step4 = byPerson(step4list);

        const sections = [
            section({
                key: "c-step2",
                title: "Step 2 · Approved by departments",
                tone: "warn",
                open: true,
                rows: step2.map(({ person, requests }) => row(person, profileDetail(person, requests), [
                    personButton("Decline", "outline-secondary", requests, act("deny")),
                    personButton("Approve", "primary", requests, act("approve")),
                ], vsExtras(person, requests))),
                empty: "Nobody waiting.",
            }),
            section({
                key: "c-step3",
                title: "Step 3 · Waiting on the congregation",
                open: true,
                empty: "Nobody here.",
                hint: "Record the congregation's answer when it comes back.",
                rows: step3.map(({ person, requests }) => row(person, profileDetail(person, requests), [
                    personButton("Not approved", "outline-secondary", requests, act("congregation_no")),
                    personButton("Approved", "outline-primary", requests, act("congregation_ok")),
                ], vsExtras(person, requests))),
            }),
            section({
                key: "c-step4",
                title: "Step 4 · Approved by the volunteer's congregation (through the Decently app)",
                tone: "ok",
                open: true,
                empty: "Nobody here.",
                hint: "Standing is checked against each department's standards here. People with no standing set are left out of Approve all.",
                bulk: meeting.length
                    ? twoStepButton("Approve all that meet requirements", `Approve ${meeting.length} that meet requirements?`,
                        () => post("/api/recruits/convention", { action: "approve_meeting", ids: [] }, status))
                    : null,
                rows: step4.map(({ person, requests }) => row(person, profileDetail(person, requests), [
                    personButton("Decline", "outline-secondary", requests, act("deny_final")),
                    // 3.16.5: someone who doesn't meet the requirements (or
                    // has no standing) takes a second click to approve.
                    personButton("Approve", "primary", requests, act("approve_final"), approveWarning(person, requests)),
                ], vsExtras(person, requests))),
            }),
            section({
                key: "c-unassigned",
                title: "Unassigned",
                hint: "Signed up with no department and no request this year.",
                rows: (data.pool || []).map((p) => row(p, [p.email, p.phone].filter(Boolean).join(" · "), [])),
            }),
        ].filter(Boolean);
        host.replaceChildren(...sections);
        // 3.16.5: the whole chain; steps 1, 5 and Confirmed are the
        // departments' (locked, every department's totals, no list here).
        /** @type {Record<string, number>} */
        const totals = data.statusCounts || {};
        placeStepBar(host, stepBar("Volunteer Services steps", [
            { key: null, n: "1", short: "Asked to serve", full: "Step 1 · Asked to serve (all departments)", count: totals.requested || 0, locked: "done by each department" },
            { key: "c-step2", n: "2", short: "Approved by departments", full: "Step 2 · Approved by departments", count: step2.length, yours: true },
            { key: "c-step3", n: "3", short: "Waiting on congregation", full: "Step 3 · Waiting on the congregation", count: step3.length, yours: true },
            { key: "c-step4", n: "4", short: "Congregation approved", full: "Step 4 · Approved by the volunteer's congregation (through the Decently app)", count: step4.length, yours: true },
            { key: null, n: "5", short: "Ready to confirm", full: "Step 5 · Ready to confirm (all departments)", count: totals.convention_ok || 0, locked: "done by each department" },
            { key: null, n: "✓", short: "Confirmed", full: "Confirmed (all departments)", count: totals.confirmed || 0, locked: "done by each department" },
        ], [
            { key: "c-unassigned", short: "Unassigned", full: "Unassigned — signed up with no department", count: (data.pool || []).length },
        ]));
    }

    // ── Decently history ─────────────────────────────────────────────────

    /** @type {any[]} */
    let runs = [];

    /** Outcome labels. */
    const OUTCOMES = Object.freeze({
        sent: "Sent",
        approved: "Approved",
        not_approved: "Not approved",
        not_in_app: "Not in the app",
    });

    /**
     * Fetch JSON or throw.
     *
     * @param {string} url
     * @returns {Promise<any>}
     */
    async function getJson(url) {
        const res = await fetch(url, { credentials: "same-origin" });
        const out = await res.json().catch(() => ({}));
        if (!res.ok || !out.success) throw new Error(out.error || `Request failed (${res.status}).`);
        return out;
    }

    /**
     * A run's label for lists and selects.
     *
     * @param {any} run
     * @returns {string}
     */
    function runLabel(run) {
        const when = new Date(run.runAt);
        const date = Number.isNaN(when.getTime()) ? "" : when.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        return `${run.kind === "export" ? "Export" : "Import"} · ${date}${run.fileName ? ` · ${run.fileName}` : ""}`;
    }

    /**
     * Turn people into CSV text.
     *
     * @param {any[]} people
     * @returns {string}
     */
    function toCsv(people) {
        const cols = ["firstName", "lastName", "email", "phone", "congregation", "outcome"];
        const esc = (v) => {
            const s = v == null ? "" : String(v);
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        return [cols.join(","), ...people.map((p) => cols.map((c) => esc(c === "outcome" ? OUTCOMES[p.outcome] || p.outcome : p[c])).join(","))].join("\r\n");
    }

    /**
     * A people table (name, email, phone, outcome).
     *
     * @param {any[]} people
     * @returns {HTMLElement}
     */
    function peopleTable(people) {
        const wrap = el("div", ["table-responsive"]);
        const table = el("table", ["table", "table-sm", "align-middle", "mb-0"]);
        const head = el("thead");
        const hr = el("tr");
        ["Name", "Email", "Phone", "Result"].forEach((h) => {
            const th = el("th", [], h);
            th.setAttribute("scope", "col");
            hr.append(th);
        });
        head.append(hr);
        const body = el("tbody");
        people.forEach((p) => {
            const tr = el("tr");
            tr.append(
                el("td", [], [p.lastName, p.firstName].filter(Boolean).join(", ") || "(no name)"),
                el("td", ["small"], p.email || "—"),
                el("td", ["small"], p.phone || "—"),
                el("td", ["small"], OUTCOMES[p.outcome] || p.outcome),
            );
            body.append(tr);
        });
        table.append(head, body);
        wrap.append(table);
        return wrap;
    }

    /**
     * Show one run's people, with search and a CSV download.
     *
     * @param {any} run
     * @returns {Promise<void>}
     */
    async function showRun(run) {
        const host = document.getElementById("rcRunDetail");
        if (!host) return;
        host.hidden = false;
        host.replaceChildren(el("p", ["small", "text-muted"], "Loading…"));
        try {
            const { people } = await getJson(`/api/recruits/decently-runs/${run.id}`);
            const head = el("div", ["d-flex", "justify-content-between", "align-items-center", "flex-wrap", "gap-2", "mb-2"]);
            head.append(el("h3", ["h6", "mb-0"], runLabel(run)));
            const tools = el("div", ["d-flex", "gap-2"]);
            const search = /** @type {HTMLInputElement} */ (el("input", ["form-control", "form-control-sm"]));
            search.type = "search";
            search.placeholder = "Search";
            search.setAttribute("aria-label", "Search this run");
            const download = button("Download CSV", "outline-secondary", () => {
                const blob = new Blob([toCsv(people)], { type: "text/csv" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `decently-${run.kind}-${run.id}.csv`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            });
            tools.append(search, download);
            // 3.17.0: the file exactly as exported or imported.
            if (run.hasFile) {
                const original = /** @type {HTMLAnchorElement} */ (el("a", ["btn", "btn-sm", "btn-outline-primary"], "Download original"));
                original.href = `/api/recruits/decently-runs/${encodeURIComponent(run.id)}/file`;
                original.title = "The file exactly as it was exported or imported";
                tools.append(original);
            }
            head.append(tools);
            const tableHost = el("div");
            const draw = () => {
                const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
                const shown = people.filter((p) => {
                    const text = [p.firstName, p.lastName, p.email, p.phone].filter(Boolean).join(" ").toLowerCase();
                    return words.every((w) => text.includes(w));
                });
                tableHost.replaceChildren(peopleTable(shown));
            };
            search.addEventListener("input", draw);
            draw();
            host.replaceChildren(head, tableHost);
            // 3.17.0: a closed year's file and names are removed at the rollover.
            if (run.fileRemovedAt) {
                host.append(el("p", ["small", "text-muted", "mt-2", "mb-0"],
                    `The file and the names were removed when ${run.year} closed; the counts stay.`));
            }
        } catch (err) {
            host.replaceChildren(el("p", ["small", "text-danger"], err instanceof Error ? err.message : "Could not load."));
        }
    }

    /**
     * Compare an export with an import: sent and approved, sent but not
     * returned, returned but never sent, not in the app.
     *
     * @returns {Promise<void>}
     */
    async function compare() {
        const out = document.getElementById("rcCompareResult");
        const exp = Number(/** @type {HTMLSelectElement} */ (document.getElementById("rcCompareExport")).value);
        const imp = Number(/** @type {HTMLSelectElement} */ (document.getElementById("rcCompareImport")).value);
        if (!out || !exp || !imp) return;
        out.replaceChildren(el("p", ["small", "text-muted"], "Comparing…"));
        try {
            const [a, b] = await Promise.all([
                getJson(`/api/recruits/decently-runs/${exp}`),
                getJson(`/api/recruits/decently-runs/${imp}`),
            ]);
            const sent = a.people.filter((p) => p.volunteerId);
            const returned = b.people.filter((p) => p.outcome === "approved" && p.volunteerId);
            const sentIds = new Set(sent.map((p) => p.volunteerId));
            const retIds = new Set(returned.map((p) => p.volunteerId));
            const groups = [
                ["Sent and approved", sent.filter((p) => retIds.has(p.volunteerId))],
                ["Sent but not returned", sent.filter((p) => !retIds.has(p.volunteerId))],
                ["Returned but never sent", returned.filter((p) => !sentIds.has(p.volunteerId))],
                ["Not in the app", b.people.filter((p) => p.outcome === "not_in_app")],
            ];
            out.replaceChildren(...groups.map(([title, people]) => {
                const box = el("details", ["rc-compare-group"]);
                box.append(el("summary", [], `${title} (${people.length})`));
                if (people.length) box.append(peopleTable(people));
                return box;
            }));
        } catch (err) {
            out.replaceChildren(el("p", ["small", "text-danger"], err instanceof Error ? err.message : "Could not compare."));
        }
    }

    /**
     * Load and draw the runs for the chosen year.
     *
     * @returns {Promise<void>}
     */
    async function loadRuns() {
        const host = document.getElementById("rcRuns");
        const year = /** @type {HTMLSelectElement|null} */ (document.getElementById("rcHistoryYear"))?.value || "";
        if (!host) return;
        host.replaceChildren(el("p", ["small", "text-muted"], "Loading…"));
        try {
            ({ runs } = await getJson(`/api/recruits/decently-runs${year ? `?year=${encodeURIComponent(year)}` : ""}`));
        } catch (err) {
            host.replaceChildren(el("p", ["small", "text-danger"], err instanceof Error ? err.message : "Could not load."));
            return;
        }
        if (!runs.length) {
            host.replaceChildren(el("p", ["small", "text-muted", "mb-0"], "No exports or imports yet."));
            document.getElementById("rcCompare")?.setAttribute("hidden", "");
            return;
        }
        const list = el("ul", ["list-unstyled", "mb-0", "rc-list"]);
        runs.forEach((run) => {
            const counts = run.kind === "export"
                ? `${run.sent} sent`
                : `${run.approved} approved · ${run.notApproved} not approved · ${run.notInApp} not in the app`;
            list.append(row({ lastName: runLabel(run), firstName: "", suffix: null }, `${counts}${run.runBy ? ` · ${run.runBy}` : ""}`, [
                button("View", "outline-secondary", () => showRun(run)),
            ]));
        });
        host.replaceChildren(list);

        const exports = runs.filter((r) => r.kind === "export");
        const imports = runs.filter((r) => r.kind === "import");
        const compareBox = document.getElementById("rcCompare");
        if (compareBox) compareBox.hidden = !(exports.length && imports.length);
        const fill = (id, items) => {
            const sel = /** @type {HTMLSelectElement|null} */ (document.getElementById(id));
            if (!sel) return;
            sel.replaceChildren(...items.map((r) => {
                const o = /** @type {HTMLOptionElement} */ (el("option", [], runLabel(r)));
                o.value = String(r.id);
                return o;
            }));
        };
        fill("rcCompareExport", exports);
        fill("rcCompareImport", imports);
    }

    // ── Start ────────────────────────────────────────────────────────────

    drawDepartment();
    if (data.canConvention && data.chain) drawConvention();

    const copy = document.getElementById("rcCopyJoin");
    copy?.addEventListener("click", async () => {
        const link = copy.dataset.link || "";
        try {
            await navigator.clipboard.writeText(link);
            copy.textContent = "Link copied";
        } catch {
            copy.textContent = link;
        }
    });

    if (document.getElementById("rcHistory")) {
        document.getElementById("rcHistoryYear")?.addEventListener("change", loadRuns);
        document.getElementById("rcCompareBtn")?.addEventListener("click", compare);
        loadRuns();
    }
})();
