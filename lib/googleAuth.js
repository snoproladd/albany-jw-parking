/**
 * @file lib/googleAuth.js
 * @description Sign in with Google (3.25.0): the parts that talk to Google.
 *
 * Plain redirects (OpenID Connect authorization code flow with PKCE, state
 * and nonce), so no Google script runs on the site and the security policy
 * stays as it is. Only the person's Google ID and email address are asked
 * for, and no Google access key is kept.
 *
 * On when GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are both set;
 * without them every Google button disappears and the routes answer 404.
 *
 * The ID token comes straight from Google over HTTPS in answer to our own
 * request, so its claims are checked here and its signature isn't (OpenID
 * Connect Core 3.1.3.7, point 6). Never accept an ID token from a browser.
 */

import crypto from "crypto";
import { isLive } from "./outbound.js";
import { publicSiteBaseUrl } from "./messaging.js";
import { getRequestContext } from "./sql.js";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

/** How long someone has between leaving for Google and coming back. */
export const FLOW_MAX_AGE_MS = 10 * 60 * 1000;

/** Allowed difference between this computer's clock and Google's. */
const CLOCK_SKEW_SECONDS = 300;

/**
 * @typedef {object} GoogleIdentity
 * @property {string} sub            Google's permanent ID for the account.
 * @property {string} email          In lower case.
 * @property {boolean} emailVerified Google has checked the address at some time.
 * @property {boolean} authoritative Google runs the address itself (Gmail or
 *           Google Workspace), so it is surely still this person's.
 */

/**
 * @typedef {object} GoogleFlow
 * @property {string} state
 * @property {string} nonce
 * @property {string} verifier
 * @property {'signin'|'signup'|'connect'|'link'} intent
 * @property {number} startedAt
 * @property {number} [userId]  connect: who asked.
 * @property {string} [hash]    link: the set-password link's hash.
 */

/**
 * Whether both Google settings are there.
 *
 * @returns {boolean}
 */
export function isGoogleConfigured() {
    return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

/**
 * Whether this request may offer Google sign-in: configured, and not the
 * demo site.
 *
 * @returns {boolean}
 */
export function isGoogleSignInOn() {
    return isGoogleConfigured() && getRequestContext()?.isDemo !== true;
}

/**
 * The site address Google returns people to. Fixed by the settings, never
 * taken from the request. A development copy always uses localhost, because
 * Google only returns to addresses registered with it.
 *
 * @returns {string} With no trailing slash.
 */
export function googleBaseUrl() {
    return isLive() ? publicSiteBaseUrl() : `http://localhost:${process.env.PORT || 3000}`;
}

/**
 * The return address, exactly as registered in Google Cloud.
 *
 * @returns {string}
 */
export function googleRedirectUri() {
    return `${googleBaseUrl()}/auth/google/callback`;
}

/**
 * One line for the startup log.
 *
 * @returns {string}
 */
export function describeGoogleSignIn() {
    return isGoogleConfigured()
        ? `Google sign-in: ON - returns to ${googleRedirectUri()}`
        : "Google sign-in: OFF - GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET not set";
}

/**
 * Start a trip to Google: what to keep in the session, and where to send
 * the browser.
 *
 * @param {GoogleFlow['intent']} intent
 * @param {{ userId?: number, hash?: string }} [extra]
 * @returns {{ flow: GoogleFlow, url: string }}
 */
export function startGoogleFlow(intent, extra = {}) {
    /** @type {GoogleFlow} */
    const flow = {
        state: crypto.randomBytes(32).toString("base64url"),
        nonce: crypto.randomBytes(32).toString("base64url"),
        verifier: crypto.randomBytes(48).toString("base64url"),
        intent,
        startedAt: Date.now(),
        ...extra,
    };
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
        client_id: process.env.GOOGLE_OAUTH_CLIENT_ID || "",
        redirect_uri: googleRedirectUri(),
        response_type: "code",
        scope: "openid email",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: crypto.createHash("sha256").update(flow.verifier).digest("base64url"),
        code_challenge_method: "S256",
        // Families share phones and computers: always ask which account.
        prompt: "select_account",
    }).toString();
    return { flow, url: url.toString() };
}

/**
 * Whether a return from Google belongs to the trip this session started.
 *
 * @param {GoogleFlow|null|undefined} flow
 * @param {unknown} state  The state Google sent back.
 * @returns {boolean}
 */
export function isFlowValid(flow, state) {
    if (!flow?.state || typeof state !== "string") return false;
    if (Date.now() - flow.startedAt > FLOW_MAX_AGE_MS) return false;
    const a = Buffer.from(flow.state);
    const b = Buffer.from(state);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Check an ID token's claims and read who it is about.
 *
 * @param {string} idToken
 * @param {string} nonce  The nonce this trip started with.
 * @returns {GoogleIdentity}
 * @throws {Error} When any claim is not what it must be.
 */
export function readIdToken(idToken, nonce) {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) throw new Error("Google sent no usable ID token.");
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const now = Math.floor(Date.now() / 1000);

    if (!ISSUERS.has(claims.iss)) throw new Error("ID token: wrong issuer.");
    if (claims.aud !== process.env.GOOGLE_OAUTH_CLIENT_ID) throw new Error("ID token: made for another app.");
    if (!(Number(claims.exp) > now - CLOCK_SKEW_SECONDS)) throw new Error("ID token: expired.");
    if (!nonce || claims.nonce !== nonce) throw new Error("ID token: wrong nonce.");
    if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) {
        throw new Error("ID token: no account ID.");
    }

    const email = String(claims.email || "").trim().toLowerCase();
    const emailVerified = Boolean(email) && (claims.email_verified === true || claims.email_verified === "true");
    return {
        sub: claims.sub,
        email,
        emailVerified,
        authoritative: emailVerified && (email.endsWith("@gmail.com") || Boolean(claims.hd)),
    };
}

/**
 * Swap the code Google sent back for the person's identity.
 *
 * @param {string} code
 * @param {GoogleFlow} flow
 * @returns {Promise<GoogleIdentity>}
 * @throws {Error} When Google refuses, doesn't answer, or the token is wrong.
 */
export async function fetchGoogleIdentity(code, flow) {
    const response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: process.env.GOOGLE_OAUTH_CLIENT_ID || "",
            client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || "",
            redirect_uri: googleRedirectUri(),
            code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        // error is a short code such as invalid_client; never log the rest.
        throw new Error(`Google refused the code (${response.status} ${String(data.error || "").slice(0, 60)}).`);
    }
    return readIdToken(data.id_token, flow.nonce);
}
