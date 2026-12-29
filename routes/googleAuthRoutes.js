/**
 * @file routes/googleAuthRoutes.js
 * @description Sign in with Google (3.25.0).
 *
 *   GET  /auth/google              sign in (?for=signup from the sign-up page)
 *   GET  /auth/google/connect      My Account: connect a Google account
 *   GET  /auth/google/link/:hash   set-password page: use Google instead
 *   GET  /auth/google/callback     back from Google
 *   GET  /auth/google/no-account   no account here uses that address
 *   POST /auth/google/sign-up      start a registration with it
 *   POST /auth/google/disconnect   My Account
 *   POST /auth/google/password-off My Account
 *
 * After the first time people are matched by Google's account ID, never by
 * email. The first time, an email address that matches an account is enough
 * only when Google runs that address (Gmail, Google Workspace); for any other
 * address a link is emailed first.
 *
 * Mounted by loginRouter() (routes/accountRoutes.js), whose session code it
 * uses, so a Google sign-in and a password sign-in give the same access.
 */

import express from "express";
import { publicRoute, signedInRoute } from "../middleware/publicRoute.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import {
    isGoogleSignInOn,
    googleBaseUrl,
    startGoogleFlow,
    isFlowValid,
    fetchGoogleIdentity,
    FLOW_MAX_AGE_MS,
} from "../lib/googleAuth.js";
import {
    findPersonByGoogleSub,
    findPersonByEmail,
    findPersonById,
    getGoogleConnection,
    connectGoogleAccount,
    touchGoogleAccount,
    disconnectGoogleAccount,
    turnOffPassword,
} from "../lib/googleAccounts.js";
import {
    findVolunteerByResetHash,
    clearPendingReset,
    insertDraftEmailPass,
} from "../lib/dbSync.js";
import {
    requireEmailedLink,
    emailSignInNotice,
    emailSetPasswordLink,
    sendPhoneConsentMessage,
} from "../lib/accountMessages.js";
import { withScope } from "../lib/sql.js";
import { makeUnusablePassword } from "../lib/passwordVer.js";

/** What someone picked before signing up that a new session must keep. */
const SIGN_UP_KEYS = Object.freeze(["joinDepartmentId", "joinDepartmentName", "departmentAsked"]);

/** Where My Account shows Google sign-in. */
const MY_ACCOUNT = "/my-account";

/**
 * @param {{
 *   csrfProtection: import("csurf").RequestHandler,
 *   requireAuth: import("express").RequestHandler,
 *   establishSession: (req: import("express").Request, user: any) => Promise<void>,
 *   renderAccountDisabled: (req: import("express").Request, res: import("express").Response) => void,
 *   logError?: (...args: any[]) => void,
 *   accountSenders: import("../lib/accountMessages.js").AccountSenders,
 * }} deps
 * @returns {import("express").Router}
 */
