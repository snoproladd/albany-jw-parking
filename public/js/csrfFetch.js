/**
 * @file public/js/csrfFetch.js
 * @description CSRF token for the page's own writes (3.19.0).
 *
 * Loaded on every page by views/partials/header.ejs, before the page's
 * scripts (deferred scripts run in document order). index.js gives every
 * GET a token; the header puts it on #appCsrf[data-csrf-token]. Pages that
 * still render their own <meta name="csrf-token"> work the same way.
 *
 * Wraps window.fetch: a same-origin POST / PUT / PATCH / DELETE that has no
 * CSRF header yet gets X-CSRF-Token. Requests that already send one
 * (CSRF-Token or X-CSRF-Token) and every GET are passed through untouched.
 * Works with public/js/pastYearLock.js in either load order (each wraps
 * whatever fetch it finds).
 *
 * Also exposes window.getCsrfToken() for requests fetch can't make, such as
 * navigator.sendBeacon (public/js/counts.js puts the token in the body).
 */

(() => {
    "use strict";

    /** Methods that change data and need the token. */
    const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

    /** Header names csurf reads (lower case; Headers.has ignores case). */
    const TOKEN_HEADERS = ["x-csrf-token", "csrf-token", "x-xsrf-token", "xsrf-token"];

    /**
     * The page's CSRF token: the shared header's, else the page's own meta tag.
     *
     * @returns {string} The token, or "" when the page has none.
     */
    function getCsrfToken() {
        const fromHeader = document.getElementById("appCsrf")?.dataset.csrfToken;
        if (fromHeader) return fromHeader;
        return document.querySelector('meta[name="csrf-token"]')?.getAttribute("content") || "";
    }

    /**
     * Whether a request URL points at this site.
     *
     * @param {string} url
     * @returns {boolean}
     */
    function isSameOrigin(url) {
        try {
            return new URL(url, window.location.href).origin === window.location.origin;
        } catch {
            return false;
        }
    }

    window.getCsrfToken = getCsrfToken;

    const innerFetch = window.fetch.bind(window);

    /**
     * fetch() that adds the CSRF header to same-origin writes.
     *
     * @param {RequestInfo|URL} input
     * @param {RequestInit} [init]
     * @returns {Promise<Response>}
     */
    window.fetch = (input, init) => {
        const isRequest = typeof Request !== "undefined" && input instanceof Request;
        const url = isRequest ? input.url : String(input);
        const method = String(init?.method || (isRequest ? input.method : "GET")).toUpperCase();

        if (!WRITE_METHODS.has(method) || !isSameOrigin(url)) return innerFetch(input, init);

        const headers = new Headers(init?.headers || (isRequest ? input.headers : undefined));
        if (TOKEN_HEADERS.some((h) => headers.has(h))) return innerFetch(input, init);

        const token = getCsrfToken();
        if (!token) return innerFetch(input, init);

        headers.set("X-CSRF-Token", token);
        return innerFetch(input, { ...init, headers });
    };
})();
