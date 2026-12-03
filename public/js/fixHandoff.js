/**
 * @file fixHandoff.js
 * @description "Go fix it" links from Schedule Analysis findings (3.5.0).
 *
 * A finding on the Conflict Grid page links to the place it can be fixed —
 * the Scheduler, or Timelines for staffing numbers. The link opens in a new
 * tab, so the analysis stays where it was. The page it opens:
 *   - selects the finding's day and highlights what the finding is about
 *     (the location's seats of the role, or the person on their shifts);
 *   - shows a banner at the top with the finding's text and what to do.
 *
 * What travels how:
 *   - The address carries ids only (day, shift, location, role, person) and
 *     the finding type, so a page can still highlight if storage is blocked.
 *   - The finding's text (which names people) is handed over through
 *     localStorage under a one-time token, deleted as soon as the new tab
 *     reads it, so it isn't kept in the address, the history or a shared
 *     link. Hand-overs older than an hour are cleared on every write.
 *
 * A classic script (window.FixHandoff), loaded with `defer` before the page's
 * own scripts: the analysis panel (classic) and the Scheduler and Timelines
 * modules all use it.
 */
(function () {
    "use strict";

    /** localStorage key prefix for hand-overs (versioned). */
    var KEY_PREFIX = "fixHandoff.v1:";

    /** How long an unread hand-over is kept, in milliseconds. */
    var MAX_AGE_MS = 60 * 60 * 1000;

    /** Query parameters this module adds, removed again by readLanding(). */
    var PARAMS = ["fix", "fixType", "shiftId", "shiftId2", "saId", "roleId", "volId"];

    /** Finding types and their labels (as in the analysis panel). */
    var TYPE_LABELS = {
        time_overlap: "Time Overlap",
        double_booking: "Double Booking",
        blackout_violation: "Blackout Violation",
        pre_session_overload: "Pre-Session Overload",
        post_session_overload: "Post-Session Overload",
        understaffed: "Understaffed Slot",
        missing_lead: "Missing Lead",
        role_requirement: "Role Requirement",
        bad_shift_times: "Bad Shift Times",
        duplicate_location: "Duplicate Location",
        back_to_back: "Back-to-Back",
        long_stretch: "Long Stretch",
        no_account: "Standard Account",
    };

    /** Types about a person on their shifts. */
    var PERSON_TYPES = [
        "time_overlap", "double_booking", "blackout_violation",
        "pre_session_overload", "post_session_overload", "role_requirement",
        "back_to_back", "long_stretch", "no_account",
    ];

    /** Types about a location's seats of one role. */
    var SEAT_TYPES = ["missing_lead", "understaffed"];

    /** Set-up types only Timelines can fix (3.5.0). */
    var TIMELINES_ONLY_TYPES = ["bad_shift_times", "duplicate_location"];

    /**
     * What to do, per type and page. Role and crew names come from the
     * finding's own text, so nothing here names a department's roles.
     */
    var HINTS = {
        scheduler: {
            missing_lead:
                "Drop someone who qualifies into the highlighted lead seat. If nobody qualifies, the role box can give them the position. If this location doesn't need a lead, lower the role's numbers in Timelines.",
            understaffed:
                "Fill the highlighted empty seats. If fewer people are enough here, lower the role's Min in Timelines.",
            role_requirement:
                "The highlighted person doesn't meet their role's requirement. Right-click them and choose Move to for a role they qualify for, or drag them back to the pool and drop them again to be offered the position.",
            time_overlap:
                "The highlighted person is on two shifts that overlap and aren't allowed to. Take them off one of them, or allow double booking between those crews in Timelines.",
            double_booking:
                "This overlap is allowed, but it takes manpower from both shifts. Leave it if it's intended, or take the highlighted person off one shift.",
            blackout_violation:
                "The highlighted shift falls in the person's blackout. Move them to a shift outside it, or check the blackout with them.",
            pre_session_overload:
                "The person has several shifts before sessions today. Give one of the highlighted shifts to someone else.",
            post_session_overload:
                "The person has several shifts after sessions today. Give one of the highlighted shifts to someone else.",
            duplicate_location:
                "This location is on the shift twice, and both copies are drawn in the same column. Drag anyone in the highlighted copy back to the pool or to the other copy, then remove the extra copy in Timelines.",
            back_to_back:
                "The highlighted person goes straight from one shift to another at a different location or crew. Leave it if they can get there in time, or give one of the shifts to someone else.",
            long_stretch:
                "The highlighted person is on duty longer than the crew's limit without a real break. Give one of the highlighted shifts to someone else, or raise the crew's long-stretch limit on the Crews form if this is intended.",
            no_account:
                "The highlighted person has a Standard account (no password), and this department's Scheduler needs an Enhanced account. Send them a link from the home page's Accounts to upgrade card, or drag them back to the pool.",
        },
        timelines: {
            missing_lead:
                "Click the pencil on the highlighted location and change the lead role's Min / Target / Max — set it to 0 if this location doesn't need one.",
            understaffed:
                "Click the pencil on the highlighted location and change the role's Min / Target / Max to what this location really needs.",
            bad_shift_times:
                "Click the pencil on the highlighted shift and fix its start or end time — a shift must end after it starts.",
            duplicate_location:
                "This location is on the shift twice. Remove the highlighted copy with its ✕. If people are placed in it, move them to the other copy in the Scheduler first (or re-place them after).",
        },
    };

    // ── Helpers ─────────────────────────────────────────────────────────────

    /**
     * A positive integer, or null.
     *
     * @param {unknown} value
     * @returns {number|null}
     */
    function toId(value) {
        var n = Number(value);
        return Number.isInteger(n) && n > 0 ? n : null;
    }

    /**
     * A random one-time token.
     *
     * @returns {string}
     */
    function newToken() {
        if (window.crypto && window.crypto.getRandomValues) {
            var bytes = new Uint8Array(12);
            window.crypto.getRandomValues(bytes);
            return Array.prototype.map.call(bytes, function (b) {
                return ("0" + b.toString(16)).slice(-2);
            }).join("");
        }
        return String(Date.now()) + String(Math.random()).slice(2);
    }

    /**
     * Remove hand-overs nobody read within MAX_AGE_MS.
     *
     * @returns {void}
     */
    function pruneOld() {
        try {
            var now = Date.now();
            for (var i = window.localStorage.length - 1; i >= 0; i--) {
                var key = window.localStorage.key(i);
                if (!key || key.indexOf(KEY_PREFIX) !== 0) continue;
                var item = JSON.parse(window.localStorage.getItem(key) || "null");
                if (!item || !item.createdAt || now - item.createdAt > MAX_AGE_MS) {
                    window.localStorage.removeItem(key);
                }
            }
        } catch (e) {
            /* storage unavailable: nothing to prune */
        }
    }

    // ── Links (analysis panel) ──────────────────────────────────────────────

    /**
     * @typedef {object} FixLink
     * @property {'scheduler'|'timelines'} target
     * @property {string} label  Button text.
     * @property {string} icon   Font Awesome icon class.
     */

    /**
     * The "Go fix it" links a finding gets: the Scheduler for every rule
     * finding with a day and a shift, plus Timelines for staffing findings.
     * AI observations and findings without a shift get none.
     *
     * @param {object} v  Violation row from the analysis panel.
     * @returns {FixLink[]}
     */
    function linksFor(v) {
        if (!v || !TYPE_LABELS[v.violation_type]) return [];
        if (!toId(v.convention_day_id) || !toId(v.shift_id)) return [];
        if (TIMELINES_ONLY_TYPES.indexOf(v.violation_type) !== -1) {
            return [{ target: "timelines", label: "Fix in Timelines", icon: "fa-timeline" }];
        }
        var links = [{ target: "scheduler", label: "Fix in Scheduler", icon: "fa-calendar-days" }];
        if (SEAT_TYPES.indexOf(v.violation_type) !== -1) {
            links.push({ target: "timelines", label: "Change numbers in Timelines", icon: "fa-timeline" });
        }
        return links;
    }

    /**
     * The address of a finding's page, with ids only.
     *
     * @param {object} v
     * @param {'scheduler'|'timelines'} target
     * @param {string|null} token
     * @returns {string}
     */
    function hrefFor(v, target, token) {
        var params = new URLSearchParams();
        params.set("dayId", String(v.convention_day_id));
        if (token) params.set("fix", token);
        params.set("fixType", v.violation_type);
        if (toId(v.shift_id)) params.set("shiftId", String(v.shift_id));
        if (toId(v.shift_id_2)) params.set("shiftId2", String(v.shift_id_2));
        if (toId(v.schedule_assignment_id)) params.set("saId", String(v.schedule_assignment_id));
        if (toId(v.role_id)) params.set("roleId", String(v.role_id));
        if (toId(v.volunteer_id)) params.set("volId", String(v.volunteer_id));
        var path = target === "timelines" ? "/oversight/tools/timelines" : "/oversight/tools/scheduler";
        return path + "?" + params.toString() + (target === "timelines" ? "#day-sessions" : "");
    }

    /**
     * Open a finding's page in a new tab, handing its text over.
     *
     * @param {object} v
     * @param {'scheduler'|'timelines'} target
     * @returns {void}
     */
    function open(v, target) {
        var token = null;
        try {
            pruneOld();
            token = newToken();
            window.localStorage.setItem(KEY_PREFIX + token, JSON.stringify({
                createdAt: Date.now(),
                type: v.violation_type,
                description: v.description || "",
                aiSuggestion: v.ai_suggestion || null,
                dayLabel: v.day_label || null,
            }));
        } catch (e) {
            token = null; // storage blocked: the page still highlights by id
        }
        window.open(hrefFor(v, target, token), "_blank", "noopener");
    }

    // ── Landing (Scheduler, Timelines) ──────────────────────────────────────

    /**
     * @typedef {object} FixLanding
     * @property {string}      type
     * @property {string}      label        Type label, e.g. "Missing Lead".
     * @property {number|null} dayId
     * @property {number|null} shiftId
     * @property {number|null} shiftId2
     * @property {number|null} assignmentId
     * @property {number|null} roleId
     * @property {number|null} volunteerId
     * @property {string}      description  The finding's text ("" if not handed over).
     * @property {string|null} aiSuggestion
     * @property {boolean}     aboutPerson  True for person findings, false for seats.
     */

    /**
     * Read a "Go fix it" landing from the address, take its hand-over out of
     * storage, and remove the fix parameters from the address (so a reload
     * doesn't repeat it). Returns null when the page wasn't opened from a
     * finding.
     *
     * @returns {FixLanding|null}
     */
    function readLanding() {
        var params = new URLSearchParams(window.location.search);
        var type = params.get("fixType");
        if (!type || !TYPE_LABELS[type]) return null;

        var stored = null;
        var token = params.get("fix");
        if (token && /^[0-9a-z]+$/i.test(token)) {
            try {
                stored = JSON.parse(window.localStorage.getItem(KEY_PREFIX + token) || "null");
                window.localStorage.removeItem(KEY_PREFIX + token);
            } catch (e) {
                stored = null;
            }
        }

        var landing = {
            type: type,
            label: TYPE_LABELS[type],
            dayId: toId(params.get("dayId")),
            shiftId: toId(params.get("shiftId")),
            shiftId2: toId(params.get("shiftId2")),
            assignmentId: toId(params.get("saId")),
            roleId: toId(params.get("roleId")),
            volunteerId: toId(params.get("volId")),
            description: stored && stored.type === type ? String(stored.description || "") : "",
            aiSuggestion: stored && stored.type === type ? stored.aiSuggestion || null : null,
            aboutPerson: PERSON_TYPES.indexOf(type) !== -1,
        };

        try {
            var url = new URL(window.location.href);
            PARAMS.forEach(function (p) { url.searchParams.delete(p); });
            window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
        } catch (e) {
            /* leave the address as it is */
        }
        return landing;
    }

    /**
     * @typedef {object} BannerAction
     * @property {string}   label
     * @property {string}   icon     Font Awesome icon class.
     * @property {Function} onClick
     */

    /**
     * Build the banner for a landing: the finding (type and text), what to do
     * on this page, an optional note and action buttons, and a close button.
     *
     * @param {FixLanding} landing
     * @param {'scheduler'|'timelines'} page
     * @param {{ note?: string, actions?: BannerAction[] }} [extra]
     * @returns {HTMLElement}
     */
    function buildBanner(landing, page, extra) {
        extra = extra || {};
        var banner = document.createElement("div");
        banner.className = "fix-banner";
        banner.setAttribute("role", "status");

        var icon = document.createElement("i");
        icon.className = "fa-solid fa-screwdriver-wrench fix-banner-icon";
        icon.setAttribute("aria-hidden", "true");
        banner.appendChild(icon);

        var body = document.createElement("div");
        body.className = "fix-banner-body";

        var head = document.createElement("div");
        head.className = "fix-banner-title";
        var strong = document.createElement("strong");
        strong.textContent = "From Schedule Analysis — " + landing.label + ".";
        head.appendChild(strong);
        if (landing.description) {
            head.appendChild(document.createTextNode(" " + landing.description));
        }
        body.appendChild(head);

        var hint = (HINTS[page] && HINTS[page][landing.type]) || HINTS.scheduler[landing.type] || "";
        if (hint) {
            var todo = document.createElement("div");
            todo.className = "fix-banner-todo";
            var label = document.createElement("strong");
            label.textContent = "To fix: ";
            todo.appendChild(label);
            todo.appendChild(document.createTextNode(hint));
            body.appendChild(todo);
        }

        if (landing.aiSuggestion) {
            var ai = document.createElement("div");
            ai.className = "fix-banner-ai";
            var aiLabel = document.createElement("strong");
            aiLabel.textContent = "AI suggestion: ";
            ai.appendChild(aiLabel);
            ai.appendChild(document.createTextNode(landing.aiSuggestion));
            body.appendChild(ai);
        }

        if (extra.note) {
            var note = document.createElement("div");
            note.className = "fix-banner-note";
            note.textContent = extra.note;
            body.appendChild(note);
        }

        if (extra.actions && extra.actions.length) {
            var row = document.createElement("div");
            row.className = "fix-banner-actions";
            extra.actions.forEach(function (a) {
                var btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn btn-sm btn-outline-primary";
                var i = document.createElement("i");
                i.className = "fa-solid " + a.icon + " me-1";
                i.setAttribute("aria-hidden", "true");
                btn.appendChild(i);
                btn.appendChild(document.createTextNode(a.label));
                btn.addEventListener("click", function () { a.onClick(); });
                row.appendChild(btn);
            });
            body.appendChild(row);
        }
        banner.appendChild(body);

        var close = document.createElement("button");
        close.type = "button";
        close.className = "btn-close fix-banner-close";
        close.setAttribute("aria-label", "Dismiss");
        close.addEventListener("click", function () {
            banner.remove();
            document.querySelectorAll(".fix-target").forEach(function (el) {
                el.classList.remove("fix-target", "fix-target-pulse");
            });
        });
        banner.appendChild(close);
        return banner;
    }

    /**
     * Scroll every scrolling box between `el` and `stop` (exclusive) so `el`
     * sits in the middle of it (3.12.1): a Scheduler shift with many seats
     * scrolls inside its own block, and scrolling only the grid left the
     * person out of sight.
     *
     * @param {Element} el
     * @param {Element|null} stop
     * @returns {void}
     */
    function revealInScrollers(el, stop) {
        var node = el.parentElement;
        while (node && node !== stop && node !== document.body) {
            var cs = window.getComputedStyle(node);
            var scrollsY = (cs.overflowY === "auto" || cs.overflowY === "scroll") && node.scrollHeight > node.clientHeight;
            var scrollsX = (cs.overflowX === "auto" || cs.overflowX === "scroll") && node.scrollWidth > node.clientWidth;
            if (scrollsY || scrollsX) {
                var box = node.getBoundingClientRect();
                var r = el.getBoundingClientRect();
                if (scrollsY) node.scrollTop += (r.top - box.top) - (box.height - r.height) / 2;
                if (scrollsX) node.scrollLeft += (r.left - box.left) - (box.width - r.width) / 2;
            }
            node = node.parentElement;
        }
    }

    /**
     * The spotlight (3.12.1): a ring that starts large, shrinks onto `el`
     * and fades, dimming the rest of the screen for a moment so the eye
     * lands on it. Skipped when the person asks for reduced motion.
     *
     * @param {Element} el
     * @returns {void}
     */
    function spotlight(el) {
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        document.querySelectorAll(".fix-spotlight").forEach(function (n) { n.remove(); });
        var r = el.getBoundingClientRect();
        if (!r.width && !r.height) return;
        var pad = 4;
        var ring = document.createElement("div");
        ring.className = "fix-spotlight";
        ring.setAttribute("aria-hidden", "true");
        ring.style.setProperty("--spot-x", (r.left - pad) + "px");
        ring.style.setProperty("--spot-y", (r.top - pad) + "px");
        ring.style.setProperty("--spot-w", (r.width + pad * 2) + "px");
        ring.style.setProperty("--spot-h", (r.height + pad * 2) + "px");
        document.body.appendChild(ring);
        ring.addEventListener("animationend", function (e) {
            if (e.animationName === "fix-spotlight-out") ring.remove();
        });
        // In case animations don't run (hidden tab): never leave it behind.
        window.setTimeout(function () { ring.remove(); }, 4000);
    }

    /**
     * Highlight elements (outline + a short pulse), scroll the first into
     * view and spotlight it (3.12.1). The outline stays until the banner is
     * dismissed or the next highlight clears it.
     *
     * With `container`, only that element (and the scrolling boxes inside
     * it) is scrolled — the Scheduler: its page is a fixed full-height
     * layout, and scrolling the page itself put the drag-and-drop out of line
     * with the pointer. Without it, the browser scrolls whatever is needed
     * (Timelines, an ordinary page).
     *
     * @param {Element[]} elements  The first one gets the spotlight.
     * @param {HTMLElement|null} [container]  Scrolling element to use.
     * @returns {boolean} False when there was nothing to highlight.
     */
    function highlight(elements, container) {
        var list = (elements || []).filter(Boolean);
        if (!list.length) return false;
        list.forEach(function (el) {
            el.classList.add("fix-target", "fix-target-pulse");
            el.addEventListener("animationend", function () {
                el.classList.remove("fix-target-pulse");
            }, { once: true });
        });
        var smooth = !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
        var first = list[0];
        var moved = false;
        if (container) {
            // Inner boxes first (last target first, so the first one wins a
            // box they share), then the container itself.
            for (var i = list.length - 1; i >= 0; i--) revealInScrollers(list[i], container);
            var box = container.getBoundingClientRect();
            var r = first.getBoundingClientRect();
            var top = container.scrollTop + (r.top - box.top) - (box.height - r.height) / 2;
            var left = container.scrollLeft + (r.left - box.left) - (box.width - r.width) / 2;
            moved = Math.abs(top - container.scrollTop) > 2 || Math.abs(left - container.scrollLeft) > 2;
            container.scrollTo({ top: top, left: left, behavior: smooth ? "smooth" : "auto" });
        } else {
            var before = first.getBoundingClientRect();
            first.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center", inline: "center" });
            moved = smooth && Math.abs(before.top - (window.innerHeight - before.height) / 2) > 2;
        }

        // Spotlight once the scroll has settled, so the ring lands on the
        // target where it ends up.
        var done = false;
        var go = function () {
            if (done) return;
            done = true;
            spotlight(first);
        };
        if (smooth && moved) {
            (container || window).addEventListener("scrollend", go, { once: true });
            window.setTimeout(go, 700);
        } else {
            go();
        }
        return true;
    }

    /**
     * Open another page for the same finding (e.g. Timelines from the
     * Scheduler's banner), handing its text over again.
     *
     * @param {FixLanding} landing
     * @param {'scheduler'|'timelines'} target
     * @returns {void}
     */
    function reopen(landing, target) {
        open({
            violation_type: landing.type,
            convention_day_id: landing.dayId,
            shift_id: landing.shiftId,
            shift_id_2: landing.shiftId2,
            schedule_assignment_id: landing.assignmentId,
            role_id: landing.roleId,
            volunteer_id: landing.volunteerId,
            description: landing.description,
            ai_suggestion: landing.aiSuggestion,
        }, target);
    }

    window.FixHandoff = Object.freeze({
        TYPE_LABELS: TYPE_LABELS,
        linksFor: linksFor,
        open: open,
        reopen: reopen,
        readLanding: readLanding,
        buildBanner: buildBanner,
        highlight: highlight,
    });
})();