export function googleAuthRouter({
    csrfProtection,
    requireAuth,
    establishSession,
    renderAccountDisabled,
    logError = console.error,
    accountSenders,
}) {
    const router = express.Router();

    /** Trips to Google from one IP address (a whole hall can share one). */
    const tripsByIp = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 200 });

    // ── Helpers ──────────────────────────────────────────────────────────

    /**
     * Every route here answers 404 while Google sign-in is off.
     *
     * @param {import("express").Request} _req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     * @returns {void}
     */
    function requireGoogle(_req, res, next) {
        if (isGoogleSignInOn()) return next();
        res.errorPage(404, "Google sign-in isn't available.");
    }

    /**
     * Show the sign-in page with a message.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {number} status
     * @param {string} error
     * @returns {void}
     */
    function renderSignIn(req, res, status, error) {
        res.status(status).render("authentication_and_accounts/login", {
            csrfToken: req.csrfToken(),
            error,
            email: "",
            loginSuccess: false,
        });
    }

    /**
     * Where someone was when they left for Google.
     *
     * @param {import("../lib/googleAuth.js").GoogleFlow|null|undefined} flow
     * @returns {string}
     */
    function startPage(flow) {
        if (flow?.intent === "connect") return MY_ACCOUNT;
        if (flow?.intent === "link") return `/reset-password/${encodeURIComponent(flow.hash || "")}`;
        return flow?.intent === "signup" ? "/email-pass" : "/login";
    }

    /**
     * Send the browser to Google. The cookie must be on the address Google
     * returns to, so someone on another address of the site (www.) is first
     * moved to that one.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAuth.js").GoogleFlow['intent']} intent
     * @param {{ userId?: number, hash?: string }} [extra]
     * @returns {void}
     */
    function leaveForGoogle(req, res, intent, extra) {
        const base = googleBaseUrl();
        if (req.hostname !== new URL(base).hostname) {
            res.redirect(`${base}${req.originalUrl.startsWith("/") ? req.originalUrl : "/login"}`);
            return;
        }
        const limit = tripsByIp.hit(req.ip || "unknown");
        if (limit.limited) {
            res.set("Retry-After", String(limit.retryAfterSeconds));
            res.errorPage(429, "Too many sign-in attempts. Please wait a few minutes and try again.");
            return;
        }
        const { flow, url } = startGoogleFlow(intent, extra);
        req.session.googleFlow = flow;
        req.session.googlePending = null;
        req.session.save((err) => {
            if (err) {
                logError("[google] session save:", err);
                res.errorPage(500, "Could not start Google sign-in. Please try again.");
                return;
            }
            res.redirect(url);
        });
    }

    /**
     * Swap the session for a new one at sign-in, so a session ID from before
     * can't be used afterwards.
     *
     * @param {import("express").Request} req
     * @param {readonly string[]} [keep]  Session keys to carry over.
     * @returns {Promise<void>}
     */
    function renewSession(req, keep = []) {
        const kept = Object.fromEntries(keep.map((key) => [key, req.session[key]]));
        return new Promise((resolve, reject) => {
            req.session.regenerate((err) => {
                if (err) return reject(err);
                for (const [key, value] of Object.entries(kept)) {
                    if (value !== undefined) req.session[key] = value;
                }
                resolve();
            });
        });
    }

    /**
     * Sign someone in as a password would, then go where they belong.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAccounts.js").SignInPerson} person
     * @returns {Promise<void>}
     */
    async function signIn(req, res, person) {
        await renewSession(req);
        await establishSession(req, person);
        // As POST /login: a counting page asks for its location again.
        req.session.forceCountsSelection = true;
        // The sign-in page shows "signed in" and goes home; an unfinished
        // registration carries on where it stopped.
        res.redirect(person.registration_status === "draft" ? "/continue-registration/auto" : "/login");
    }

    /**
     * Connect a Google account to someone who has just proved who they are,
     * and tell them by email. Someone with no password yet gets a full
     * account, as setting a password would give them.
     *
     * @param {import("express").Request} req
     * @param {import("../lib/googleAccounts.js").SignInPerson} person
     * @param {import("../lib/googleAuth.js").GoogleIdentity} identity
     * @returns {Promise<'connected'|'already'|'taken'|'other'>}
     */
    async function connect(req, person, identity) {
        const outcome = await connectGoogleAccount(person.id, identity);
        if (outcome !== "connected") return outcome;

        const departmentId = req.departmentId ?? null;
        if (!person.hasPassword || person.accountType !== "registered") {
            await turnOffPassword(person.id, person.email);
            // This year's phone-sharing message, as when a first password is set.
            sendPhoneConsentMessage({
                volunteerId: person.id,
                departmentId,
                trigger: "upgrade",
                senders: accountSenders,
            }).catch((err) => logError("[google] consent message:", err));
        }
        emailSignInNotice({
            volunteer: person,
            departmentId,
            key: "account.google_connected",
            googleEmail: identity.email || null,
            senders: accountSenders,
        }).catch((err) => logError("[google] connected notice:", err));
        return outcome;
    }

    /**
     * Start a registration for a Google address nobody here uses.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAuth.js").GoogleIdentity} identity
     * @returns {Promise<void>}
     */
    async function signUp(req, res, identity) {
        // Someone may have registered it since the page was shown.
        const [byEmail, bySub] = await Promise.all([
            findPersonByEmail(identity.email),
            findPersonByGoogleSub(identity.sub),
        ]);
        if (byEmail || bySub) {
            renderSignIn(req, res, 409, "That Google account's address is already registered. Please sign in.");
            return;
        }
        const row = await insertDraftEmailPass(identity.email, makeUnusablePassword());
        if (!row) throw new Error("No registration was made.");
        await turnOffPassword(row.id, identity.email);
        const outcome = await connectGoogleAccount(row.id, identity);
        if (outcome !== "connected") throw new Error(`New registration not connected: ${outcome}.`);

        await renewSession(req, SIGN_UP_KEYS);
        req.session.userId = row.id;
        req.session.registrationId = row.registration_id;
        req.session.formCache = { email: identity.email };
        res.redirect("/volunteerIn");
    }

    // ── Leaving for Google ───────────────────────────────────────────────

    router.get("/auth/google", publicRoute("Google sign-in"), requireGoogle, (req, res) => {
        // Already signed in (someone part-way through signing up isn't).
        if (req.session.userId && !req.session.registrationId) return res.redirect("/");
        return leaveForGoogle(req, res, req.query.for === "signup" ? "signup" : "signin");
    });

    router.get(
        "/auth/google/connect",
        requireGoogle,
        requireAuth,
        requirePermission("self.editProfile"),
        (req, res) => leaveForGoogle(req, res, "connect", { userId: req.session.userId }),
    );

    router.get("/auth/google/link/:hash", publicRoute("set-password link with Google (hash checked in handler)"), requireGoogle, async (req, res) => {
        try {
            const volunteer = await withScope("system", () => findVolunteerByResetHash(req.params.hash));
            // The set-password page says the link no longer works.
            if (!volunteer) return res.redirect(`/reset-password/${encodeURIComponent(req.params.hash)}`);
            return leaveForGoogle(req, res, "link", { hash: req.params.hash });
        } catch (err) {
            logError("[GET /auth/google/link/:hash]", err);
            return res.errorPage(500, "Server error.");
        }
    });

    // ── Coming back ──────────────────────────────────────────────────────

    /**
     * My Account → Connect Google.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAuth.js").GoogleFlow} flow
     * @param {import("../lib/googleAuth.js").GoogleIdentity} identity
     * @returns {Promise<void>}
     */
    async function finishConnect(req, res, flow, identity) {
        // Signed out, or someone else signed in, while they were at Google.
        if (!req.session.userId || Number(req.session.userId) !== flow.userId) return res.redirect("/login");
        const person = await findPersonById(flow.userId);
        if (!person) return res.redirect("/login");
        const outcome = await connect(req, person, identity);
        return res.redirect(`${MY_ACCOUNT}?google=${outcome}`);
    }

    /**
     * A set-password link → Use Google instead. The link has proved who they
     * are, so any Google account will do.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAuth.js").GoogleFlow} flow
     * @param {import("../lib/googleAuth.js").GoogleIdentity} identity
     * @returns {Promise<void>}
     */
    async function finishLink(req, res, flow, identity) {
        const volunteer = await withScope("system", () => findVolunteerByResetHash(flow.hash));
        if (!volunteer) return res.redirect(startPage(flow));
        const person = await findPersonById(volunteer.id);
        if (!person) return res.redirect("/login");
        if (person.account_status === "compromised") return renderAccountDisabled(req, res);

        const outcome = await connect(req, person, identity);
        if (outcome === "taken") {
            return renderSignIn(req, res, 409, "That Google account already signs in to a different account here. Open your link again and choose another one.");
        }
        if (outcome === "other") {
            return renderSignIn(req, res, 409, "Your account is connected to a different Google account. Sign in with that one, or set a password with your link.");
        }
        await withScope("system", () => clearPendingReset(person.id));
        return signIn(req, res, person);
    }

    /**
     * The sign-in and sign-up buttons.
     *
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("../lib/googleAuth.js").GoogleFlow} flow
     * @param {import("../lib/googleAuth.js").GoogleIdentity} identity
     * @returns {Promise<void>}
     */
    async function finishSignIn(req, res, flow, identity) {
        const known = await findPersonByGoogleSub(identity.sub);
        if (known) {
            if (known.account_status === "compromised") return renderAccountDisabled(req, res);
            if (known.registration_status === "deleted") {
                return renderSignIn(req, res, 403, "This account can't be used. Please contact your overseer.");
            }
            await touchGoogleAccount(known.id, identity.email);
            return signIn(req, res, known);
        }

        if (!identity.emailVerified) {
            return renderSignIn(req, res, 403, "Google hasn't confirmed that account's email address. Please sign in with your password.");
        }

        const match = await findPersonByEmail(identity.email);
        if (!match) {
            if (flow.intent === "signup") return signUp(req, res, identity);
            req.session.googlePending = { ...identity, at: Date.now() };
            return res.redirect("/auth/google/no-account");
        }

        if (match.account_status === "compromised") return renderAccountDisabled(req, res);
        if (match.registration_status === "deleted") {
            return renderSignIn(req, res, 403, "This account can't be used. Please contact your overseer.");
        }
        if (match.googleSub) {
            return renderSignIn(req, res, 409, "Your account is connected to a different Google account. Sign in with that one or your password.");
        }

        // Google only vouches for addresses it runs. Any other may have
        // changed hands since Google checked it, so the address is asked.
        if (!identity.authoritative) {
            const result = await requireEmailedLink(req, {
                volunteer: match,
                pageKey: "account.google_link_sent",
                key: "account.google_connect",
                senders: accountSenders,
            });
            return res.status(result.status).render("authentication_and_accounts/accountLinkSent", {
                sent: result.sent,
                message: result.message,
            });
        }

        const outcome = await connect(req, match, identity);
        if (outcome === "taken" || outcome === "other") {
            return renderSignIn(req, res, 409, "That Google account couldn't be connected. Please sign in with your password.");
        }
        return signIn(req, res, match);
    }

    router.get("/auth/google/callback", publicRoute("Google sign-in return (state checked in handler)"), requireGoogle, csrfProtection, async (req, res) => {
        /** @type {import("../lib/googleAuth.js").GoogleFlow|null} */
        const flow = req.session.googleFlow || null;
        // Good for one return only, whatever happens next.
        req.session.googleFlow = null;

        if (!flow || !isFlowValid(flow, req.query.state)) {
            return renderSignIn(req, res, 400, "That Google sign-in took too long or was already used. Please try again.");
        }
        // Cancelled at Google.
        if (req.query.error || typeof req.query.code !== "string" || !req.query.code) {
            return res.redirect(startPage(flow));
        }

        try {
            const identity = await fetchGoogleIdentity(req.query.code, flow);
            if (flow.intent === "connect") return await finishConnect(req, res, flow, identity);
            if (flow.intent === "link") return await finishLink(req, res, flow, identity);
            return await finishSignIn(req, res, flow, identity);
        } catch (err) {
            logError("[GET /auth/google/callback]", err);
            if (flow.intent === "connect") return res.redirect(`${MY_ACCOUNT}?google=failed`);
            return renderSignIn(req, res, 502, "Google sign-in didn't work this time. Please try again, or use your password.");
        }
    });

    // ── No account with that address ─────────────────────────────────────

    /**
     * The Google identity waiting for an answer, while it is fresh.
     *
     * @param {import("express").Request} req
     * @returns {import("../lib/googleAuth.js").GoogleIdentity|null}
     */
    function pendingIdentity(req) {
        const pending = req.session.googlePending;
        return pending && Date.now() - pending.at <= FLOW_MAX_AGE_MS ? pending : null;
    }

    router.get("/auth/google/no-account", publicRoute("Google sign-in: no account yet"), requireGoogle, csrfProtection, (req, res) => {
        const pending = pendingIdentity(req);
        if (!pending) return res.redirect("/login");
        return res.render("authentication_and_accounts/googleNoAccount", {
            csrfToken: req.csrfToken(),
            googleEmail: pending.email,
        });
    });

    router.post("/auth/google/sign-up", publicRoute("Google sign-up (identity from the session)"), requireGoogle, csrfProtection, async (req, res) => {
        const pending = pendingIdentity(req);
        req.session.googlePending = null;
        if (!pending) return res.redirect("/email-pass");
        try {
            return await signUp(req, res, pending);
        } catch (err) {
            logError("[POST /auth/google/sign-up]", err);
            return renderSignIn(req, res, 500, "We couldn't start your registration. Please try again.");
        }
    });

    // ── My Account ───────────────────────────────────────────────────────

    router.post(
        "/auth/google/disconnect",
        requireGoogle,
        requireAuth,
        requirePermission("self.editProfile"),
        csrfProtection,
        async (req, res) => {
            try {
                const person = await findPersonById(Number(req.session.userId));
                if (!person || !(await disconnectGoogleAccount(person.id))) {
                    return res.redirect(MY_ACCOUNT);
                }
                // Their password may be off, so the notice brings a link.
                const sent = await withScope("system", () => emailSetPasswordLink({
                    volunteer: person,
                    departmentId: req.departmentId ?? null,
                    key: "account.google_disconnected",
                    senders: accountSenders,
                }));
                return res.redirect(`${MY_ACCOUNT}?google=${sent ? "disconnected" : "disconnected-no-email"}`);
            } catch (err) {
                logError("[POST /auth/google/disconnect]", err);
                return res.redirect(`${MY_ACCOUNT}?google=failed`);
            }
        },
    );

    router.post(
        "/auth/google/password-off",
        requireGoogle,
        requireAuth,
        requirePermission("self.editProfile"),
        csrfProtection,
        async (req, res) => {
            try {
                const person = await findPersonById(Number(req.session.userId));
                const google = person && await getGoogleConnection(person.id);
                // Never leave someone with no way in.
                if (!google) return res.redirect(MY_ACCOUNT);
                await turnOffPassword(person.id, req.session.userEmail || "self-service");
                emailSignInNotice({
                    volunteer: person,
                    departmentId: req.departmentId ?? null,
                    key: "account.google_password_off",
                    googleEmail: google.email,
                    senders: accountSenders,
                }).catch((err) => logError("[google] password-off notice:", err));
                return res.redirect(`${MY_ACCOUNT}?google=password-off`);
            } catch (err) {
                logError("[POST /auth/google/password-off]", err);
                return res.redirect(`${MY_ACCOUNT}?google=failed`);
            }
        },
    );

    return router;
}
