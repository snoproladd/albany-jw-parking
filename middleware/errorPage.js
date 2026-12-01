/**
 * @file middleware/errorPage.js
 * @description Styled error responses (3.1.1, TODO #17).
 *
 * Adds `res.errorPage(status, message, options)` to every request. Routes use
 * it instead of `res.status(n).send("…")`, so a person who hits an error sees
 * a page in the site's style (views/errors/error.ejs, like the 403 page) with
 * the route's own message, while API / AJAX callers still get JSON:
 *
 *     return res.errorPage(500, "Server error");
 *     return res.errorPage(404, "Photo not found.");
 *     return res.errorPage(403, msg, { title: "Session expired", icon: "fa-clock-rotate-left" });
 *
 * JSON is sent when wantsJson(req) is true (the same test the global error
 * handler in index.js uses): `{ success: false, error: message }`.
 * If the page can't be rendered (e.g. an error before the locals it needs are
 * set), the message is sent as plain text, as before.
 */

/**
 * Title and Font Awesome icon shown for each status when the caller gives none.
 *
 * @type {Record<number, { title: string, icon: string }>}
 */
const STATUS_DEFAULTS = {
    400: { title: "Something's not right", icon: "fa-circle-exclamation" },
    403: { title: "Access denied", icon: "fa-lock" },
    404: { title: "Not found", icon: "fa-signs-post" },
    405: { title: "Not allowed", icon: "fa-ban" },
    500: { title: "Something went wrong", icon: "fa-triangle-exclamation" },
};

/**
 * Whether a request is an AJAX / JSON API call rather than a full-page
 * navigation, so errors go back as JSON instead of an HTML page.
 *
 * @param {import("express").Request} req
 * @returns {boolean}
 */
export function wantsJson(req) {
    return (
        !!req.is("application/json") ||
        req.path.startsWith("/api/") ||
        !!req.xhr ||
        req.accepts(["html", "json"]) === "json"
    );
}

/**
 * Express middleware: attach `res.errorPage()` to the response.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 * @returns {void}
 */
export function errorPageMiddleware(req, res, next) {
    /**
     * Send an error as a styled page (or JSON for API callers).
     *
     * @param {number} status HTTP status code.
     * @param {string} [message] What went wrong, in plain words.
     * @param {{ title?: string, icon?: string }} [options] Override the
     *        default title / Font Awesome icon (e.g. "fa-clock-rotate-left").
     * @returns {void}
     */
    res.errorPage = (status, message = "", options = {}) => {
        if (res.headersSent) return;
        const code = Number(status) || 500;
        const defaults = STATUS_DEFAULTS[code] || STATUS_DEFAULTS[code >= 500 ? 500 : 400];
        const text = String(message || "");

        res.status(code);
        if (wantsJson(req)) {
            res.json({ success: false, error: text || defaults.title });
            return;
        }

        res.render(
            "errors/error",
            {
                status: code,
                title: options.title || defaults.title,
                icon: options.icon || defaults.icon,
                message: text,
            },
            (err, html) => {
                if (err) {
                    console.error("[errorPage] could not render the error page:", err.message);
                    res.type("text/plain").send(text || defaults.title);
                    return;
                }
                res.send(html);
            },
        );
    };
    next();
}
