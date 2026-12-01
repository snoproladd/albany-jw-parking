/**
 * @file iconPicker.js
 * @description Icon picker for crews and departments (3.7.0, TODO #24).
 *
 * A curated list of Font Awesome solid icons, in groups, with a search box
 * and a "No icon" choice. It opens as a panel under its button (no second
 * modal), so it works inside the crew form's modal and in the department
 * row on the Crews page.
 *
 * Usage:
 *     const picker = window.IconPicker.mount(container, {
 *         value: "fa-sign-hanging",          // or null
 *         label: "Crew icon",                // for screen readers
 *         onChange: (icon) => { ... },       // icon name or null
 *     });
 *     picker.getValue();   picker.setValue("fa-flag");
 *
 * Values are icon names such as "fa-sign-hanging"; the page adds
 * "fa-solid". The server accepts any icon name (lib/dbSync.js
 * normalizeIconName), so a value set before an icon left this list still
 * shows.
 */
(function () {
    "use strict";

    /**
     * @typedef {{ name: string, label: string, words?: string }} IconEntry
     * name: the icon's class (fa-…); label: what it is called here;
     * words: extra search words.
     */

    /**
     * The curated icons, by group.
     * @type {Array<{ group: string, icons: IconEntry[] }>}
     */
    const ICON_GROUPS = [
        {
            group: "Parking and vehicles",
            icons: [
                { name: "fa-car-side", label: "Car (side)", words: "vehicle auto" },
                { name: "fa-car", label: "Car", words: "vehicle auto" },
                { name: "fa-car-rear", label: "Car (rear)", words: "vehicle" },
                { name: "fa-square-parking", label: "Parking sign", words: "lot garage p" },
                { name: "fa-road", label: "Road", words: "street lane" },
                { name: "fa-road-barrier", label: "Road barrier", words: "block closed" },
                { name: "fa-traffic-light", label: "Traffic light", words: "signal" },
                { name: "fa-van-shuttle", label: "Shuttle van", words: "bus transport mobile" },
                { name: "fa-bus", label: "Bus", words: "shuttle transport" },
                { name: "fa-bus-simple", label: "Bus (simple)", words: "shuttle" },
                { name: "fa-truck", label: "Truck", words: "delivery" },
                { name: "fa-truck-pickup", label: "Pickup truck", words: "vehicle" },
                { name: "fa-cart-flatbed", label: "Hand truck", words: "dolly cart move" },
                { name: "fa-golf-ball-tee", label: "Golf", words: "cart" },
                { name: "fa-bicycle", label: "Bicycle", words: "bike" },
                { name: "fa-motorcycle", label: "Motorcycle", words: "bike" },
                { name: "fa-wheelchair", label: "Wheelchair", words: "accessible disabled" },
                { name: "fa-wheelchair-move", label: "Wheelchair (moving)", words: "accessible" },
                { name: "fa-gas-pump", label: "Fuel", words: "gas" },
                { name: "fa-charging-station", label: "Charging station", words: "electric ev" },
                { name: "fa-key", label: "Key", words: "keyman" },
                { name: "fa-ticket", label: "Ticket", words: "pass permit" },
                { name: "fa-id-card", label: "Pass / ID", words: "permit badge" },
                { name: "fa-plane", label: "Plane", words: "travel airport" },
                { name: "fa-train", label: "Train", words: "rail" },
            ],
        },
        {
            group: "Directions and signs",
            icons: [
                { name: "fa-sign-hanging", label: "Hanging sign", words: "signs" },
                { name: "fa-signs-post", label: "Sign post", words: "directions" },
                { name: "fa-diamond-turn-right", label: "Turn sign", words: "direction" },
                { name: "fa-route", label: "Route", words: "path" },
                { name: "fa-map", label: "Map", words: "" },
                { name: "fa-map-location-dot", label: "Map pin", words: "location" },
                { name: "fa-location-dot", label: "Location", words: "pin place" },
                { name: "fa-compass", label: "Compass", words: "direction" },
                { name: "fa-arrows-turn-right", label: "Turn arrows", words: "direction" },
                { name: "fa-arrow-right-arrow-left", label: "Two-way", words: "arrows" },
                { name: "fa-person-walking-arrow-right", label: "Walk this way", words: "direction usher" },
                { name: "fa-door-open", label: "Door / entrance", words: "entry exit" },
                { name: "fa-person-through-window", label: "Exit", words: "" },
                { name: "fa-flag", label: "Flag", words: "" },
                { name: "fa-flag-checkered", label: "Checkered flag", words: "finish" },
                { name: "fa-triangle-exclamation", label: "Warning", words: "caution alert" },
                { name: "fa-ban", label: "No entry", words: "stop" },
                { name: "fa-hand", label: "Stop hand", words: "halt" },
            ],
        },
        {
            group: "People and help",
            icons: [
                { name: "fa-person-walking-luggage", label: "Traveller", words: "drop-off pickup luggage" },
                { name: "fa-person-walking", label: "Walking", words: "pedestrian" },
                { name: "fa-person-walking-with-cane", label: "Walking with cane", words: "elderly" },
                { name: "fa-person-cane", label: "Person with cane", words: "elderly" },
                { name: "fa-person", label: "Person", words: "" },
                { name: "fa-person-dress", label: "Person (dress)", words: "" },
                { name: "fa-children", label: "Children", words: "kids" },
                { name: "fa-baby-carriage", label: "Stroller", words: "baby" },
                { name: "fa-people-group", label: "Group", words: "team crew" },
                { name: "fa-people-line", label: "People in line", words: "queue" },
                { name: "fa-users", label: "Users", words: "people" },
                { name: "fa-user-tie", label: "Overseer", words: "lead" },
                { name: "fa-user-shield", label: "Guard", words: "security" },
                { name: "fa-user-nurse", label: "Nurse", words: "first aid" },
                { name: "fa-user-gear", label: "Coordinator", words: "settings" },
                { name: "fa-handshake", label: "Handshake", words: "greet welcome" },
                { name: "fa-hands-helping", label: "Helping hands", words: "support help" },
                { name: "fa-hand-holding-heart", label: "Care", words: "support" },
                { name: "fa-hand-holding-hand", label: "Holding hands", words: "assist" },
                { name: "fa-hands-holding-child", label: "Child care", words: "family" },
                { name: "fa-person-shelter", label: "Shelter", words: "" },
                { name: "fa-universal-access", label: "Accessibility", words: "accessible" },
                { name: "fa-ear-listen", label: "Hearing", words: "deaf" },
                { name: "fa-hands-asl-interpreting", label: "Sign language", words: "asl deaf interpreting" },
                { name: "fa-language", label: "Language", words: "translate" },
            ],
        },
        {
            group: "Safety and security",
            icons: [
                { name: "fa-shield-halved", label: "Shield", words: "security" },
                { name: "fa-shield", label: "Shield (plain)", words: "security" },
                { name: "fa-lock", label: "Lock", words: "security" },
                { name: "fa-eye", label: "Watch", words: "observe security" },
                { name: "fa-binoculars", label: "Binoculars", words: "watch lookout" },
                { name: "fa-video", label: "Camera", words: "cctv" },
                { name: "fa-bell", label: "Bell", words: "alert" },
                { name: "fa-bullhorn", label: "Bullhorn", words: "announce megaphone" },
                { name: "fa-walkie-talkie", label: "Radio", words: "walkie talkie" },
                { name: "fa-tower-broadcast", label: "Broadcast", words: "radio" },
                { name: "fa-kit-medical", label: "First aid kit", words: "medical" },
                { name: "fa-suitcase-medical", label: "Medical bag", words: "first aid" },
                { name: "fa-briefcase-medical", label: "Medical case", words: "first aid" },
                { name: "fa-truck-medical", label: "Ambulance", words: "emergency" },
                { name: "fa-heart-pulse", label: "Heartbeat", words: "medical" },
                { name: "fa-fire-extinguisher", label: "Fire extinguisher", words: "fire" },
                { name: "fa-fire", label: "Fire", words: "" },
                { name: "fa-helmet-safety", label: "Hard hat", words: "safety" },
                { name: "fa-vest", label: "Vest", words: "safety" },
                { name: "fa-person-falling", label: "Fall", words: "hazard" },
                { name: "fa-lightbulb", label: "Light bulb", words: "idea" },
            ],
        },
        {
            group: "Desk, counting and admin",
            icons: [
                { name: "fa-circle-info", label: "Information", words: "info desk" },
                { name: "fa-circle-question", label: "Question", words: "help" },
                { name: "fa-clipboard", label: "Clipboard", words: "" },
                { name: "fa-clipboard-list", label: "Clipboard list", words: "checklist" },
                { name: "fa-clipboard-check", label: "Clipboard check", words: "done" },
                { name: "fa-list-check", label: "Checklist", words: "tasks" },
                { name: "fa-calculator", label: "Calculator", words: "count" },
                { name: "fa-hashtag", label: "Number", words: "count" },
                { name: "fa-chart-simple", label: "Chart", words: "count stats" },
                { name: "fa-chart-line", label: "Line chart", words: "stats" },
                { name: "fa-table-list", label: "Table", words: "list" },
                { name: "fa-file-lines", label: "Document", words: "paper" },
                { name: "fa-folder-open", label: "Folder", words: "files" },
                { name: "fa-envelope", label: "Mail", words: "email letter" },
                { name: "fa-phone", label: "Phone", words: "call" },
                { name: "fa-mobile-screen", label: "Mobile", words: "phone" },
                { name: "fa-comments", label: "Chat", words: "messages" },
                { name: "fa-laptop", label: "Laptop", words: "computer" },
                { name: "fa-print", label: "Printer", words: "print" },
                { name: "fa-pen", label: "Pen", words: "write" },
                { name: "fa-calendar-days", label: "Calendar", words: "schedule" },
                { name: "fa-clock", label: "Clock", words: "time" },
                { name: "fa-stopwatch", label: "Stopwatch", words: "time" },
                { name: "fa-hourglass-half", label: "Hourglass", words: "wait time" },
                { name: "fa-box", label: "Box", words: "package supplies" },
                { name: "fa-boxes-stacked", label: "Supplies", words: "boxes stock" },
                { name: "fa-toolbox", label: "Toolbox", words: "tools" },
                { name: "fa-screwdriver-wrench", label: "Tools", words: "repair maintenance" },
                { name: "fa-gear", label: "Gear", words: "settings" },
                { name: "fa-magnifying-glass", label: "Search", words: "find lost" },
            ],
        },
        {
            group: "Places and things",
            icons: [
                { name: "fa-building", label: "Building", words: "venue" },
                { name: "fa-hotel", label: "Hotel", words: "lodging rooming" },
                { name: "fa-house", label: "House", words: "home" },
                { name: "fa-warehouse", label: "Warehouse", words: "storage" },
                { name: "fa-tent", label: "Tent", words: "outdoor" },
                { name: "fa-store", label: "Stand", words: "shop booth" },
                { name: "fa-restroom", label: "Restroom", words: "toilet" },
                { name: "fa-elevator", label: "Elevator", words: "lift" },
                { name: "fa-stairs", label: "Stairs", words: "steps" },
                { name: "fa-chair", label: "Chair", words: "seat seating" },
                { name: "fa-couch", label: "Couch", words: "seat lounge" },
                { name: "fa-utensils", label: "Food", words: "eat meal" },
                { name: "fa-mug-hot", label: "Coffee", words: "drink break" },
                { name: "fa-bottle-water", label: "Water bottle", words: "drink" },
                { name: "fa-faucet-drip", label: "Water", words: "tap" },
                { name: "fa-broom", label: "Broom", words: "cleaning" },
                { name: "fa-soap", label: "Soap", words: "cleaning" },
                { name: "fa-trash-can", label: "Trash", words: "garbage cleaning" },
                { name: "fa-recycle", label: "Recycle", words: "" },
                { name: "fa-leaf", label: "Leaf", words: "grounds garden" },
                { name: "fa-seedling", label: "Seedling", words: "garden" },
                { name: "fa-tree", label: "Tree", words: "grounds outdoor" },
                { name: "fa-snowflake", label: "Snow", words: "winter" },
                { name: "fa-umbrella", label: "Umbrella", words: "rain weather" },
                { name: "fa-sun", label: "Sun", words: "weather" },
                { name: "fa-music", label: "Music", words: "sound" },
                { name: "fa-microphone", label: "Microphone", words: "sound audio" },
                { name: "fa-volume-high", label: "Speaker", words: "sound audio" },
                { name: "fa-camera", label: "Camera", words: "photo" },
                { name: "fa-book", label: "Book", words: "literature" },
                { name: "fa-book-open", label: "Open book", words: "bible" },
                { name: "fa-gift", label: "Gift", words: "donation" },
                { name: "fa-hand-holding-dollar", label: "Contributions", words: "money donation" },
                { name: "fa-plug", label: "Plug", words: "power electric" },
                { name: "fa-bolt", label: "Bolt", words: "power electric" },
            ],
        },
        {
            group: "Shapes",
            icons: [
                { name: "fa-star", label: "Star", words: "" },
                { name: "fa-heart", label: "Heart", words: "" },
                { name: "fa-circle", label: "Circle", words: "dot" },
                { name: "fa-square", label: "Square", words: "" },
                { name: "fa-play", label: "Triangle", words: "" },
                { name: "fa-certificate", label: "Badge", words: "" },
                { name: "fa-crown", label: "Crown", words: "" },
                { name: "fa-bullseye", label: "Target", words: "" },
                { name: "fa-cube", label: "Cube", words: "" },
                { name: "fa-layer-group", label: "Layers", words: "crew" },
            ],
        },
    ];

    /** @type {Map<string, IconEntry>} */
    const BY_NAME = new Map();
    ICON_GROUPS.forEach((g) => g.icons.forEach((i) => BY_NAME.set(i.name, i)));

    /** Counter for unique element ids. */
    let _seq = 0;

    /**
     * Whether a value is an icon name the picker can show.
     *
     * @param {unknown} value
     * @returns {boolean}
     */
    function isIconName(value) {
        return typeof value === "string" && /^fa-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
    }

    /**
     * What an icon is called in the picker ("Hanging sign"), or the icon
     * name when it is not in the list.
     *
     * @param {string|null} name
     * @returns {string}
     */
    function labelFor(name) {
        if (!name) return "No icon";
        return BY_NAME.get(name)?.label || name.replace(/^fa-/, "").replace(/-/g, " ");
    }

    /**
     * Make an <i> for an icon.
     *
     * @param {string} name
     * @returns {HTMLElement}
     */
    function iconEl(name) {
        const i = document.createElement("i");
        i.className = "fa-solid " + name;
        i.setAttribute("aria-hidden", "true");
        return i;
    }

    /**
     * Mount a picker in a container: a button showing the current icon, and
     * a panel (hidden until the button is pressed) with search and the
     * grouped icons.
     *
     * @param {HTMLElement} container
     * @param {{ value?: string|null, label?: string,
     *           onChange?: (icon: string|null) => void }} [options]
     * @returns {{ getValue: () => string|null, setValue: (v: string|null) => void,
     *             close: () => void }}
     */
    function mount(container, options = {}) {
        const id = "iconPicker" + ++_seq;
        let value = isIconName(options.value) ? options.value : null;
        const label = options.label || "Icon";

        container.classList.add("icon-picker");
        container.innerHTML = "";

        // The button -----------------------------------------------------------
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-outline-secondary btn-sm icon-picker-btn";
        button.setAttribute("aria-expanded", "false");
        button.setAttribute("aria-controls", id + "Panel");
        const preview = document.createElement("span");
        preview.className = "icon-picker-preview";
        const name = document.createElement("span");
        name.className = "icon-picker-name";
        const caret = document.createElement("i");
        caret.className = "fa-solid fa-caret-down ms-1";
        caret.setAttribute("aria-hidden", "true");
        button.append(preview, name, caret);

        // The panel ------------------------------------------------------------
        const panel = document.createElement("div");
        panel.className = "icon-picker-panel d-none";
        panel.id = id + "Panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "Choose " + label.toLowerCase());

        const search = document.createElement("input");
        search.type = "search";
        search.className = "form-control form-control-sm icon-picker-search";
        search.placeholder = "Search icons (e.g. sign, car, help)";
        search.setAttribute("aria-label", "Search icons");

        const none = document.createElement("button");
        none.type = "button";
        none.className = "btn btn-link btn-sm icon-picker-none";
        none.textContent = "No icon";

        const top = document.createElement("div");
        top.className = "icon-picker-top";
        top.append(search, none);

        const list = document.createElement("div");
        list.className = "icon-picker-list";

        const empty = document.createElement("p");
        empty.className = "icon-picker-empty small text-muted d-none";
        empty.textContent = "No icons match.";

        /** @type {HTMLButtonElement[]} */
        const tiles = [];
        /** @type {Array<{ section: HTMLElement, tiles: HTMLButtonElement[] }>} */
        const sections = [];

        ICON_GROUPS.forEach((g) => {
            const section = document.createElement("section");
            section.className = "icon-picker-group";
            const h = document.createElement("h6");
            h.className = "icon-picker-group-title";
            h.textContent = g.group;
            const grid = document.createElement("div");
            grid.className = "icon-picker-grid";
            const groupTiles = [];
            g.icons.forEach((icon) => {
                const tile = document.createElement("button");
                tile.type = "button";
                tile.className = "icon-picker-tile";
                tile.dataset.icon = icon.name;
                tile.dataset.search = (icon.label + " " + (icon.words || "") + " " +
                    icon.name.replace(/^fa-/, "").replace(/-/g, " ") + " " + g.group).toLowerCase();
                tile.title = icon.label;
                tile.setAttribute("aria-label", icon.label);
                tile.appendChild(iconEl(icon.name));
                tile.addEventListener("click", () => choose(icon.name));
                grid.appendChild(tile);
                tiles.push(tile);
                groupTiles.push(tile);
            });
            section.append(h, grid);
            list.appendChild(section);
            sections.push({ section, tiles: groupTiles });
        });

        panel.append(top, list, empty);
        container.append(button, panel);

        /** Show the current value on the button and mark its tile. */
        function paint() {
            preview.innerHTML = "";
            if (value) preview.appendChild(iconEl(value));
            else preview.textContent = "—";
            name.textContent = labelFor(value);
            button.title = label + ": " + labelFor(value);
            tiles.forEach((t) => {
                const on = t.dataset.icon === value;
                t.classList.toggle("selected", on);
                t.setAttribute("aria-pressed", on ? "true" : "false");
            });
            none.classList.toggle("selected", !value);
        }

        /** Show only the tiles matching the search box. */
        function filter() {
            const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            let shown = 0;
            sections.forEach(({ section, tiles: groupTiles }) => {
                let inGroup = 0;
                groupTiles.forEach((t) => {
                    const match = words.every((w) => t.dataset.search.includes(w));
                    t.classList.toggle("d-none", !match);
                    if (match) inGroup++;
                });
                section.classList.toggle("d-none", inGroup === 0);
                shown += inGroup;
            });
            empty.classList.toggle("d-none", shown > 0);
        }

        /**
         * Pick an icon (or none), close the panel and tell the page.
         *
         * @param {string|null} icon
         */
        function choose(icon) {
            value = icon;
            paint();
            close();
            button.focus();
            if (typeof options.onChange === "function") options.onChange(value);
        }

        /** Open the panel and focus the search box. */
        function open() {
            panel.classList.remove("d-none");
            button.setAttribute("aria-expanded", "true");
            search.value = "";
            filter();
            search.focus();
            document.addEventListener("pointerdown", onOutside, true);
        }

        /** Close the panel. */
        function close() {
            panel.classList.add("d-none");
            button.setAttribute("aria-expanded", "false");
            document.removeEventListener("pointerdown", onOutside, true);
        }

        /**
         * Close when the pointer goes down outside the picker.
         *
         * @param {PointerEvent} e
         */
        function onOutside(e) {
            if (!container.contains(/** @type {Node} */ (e.target))) close();
        }

        button.addEventListener("click", () => {
            if (panel.classList.contains("d-none")) open();
            else close();
        });
        none.addEventListener("click", () => choose(null));
        search.addEventListener("input", filter);
        panel.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                // Close the panel only, not the modal around it.
                e.stopPropagation();
                close();
                button.focus();
            } else if (e.key === "Enter" && e.target === search) {
                e.preventDefault();
                const first = tiles.find((t) => !t.classList.contains("d-none"));
                if (first) choose(first.dataset.icon || null);
            }
        });

        paint();

        return {
            getValue: () => value,
            setValue: (v) => {
                value = isIconName(v) ? v : null;
                paint();
            },
            close,
        };
    }

    window.IconPicker = { mount, labelFor, isIconName, ICON_GROUPS };
})();
