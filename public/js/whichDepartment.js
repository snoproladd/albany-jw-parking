/**
 * @file whichDepartment.js
 * @description "Which department invited you?" (3.15.0,
 * views/registration/whichDepartment.ejs): a department must be chosen
 * before the form is sent. The server checks it too.
 */
(() => {
    "use strict";

    const form = /** @type {HTMLFormElement|null} */ (document.getElementById("whichDepartmentForm"));
    const error = document.getElementById("whichDepartmentError");
    if (!form) return;

    /**
     * Whether one of the department choices is ticked.
     *
     * @returns {boolean}
     */
    function hasChoice() {
        return !!form.querySelector('input[name="departmentId"]:checked');
    }

    form.addEventListener("submit", (event) => {
        if (hasChoice()) return;
        event.preventDefault();
        error?.classList.remove("d-none");
    });

    form.addEventListener("change", () => {
        if (hasChoice()) error?.classList.add("d-none");
    });
})();
