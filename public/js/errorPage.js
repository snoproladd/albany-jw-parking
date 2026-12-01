/**
 * @file public/js/errorPage.js
 * @description Error pages (views/errors/error.ejs, 3.1.1): show the
 * "Go Back" button when the browser has a page to go back to, and go back
 * when it's clicked. Without JavaScript the button stays hidden.
 */

(() => {
    "use strict";

    const back = document.getElementById("errorBackBtn");
    if (!back) return;

    // A page reached from elsewhere on the site (or any earlier history entry).
    const canGoBack = window.history.length > 1 || document.referrer !== "";
    if (!canGoBack) return;

    back.hidden = false;
    back.addEventListener("click", () => {
        window.history.back();
    });
})();
