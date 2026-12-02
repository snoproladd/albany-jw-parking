/**
 * @file crewMessages.js
 * @description Crew Messages page (3.10.0): opens the chosen crew when the
 * crew list changes, and mounts the message editor
 * (/js/customMessagesEditor.js) with the page's JSON data block.
 */
(function () {
    "use strict";

    /**
     * Set up the crew picker and the editor.
     */
    function init() {
        const select = /** @type {HTMLSelectElement|null} */ (document.getElementById("cmCrew"));
        select?.addEventListener("change", () => {
            /** @type {HTMLFormElement|null} */ (document.getElementById("cmCrewForm"))?.submit();
        });

        const editor = window.CustomMessagesEditor;
        const container = document.getElementById("cmEditor");
        if (!editor || !container) return;
        editor.mount(container, editor.readData("custom-messages-data"));
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
