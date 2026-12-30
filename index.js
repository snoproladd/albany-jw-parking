// index.js - Main Server
// =========================

import http from "http";
import express from "express";
import path, { dirname } from "path";
import helmet from "helmet";
import { fileURLToPath } from "url";
import crypto from "crypto";
import cookieParser from "cookie-parser";
import compression from "compression";
import session from "express-session";
import csurf from "csurf";
import { RedisStore } from "connect-redis";
import { createClient } from "redis";

import { createRequire } from "module";
import { getConfig, getSqlPool } from "./src/config/azureConfig.js";
import {
    touchSqlActivity,
    runAsSystem,
    runAsDepartment,
    withScope,
    DEFAULT_DEPARTMENT_ID,
} from "./lib/sql.js";
import {
    answerWindow,
    parseAnswerConfig,
    answerLabel,
    formatDay,
    isOfferedAnswer,
    recordAnswer,
} from "./lib/rsvp.js";
import { sendPhoneConsentMessage, createFinishAccountPath, departmentMessageText } from "./lib/accountMessages.js";
import { demoContextMiddleware } from "./middleware/demoContext.js";
import { oneAddress } from "./middleware/oneAddress.js";
import { resolveDepartmentMiddleware } from "./middleware/resolveDepartment.js";
import { permissionStampMiddleware } from "./middleware/permissionStamp.js";
import { isCountingAccount as isCountingAccountSession, expireGrants } from "./lib/positions.js";
import { requirePermission } from "./middleware/requirePermission.js";
import { publicRoute, signedInRoute } from "./middleware/publicRoute.js";
import { INCOMPATIBILITIES } from "./src/config/privilegeRules.js";

const require = createRequire(import.meta.url);
const { version: APP_VERSION } = require("./package.json");

// Routers
import { createRegistrationRouter } from "./routes/registrationRoutes.js";
import apiRoutes from "./routes/apiRoutes.js";
import { loginRouter } from "./routes/accountRoutes.js";
import upgradeRoutes from "./routes/upgradeRoutes.js";

// Database helpers
import * as db from "./lib/dbSync.js";
import { getDashboardWeather } from "./lib/weather.js";

import { oversightRouter } from "./routes/oversightRoutes.js";
import { noteAnalysisRouter } from "./routes/noteAnalysisRoutes.js";
import { blackoutRouter } from "./routes/blackoutRoutes.js";
import { smsWebhookRouter } from "./routes/smsWebhookRoute.js";
import { sitemapRouter }   from "./routes/sitemapRoutes.js";
import { mapsRouter } from "./routes/mapsRoutes.js";
import { schedulesRouter } from "./routes/schedulesRoutes.js";
import { constraintRouter }        from "./routes/constraintRoutes.js";
import { scheduleAnalysisRouter }  from "./routes/scheduleAnalysisRoutes.js";
import { signsRouter } from "./routes/signsRoutes.js";
import { countsRouter } from "./routes/countsRoutes.js";
import { systemVariablesRouter } from "./routes/systemVariablesRoutes.js";
import { departmentSettingsRouter } from "./routes/departmentSettingsRoutes.js";
import { accountUpgradeRouter } from "./routes/accountUpgradeRoutes.js";
import { recruitsRouter } from "./routes/recruitsRoutes.js";
import { customMessagesRouter } from "./routes/customMessagesRoutes.js";
import { congregationRouter } from "./routes/congregationRoutes.js";
import { detailsCheckRouter } from "./routes/detailsCheckRoutes.js";
import { needsDetailsCheck } from "./lib/detailsCheck.js";
import { listUnmatchedVolunteers } from "./lib/congregations.js";
import { currentTool, toolsFor } from "./lib/tools.js";
import { newsNotice } from "./lib/whatsNew.js";
import { whatsNewRouter } from "./routes/whatsNewRoutes.js";
import { askEntries, QUESTION_MAX } from "./lib/askSite.js";
import { resolveTemplate } from "./lib/customMessages.js";
import { askRouter } from "./routes/askRoutes.js";
import { todoRouter } from "./routes/todoRoutes.js";
import { positionsRouter } from "./routes/positionsRoutes.js";
import { capacityAlertRouter } from "./routes/capacityAlertRoutes.js";
import { lessonsLearnedRouter } from "./routes/lessonsLearnedRoutes.js";
import { getBaseUrl, resetSmsClient, resetMailTransporter } from "./lib/messaging.js";
import { describeOutbound } from "./lib/outbound.js";
import { describeGoogleSignIn, isGoogleSignInOn } from "./lib/googleAuth.js";
import { startAlertScheduler } from "./lib/alertScheduler.js";
import { startJobsLeader } from "./lib/jobsLeader.js";
import { startMapsSyncInterval } from "./lib/mapsSync.js";
import { initRvTokenSecret, verifyRvToken } from "./lib/rvToken.js";
import { initEmailChangeSecret } from "./lib/emailChange.js";
import {
  getShiftRendezvousById,
  getShiftRendezvous,
} from "./lib/dbSync.js";
import { getActiveYear, distributionFolderPath } from "./lib/conventionYear.js";
import { getConventionTimeZone, conventionToday, momentTag, zonedParts } from "./lib/conventionTime.js";
import { conventionYearStateMiddleware } from "./middleware/conventionYearState.js";
import { detailsCheckMiddleware } from "./middleware/detailsCheck.js";
import { closedYearGuard } from "./middleware/closedYearGuard.js";
import { errorPageMiddleware, wantsJson } from "./middleware/errorPage.js";
import { conventionYearRouter } from "./routes/conventionYearRoutes.js";


// Resolve paths
const config = await getConfig();

/**
 * Texts and emails for account messages (3.14.0, lib/accountMessages.js):
 * the phone-sharing consent message and finish-your-account links.
 * @type {import("./lib/accountMessages.js").AccountSenders}
 */
const accountSenders = {
  twilioAccountSid: config.TWILIO_ACCOUNT_SID,
  twilioAuthToken: config.TWILIO_AUTH_TOKEN,
  twilioMsgSid: config.TWILIO_MSG_SID,
  smtpConfig: {
    host: config.IONOS_SMTP_HOST,
    port: config.IONOS_SMTP_PORT,
    user: config.IONOS_SMTP_USER_INFO,
    pass: config.IONOS_SMTP_PASS,
  },
};
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();

const isProd = config.NODE_ENV === "production";
const PORT = process.env.PORT || config.PORT || (isProd ? 80 : 3000);
const HOST = "0.0.0.0";

// Logging helpers
/**
 * @param {...any} args
 */
function log(...args) {
  console.log(`[${new Date().toISOString()}] [index.js]`, ...args);
}
/**
 * @param {...any} args
 */
function logError(...args) {
  console.error(`[${new Date().toISOString()}] [index.js]`, ...args);
}

// Mask credentials in logs (redis://:password@host -> redis://:***@host)
/**
 * @param {string} url
 * @returns {string}
 */
function maskRedisUrl(url) {
  try {
    return url.replace(/:(?:[^@]*)@/, ":***@");
  } catch {
    return "<redacted>";
  }
}

// Build redis URL from either REDIS_URL (direct) or VALKEY_HOST + VALKEY_PASSWORD
/**
 * @returns {string | null}
 */
function resolveRedisUrl() {
  const valkeyHost = process.env.VALKEY_HOST;
  const valkeyPassword = process.env.VALKEY_PASSWORD;
  const valkeyPort = process.env.VALKEY_PORT || 6379;

  if (valkeyHost && valkeyPassword) {
    const encPwd = encodeURIComponent(valkeyPassword);
    return `redis://:${encPwd}@${valkeyHost}:${valkeyPort}`;
  }

  const directRedisUrl = config.REDIS_URL || process.env.REDIS_URL;
  if (directRedisUrl) return directRedisUrl;

  return null;
}

// ============================================================
// Crypto Polyfill (for environments without globalThis.crypto)
// ============================================================

if (typeof globalThis.crypto === "undefined") {
  import("crypto")
    .then(({ webcrypto, default: cjsCrypto }) => {
      // @ts-ignore
      globalThis.crypto = webcrypto ?? cjsCrypto;
    })
    .catch((err) => logError("Failed to load crypto:", err));
}

// ============================================================
// Twilio
// ============================================================
let twClient = null;
/**
 * Initialize (or return cached) Twilio REST client.
 * Throws if credentials are missing so callers get a clear error
 * instead of a confusing SDK-level "username is required" failure.
 *
 * @returns {Promise<import('twilio').Twilio>}
 */
async function initTwilio() {
  if (!twClient) {
    if (!config.TWILIO_ACCOUNT_SID || !config.TWILIO_AUTH_TOKEN) {
      throw new Error(
        "Twilio credentials not configured — check Key Vault secrets TwilioSID and TwilioAuthToken.",
      );
    }
    const mod = await import("twilio");
    const twRoot = mod.default ?? mod;
    twClient = twRoot(config.TWILIO_ACCOUNT_SID, config.TWILIO_AUTH_TOKEN);
  }
  return twClient;
}

// ============================================================
// External service watchdog
// ============================================================

/**
 * Periodically verify Twilio and SMTP connectivity.
 * Resets cached clients on failure so the next caller triggers
 * a fresh init rather than re-using a broken connection.
 *
 * Twilio: lightweight accounts.fetch() — read-only, no cost.
 * SMTP:   nodemailer transporter.verify() — opens a test connection.
 *
 * Intervals use .unref() so they don't block graceful shutdown.
 *
 * @returns {void}
 */
function startExternalServiceWatchdog() {
  // ── Twilio — every 5 minutes ──────────────────────────────
  const twilioInterval = setInterval(
    async () => {
      try {
        if (!twClient) return; // not yet initialized, skip
        await twClient.api.accounts(config.TWILIO_ACCOUNT_SID).fetch();
        log("Watchdog: Twilio OK.");
      } catch (err) {
        logError(
          "Watchdog: Twilio check failed — resetting client:",
          err.message,
        );
        twClient = undefined;
        resetSmsClient();
      }
    },
    5 * 60 * 1000,
  );
  twilioInterval.unref();

  // ── SMTP — every 10 minutes ───────────────────────────────
  const smtpInterval = setInterval(
    async () => {
      const user = config.IONOS_SMTP_USER_INFO;
      const pass = config.IONOS_SMTP_PASS;
      const host = config.IONOS_SMTP_HOST;
      const port = config.IONOS_SMTP_PORT;

      if (!user || !pass || !host) {
        logError("Watchdog: SMTP credentials not configured — skipping check.");
        return;
      }

      let transporter;
      try {
        const nodemailer =
          (await import("nodemailer")).default ?? (await import("nodemailer"));
        transporter = nodemailer.createTransport({
          host,
          port: port || 587,
          secure: false,
          auth: { user, pass },
          tls: { rejectUnauthorized: false },
        });
        await transporter.verify();
        log("Watchdog: SMTP OK.");
      } catch (err) {
        logError(
          "Watchdog: SMTP check failed — resetting transporter:",
          err.message,
        );
        resetMailTransporter();
      } finally {
        transporter?.close?.();
      }
    },
    10 * 60 * 1000,
  );
  smtpInterval.unref();
}

// ============================================================
// Kickbox email verification
// ============================================================

/**
 * Verify email via Kickbox API.
 * @param {string} email
 * @param {{timeoutMs?:number}} [options]
 * @returns {Promise<any>}
 */
async function verifyEmail(email, { timeoutMs = 8000 } = {}) {
  if (!config.KICKBOX_API_KEY) throw new Error("KICKBOX_API_KEY missing");

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = new URL("https://api.kickbox.com/v2/verify");
    url.searchParams.set("email", email);
    url.searchParams.set("apikey", config.KICKBOX_API_KEY);

    const resp = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!resp.ok) throw new Error(`Kickbox API error ${resp.status}`);

    return await resp.json();
  } finally {
    clearTimeout(t);
  }
}

// ============================================================
// Volunteer Cache Auto-Refresh
// ============================================================

/** @type {NodeJS.Timeout | null} */
let dbUpdateInterval = null;

/**
 * Start periodic volunteer cache refresh.
 *
 * Called from registration requests, so the timer is created inside its own
 * production "system" context: otherwise it would inherit the context of the
 * request that started it (a demo request would make every later refresh
 * read the demo schema).
 *
 * @param {() => Promise<any>} loadFn
 * @param {import("express").Express} appInstance
 */
function startDbUpdate(loadFn, appInstance) {
  if (!dbUpdateInterval) {
    dbUpdateInterval = runAsSystem(() => setInterval(async () => {
      try {
        appInstance.locals.volunteerCache = await loadFn();
      } catch (err) {
        logError("Cache refresh failed:", err);
      }
    }, 30_000));
  }
}

/**
 * Hourly tidy-up of individual grants that have expired (phase 3d-7d), in
 * the production and demo schemas. Expired grants stop counting the moment
 * they expire; this logs "expire" in permission_grant_log and removes them.
 * Runs once a minute after start, then every hour. The timers are unref'd
 * so they don't hold up shutdown.
 *
 * @returns {{ stop: () => void }}
 */
function startGrantExpiry() {
  const run = async () => {
    for (const isDemo of [false, true]) {
      try {
        const removed = await runAsSystem(() => expireGrants(), { isDemo });
        if (removed > 0) log(`Expired ${removed} individual grant(s) (${isDemo ? "demo" : "dbo"}).`);
      } catch (err) {
        logError(`Grant expiry failed (${isDemo ? "demo" : "dbo"}):`, err);
      }
    }
  };
  const first = setTimeout(run, 60_000);
  first.unref();
  const hourly = setInterval(run, 60 * 60 * 1000);
  hourly.unref();
  return {
    stop() {
      clearTimeout(first);
      clearInterval(hourly);
    },
  };
}

/**
 * Stop periodic volunteer cache refresh.
 */
function stopDbUpdate() {
  if (dbUpdateInterval) {
    clearInterval(dbUpdateInterval);
    dbUpdateInterval = null;
  }
}

// ============================================================
// Express Middleware
// ============================================================

// Compress text responses (HTML, CSS, JS, JSON). Must come before express.static.
// Images, PDFs and other already-compressed types are skipped by the default filter.
app.use(compression());
// The live site answers with and without "www."; pages open at one (3.31.1).
app.use(oneAddress);
app.use(cookieParser());
// 3.17.0: a Decently import sends the file's rows and the file itself.
app.use("/oversight/tools/decently-import/process", express.json({ limit: "2mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Self-hosted fonts never change in place (rename a file if it is replaced),
// so they can be cached for a year.
app.use(
    "/fonts",
    express.static(path.join(__dirname, "public", "fonts"), {
        maxAge: "365d",
        immutable: true,
    }),
);
app.use(express.static(path.join(__dirname, "public")));

app.set("view engine", "ejs");
app.set("views", [
  path.join(__dirname, "views"),
  path.join(__dirname, "views/registration"),
  path.join(__dirname, "views/partials"),
  path.join(__dirname, "views/errors"),
  path.join(__dirname, "views/authentication_and_accounts"),
  path.join(__dirname, "views/upgrade"),
]);

// CSP nonce middleware
app.use((req, res, next) => {
  res.locals.nonce = crypto.randomBytes(16).toString("base64");
  next();
});

// res.errorPage(status, message): styled error page, or JSON for API
// callers (3.1.1). Routes use it instead of res.status(n).send("…").
app.use(errorPageMiddleware);

// SQL activity tracker — updates the keep-alive window on every request
// so the DB only stays warm while real users are active.
app.use((req, res, next) => {
  touchSqlActivity();
  next();
});

// Demo context — detects demo.albanyjwparking.org and wraps the request
// in an AsyncLocalStorage context so lib/sql.js routes all queries to
// the demo pool automatically. Must sit before session and routes.
app.use(demoContextMiddleware);

// Helmet CSP setup
app.use(
  helmet.contentSecurityPolicy({
    useDefaults: true,
    directives: {
      // Disable upgrade-insecure-requests in dev so local HTTP works.
      // In production Azure terminates TLS before requests reach Express,
      // so the directive isn't needed there either.
      upgradeInsecureRequests: null,
      "default-src": ["'self'"],
      "frame-src":   ["'self'", "https://www.scribblemaps.com", "https://widgets.scribblemaps.com"],
      "script-src": [
        "'self'",
        "https://cdn.jsdelivr.net",
        "https://maps.googleapis.com",
        "https://maps.gstatic.com",
        // 'wasm-unsafe-eval' is needed for the Google Maps vector renderer
        // (which uses WebAssembly for tile rendering when a mapId is set).
        // It does NOT allow general eval()/new Function() — only WebAssembly.
        "'wasm-unsafe-eval'",
        (req, res) => `'nonce-${res.locals.nonce}'`,
      ],
      "style-src": [
        "'self'",
        "'unsafe-inline'",
        "https://cdn.jsdelivr.net",
        "https://fonts.googleapis.com",
      ],
      "img-src": [
        "'self'",
        "data:",
        "blob:",
        "https://maps.googleapis.com",
        "https://maps.gstatic.com",
        "https://*.googleapis.com",
        "https://*.gstatic.com",
        "https://streetviewpixels-pa.googleapis.com",
      ],
      "font-src": ["'self'", "https://fonts.gstatic.com"],
      "connect-src": isProd
        ? ["'self'", "https:", "data:", "https://api.kickbox.com"]
        : [
            "'self'",
            "data:",
            "http://localhost:3000",
            "https://api.kickbox.com",
            "https://maps.googleapis.com",
            "https://maps.gstatic.com",
            "https://*.googleapis.com",
            "https://cdn.jsdelivr.net"
          ],
      "worker-src": ["'self'", "blob:"],
    },
  }),
);

// When behind Azure App Service (TLS termination), trust proxy
if (isProd) {
  app.set("trust proxy", 1);
}

// ============================================================
// Startup wrapper
// ============================================================

const server = http.createServer(app);

/** @type {ReturnType<typeof startAlertScheduler> | null} */
let alertScheduler = null;

/** @type {ReturnType<typeof startMapsSyncInterval> | null} */
let mapsSyncHandle = null;

/** @type {ReturnType<typeof startGrantExpiry> | null} */
let grantExpiryHandle = null;

/**
 * Valkey client shared by the session store and the jobs-leader lock
 * (3.32.0). Null outside production (no Valkey): this copy then always
 * runs the background jobs.
 * @type {import("redis").RedisClientType | null}
 */
let valkeyClient = null;

/** @type {ReturnType<typeof startJobsLeader> | null} */
let jobsLeader = null;

(async () => {
  try {
    log(describeOutbound());
    log(describeGoogleSignIn());
    await getSqlPool();

    // -------------------------
    // Session middleware
    // -------------------------

    const sessionSecret =
      config.sessionSecret || process.env.SESSION_SECRET || "fallback-secret";
    initRvTokenSecret(sessionSecret);
    initEmailChangeSecret(sessionSecret);

    /** @type {session.SessionOptions} */
    const sessionOptions = {
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true, // Reset maxAge on every response
      cookie: {
        secure: isProd,
        httpOnly: true,
        sameSite: "lax",
        maxAge: 15 * 60 * 1000,
      },
    };

    if (isProd) {
      const redisUrl = resolveRedisUrl();
      if (!redisUrl) {
        logError(
          "Redis config missing. Set either REDIS_URL or (VALKEY_HOST and VALKEY_PASSWORD).",
          {
            hasREDIS_URL: Boolean(config.REDIS_URL || process.env.REDIS_URL),
            hasVALKEY_HOST: Boolean(process.env.VALKEY_HOST),
            hasVALKEY_PASSWORD: Boolean(process.env.VALKEY_PASSWORD),
          },
        );
        // eslint-disable-next-line no-process-exit
        process.exit(1);
      }

      log("Connecting to Redis/Valkey at:", maskRedisUrl(redisUrl));

      const redisClient = createClient({
        url: redisUrl,
        socket: {
          connectTimeout: 8000,
          keepAlive: 5000,
        },
      });

      redisClient.on("error", (err) => {
        logError("Redis Client Error:", err);
      });

      await redisClient.connect();
      log("Redis client connected.");
      valkeyClient = redisClient;

      sessionOptions.store = new RedisStore({
        client: redisClient,
        prefix: "sess:",
      });
      log("Redis session store initialized.");
    }

    app.use(session(sessionOptions));

    // Current department → request context (SESSION_CONTEXT on every query).
    // Must come right after the session and before any route.
    app.use(resolveDepartmentMiddleware);
    // Signed-in people: reload permissions when their positions changed, and
    // expose res.locals.can() to views (phase 3d). Needs the department.
    app.use(permissionStampMiddleware);
    // Store the intended destination for post-login redirect.
    // Only captures GET requests to non-auth, non-static paths.
    app.use((req, res, next) => {
      const isGet = req.method === "GET";
      const isLoginPage = req.path === "/login";
      const isLogoutPage = req.path === "/logout";
      const isStatic =
        req.path.startsWith("/vendor") ||
        req.path.startsWith("/styles") ||
        req.path.startsWith("/js") ||
        req.path.startsWith("/images") ||
        req.path.startsWith("/api") ||
        req.path === "/health" ||
        req.path === "/favicon.ico" ||
        req.path === "/favicon.svg";
      const isAuthed = !!req.session?.userId;

      if (isGet && !isLoginPage && !isLogoutPage && !isStatic && !isAuthed) {
        req.session.returnTo = req.originalUrl;
      }

      next();
    });

    // Derive navigation state from the session for use in views
    app.use((req, res, next) => {
      // e.g., "/", "/volunteerIn", "/my-account"
      res.locals.currentPath = req.path;

      const s = req.session || {};

      // Logged-in
      const isLoggedIn = !!s.userId;

      // Detect draft or partial registration
      const hasDraftRegistration =
        !!s.registrationId || !!s.pendingEmail || s.last_step !== undefined;

      // Detect completed registration if stored
      const registrationCompleted = s.registration_status === "completed";

      // Continue Registration is only shown if NOT completed
      const showContinueRegistration =
        hasDraftRegistration && !registrationCompleted;

      const userInitials = s.userInitials || null;
      // Department switcher: shown to people in more than one department
      // and to convention admins (who can work in any department).
      const memberships = Array.isArray(s.memberships) ? s.memberships : [];
      const showDepartmentSwitcher =
        isLoggedIn && (s.isConventionAdmin === true || memberships.length > 1);
      const registrationStatus = s.registrationStatus || null;
      const showDraftBanner = isLoggedIn && registrationStatus === "draft";

      res.locals.appVersion = APP_VERSION;

      // Google buttons (3.25.0, partials/googleButton.ejs): not on the demo site.
      res.locals.googleSignInOn = isGoogleSignInOn();

      // Counting: anyone holding counts.log (a position such as Parking
      // Counter, or an individual grant). A shared counting account holds
      // counts.log and nothing else (phase 3d-6).
      const canLogParkingCount = isLoggedIn && res.locals.can("counts.log");
      const isCountingAccount = isLoggedIn && isCountingAccountSession(s);

      res.locals.nav = {
        isLoggedIn,
        hasDraftRegistration,
        registrationCompleted,
        showContinueRegistration,
        canUpgrade: !isLoggedIn,
        userInitials,
        showDraftBanner,
        canLogParkingCount,
        isCountingAccount,
        showDepartmentSwitcher,
        departmentName: s.departmentName || null,
        departmentIcon: null,
      };

      // The header's Tools menu and the Tools page (3.30.0, src/config/tools.js).
      res.locals.toolGroups = isLoggedIn && !isCountingAccount && res.locals.hasTools
        ? toolsFor(res.locals.can)
        : [];
      res.locals.toolHere = currentTool(res.locals.toolGroups, req.path);

      next();
    });

    // The department's icon (3.7.0, TODO #24) and name (3.8.0) in the site
    // header and department switcher, for signed-in pages. Cached five
    // minutes in lib/dbSync.js, so a rename on Department Settings reaches
    // everyone within five minutes. getDepartmentDisplay() never throws: a
    // failed read keeps the session's name and the site's car.
    app.use(async (req, res, next) => {
      if (res.locals.nav?.isLoggedIn && req.session?.departmentId) {
        const display = await db.getDepartmentDisplay(req.session.departmentId);
        if (display) {
          res.locals.nav.departmentIcon = display.icon;
          if (display.name) res.locals.nav.departmentName = display.name;
        }
      }
      next();
    });

    // Convention-year prompt / banner state (res.locals.yearState).
    // Needs the session and res.locals.nav set above.
    app.use(conventionYearStateMiddleware);

    // The convention's time zone (cached 5 minutes) for this request: keeps
    // the synchronous helpers in lib/conventionTime.js current and gives
    // templates res.locals.conventionTimeZone.
    app.use(async (req, res, next) => {
      try {
        res.locals.conventionTimeZone = await getConventionTimeZone();
      } catch {
        res.locals.conventionTimeZone = "America/New_York";
      }
      // Templates print moments with <%- momentTag(value, style) %>: the
      // browser shows them in the viewer's own zone, labelled.
      res.locals.momentTag = (value, style = "datetime") =>
        momentTag(value, style, res.locals.conventionTimeZone);
      next();
    });

    // Closed convention years are read-only: refuse writes to their records.
    app.use(closedYearGuard);

    // Once a year, everyone checks their details before anything else (3.27.0).
    app.use(detailsCheckMiddleware);

    const csrfProtection = csurf({ cookie: true });

    /**
     * 3.19.0: every page gets a CSRF token (res.locals.csrfToken), which the
     * shared header hands to public/js/csrfFetch.js so any page's script
     * sends it with its writes. GET / HEAD only: csurf checks nothing on
     * those, it only sets its secret cookie and req.csrfToken(). Each write
     * route still checks the token with csrfProtection.
     *
     * @param {import("express").Request}      req
     * @param {import("express").Response}     res
     * @param {import("express").NextFunction} next
     * @returns {void}
     */
    app.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        csrfProtection(req, res, (err) => {
            if (err) return next(err);
            res.locals.csrfToken = req.csrfToken();
            next();
        });
    });

    /**
     * Prevent browsers from caching authenticated pages.
     * Without this, hitting the back button after logout restores the cached
     * page from bfcache, bypassing session checks entirely.
     */
    app.use((req, res, next) => {
      if (req.session?.userId) {
        res.setHeader(
          "Cache-Control",
          "no-store, no-cache, must-revalidate, private",
        );
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
      }
      next();
    });

    // ========================================================
    // Mount Routers
    // ========================================================

    // API
    app.use("/api", apiRoutes);
    /**
     * "Good morning / afternoon / evening" by the hour in the convention's
     * time zone (3.2.1 — it used the server's UTC hour, so 8 am Eastern
     * said "Good afternoon").
     *
     * @param {string} [tz] IANA zone (res.locals.conventionTimeZone).
     * @returns {string}
     */
    function dashboardGreeting(tz) {
      let hour;
      try {
        hour = zonedParts(new Date(), tz || "America/New_York").hour;
      } catch {
        hour = zonedParts(new Date(), "America/New_York").hour;
      }
      return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    }

    // ── Home page — dashboard for authenticated users ──────────────
    app.get("/", publicRoute("home: landing page, dashboard when signed in"), csrfProtection, async (req, res) => {
      // Shared counting accounts are scoped to /counts only (phase 3d-6:
      // by permission). Short-circuit before any dashboard queries run.
      if (req.session?.userId && isCountingAccountSession(req.session)) {
        return res.redirect("/counts");
      }

      // Oversight widgets: the same people who can open volunteer records.
      const canViewOversightWidgets = res.locals.can("volunteers.view");

      const baseData = {
        csrfToken: req.csrfToken(),
        greeting: dashboardGreeting(res.locals.conventionTimeZone),
        volunteerCrews: [],
        volunteer: null,
        conventionDay: null,
        shifts: [],
        oversightStructure: [],
        allDays: [],
        currentDayIndex: 0,
        canViewOversightWidgets: false,
        decentlyToDo: null,
        news: null,
        unmatchedCongregations: 0,
        ask: null,
      };

      if (!req.session.userId) {
        return res.render("index", baseData);
      }

      try {
        const year = await getActiveYear();
        const [volunteer, conventionDay, rawOversightStructure, allDays, volunteerCrews, decentlyToDo, unmatchedCongregations, messageRows] =
          await Promise.all([
            db.getOwnVolunteerRecord(req.session.userId),
            db.getVolunteerDashboardDay(year),
            db.getOversightStructure(),
            db.getConventionDays(year),
            // The crews they're on (3.2.1, TODO #16); a failure just hides the line.
            db.getVolunteerCrews(req.session.userId).catch((err) => {
              logError("Home dashboard crews error:", err);
              return null;
            }),
            // Volunteers to review and to send (3.27.0), for those who run
            // Decently; a failure just hides the notice.
            res.locals.can("decently.run")
              ? db.isRequestChainYear(year)
                .then((chain) => (chain ? db.getDecentlyToDo(year) : null))
                .catch((err) => {
                  logError("Home dashboard Decently error:", err);
                  return null;
                })
              : null,
            // This year's volunteers whose congregation isn't on the list (3.29.0).
            res.locals.can("convention.manageCongregations") && !res.locals.congregationListPending
              ? listUnmatchedVolunteers()
                .then((groups) => groups.reduce((n, g) => n + g.people.length, 0))
                .catch((err) => {
                  logError("Home dashboard congregations error:", err);
                  return 0;
                })
              : 0,
            // The department's wording of "What would you like to do?" (3.33.0).
            db.getCustomMessages().catch((err) => {
              logError("Home dashboard messages error:", err);
              return [];
            }),
          ]);

        let shifts = [];
        if (conventionDay) {
          shifts = await db.getVolunteerShiftsForDay(
            req.session.userId,
            conventionDay.id,
          );
        }

        /**
         * Flatten a parent-child node list into a pre-order array with depth.
         * @param {Array<object>} nodes
         * @param {number|null}   parentId
         * @param {number}        depth
         * @param {Array<object>} out
         * @returns {Array<object>}
         */
        function flattenTree(nodes, parentId = null, depth = 0, out = []) {
          nodes
            .filter((n) => (n.parent_id ?? null) === parentId)
            .sort((a, b) => a.sort_order - b.sort_order)
            .forEach((n) => {
              out.push({ ...n, depth });
              flattenTree(nodes, n.id, depth + 1, out);
            });
          return out;
        }

        const currentDayIndex = allDays.findIndex(
          (d) => d.id === conventionDay?.id,
        );

        return res.render("index", {
          ...baseData,
          volunteer,
          volunteerCrews,
          conventionDay,
          shifts,
          oversightStructure: flattenTree(rawOversightStructure),
          allDays,
          currentDayIndex: currentDayIndex >= 0 ? currentDayIndex : 0,
          canViewOversightWidgets,
          decentlyToDo,
          unmatchedCongregations,
          // "What would you like to do?" (3.33.0): what they can open, for the
          // matches while typing. Pressing Ask goes to AI; not on the demo site.
          ask: {
            title: resolveTemplate(messageRows, "dashboard.ask_title").body,
            hint: resolveTemplate(messageRows, "dashboard.ask_hint").body,
            ai: !req.isDemo,
            max: QUESTION_MAX,
            entries: askEntries(res.locals.can, res.locals.hasTools)
              .filter((e) => e.path)
              .map(({ id, name, desc, icon, path: to, group, asks }) => ({
                id, name: res.locals.bt(name), desc: res.locals.bt(desc), icon, path: to, group, asks: asks.map((a) => res.locals.bt(a)),
              })),
          },
          // Updates they haven't seen (3.28.0); not on the demo site.
          news: volunteer && !req.isDemo ? newsNotice(res.locals.can, volunteer.last_seen_version || null) : null,
        });
      } catch (err) {
        logError("Home dashboard error:", err);
        return res.render("index", baseData);
      }
    });

    // Registration router (FULL FLOW)
    app.use(
      "/",
      createRegistrationRouter({
        csrfProtection,
        loadVolunteerCache: db.loadVolunteerCache,
        startDbUpdate,
        stopDbUpdate,
        getCongregations: db.getCongregations,
        db: {
          insertDraftEmailPass: db.insertDraftEmailPass,
          insertDraftNameEmail: db.insertDraftNameEmail,
          updateDraftNameEmail: db.updateDraftNameEmail,
          updateDraftNamePhone: db.updateDraftNamePhone,
          updateDraftPersonalInfo: db.updateDraftPersonalInfo,
          updateDraftCongregationInfo: db.updateDraftCongregationInfo,
          updateDraftSpiritualInfo: db.updateDraftSpiritualInfo,
          updateDraftNotes: db.updateDraftNotes,
          emailExists: db.emailExists,
          nameExists: db.nameExists,
          phoneExists: db.phoneExists,
          getDraftByEmail: db.getDraftByEmail,
          markDraftCompleted: db.markDraftCompleted,
          getVolunteerById: db.getVolunteerById,
          // 3.14.0: the basic-account switch and the consent message.
          isBasicAccountsEnabled: db.isBasicAccountsEnabled,
          getVolunteerIdByRegistrationId: db.getVolunteerIdByRegistrationId,
          // 3.15.0: /join, the department question and Ask to join.
          isRequestChainYear: db.isRequestChainYear,
          getJoinableDepartments: db.getJoinableDepartments,
          isBlockedFromDepartment: db.isBlockedFromDepartment,
          openVolunteerRequest: db.openVolunteerRequest,
          hasDepartmentForYear: db.hasDepartmentForYear,
          hasRequestOrMembership: db.hasRequestOrMembership,
        },
        INCOMPATIBILITIES,
        logError,
        accountSenders,
      }),
    );

    /**
     * Prevent browsers from caching authenticated pages.
     * Without this, hitting the back button after logout restores the cached
     * page from bfcache, bypassing session checks entirely.
     */
    app.use((req, res, next) => {
      if (req.session?.userId) {
        res.setHeader(
          "Cache-Control",
          "no-store, no-cache, must-revalidate, private",
        );
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
      }
      next();
    });

    // Login + My Account router
    app.use("/", loginRouter({ csrfProtection, logError, accountSenders }));

    // Upgrade Account (email/phone → send reset link)
    app.use(
      "/",
      upgradeRoutes({
        express,
        csrfProtection,
        db,
        updateUserPassword: db.updateUserPassword,
        twilioAccountSid: config.TWILIO_ACCOUNT_SID,
        twilioAuthToken: config.TWILIO_AUTH_TOKEN,
        twilioMsgSid: config.TWILIO_MSG_SID,
        smtpConfig: {
          host: config.IONOS_SMTP_HOST,
          port: config.IONOS_SMTP_PORT,
          user: config.IONOS_SMTP_USER,
          pass: config.IONOS_SMTP_PASS,
        },
      }),
    );

    app.use("/", sitemapRouter());
    app.use(
      "/",
      signsRouter({
        csrfProtection,
        logError,
        googleMapsApiKey: config.GOOGLE_MAPS_API_KEY,
        // Adjust the default center / zoom here if MVP Arena isn't the right anchor.
        defaultMapCenter: {
          lat: 42.648638511758264,
          lng: -73.75487925266984,
          zoom: 17,
        },
        serverPort: PORT,
        graphConfig: {
          tenantId: config.GRAPH_TENANT_ID,
          clientId: config.GRAPH_CLIENT_ID,
          clientSecret: config.GRAPH_CLIENT_SECRET,
          driveUser:
            config.GRAPH_DRIVE_USER ||
            "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
          // Read at publish time: "{year}" follows the active convention year.
          get folderPath() {
            return distributionFolderPath(config.GRAPH_FOLDER_PATH);
          },
        },
      }),
    );
    app.use(
      "/",
      mapsRouter({
        csrfProtection,
        logError,
        graphConfig: {
          tenantId: config.GRAPH_TENANT_ID,
          clientId: config.GRAPH_CLIENT_ID,
          clientSecret: config.GRAPH_CLIENT_SECRET,
          driveUser:
            config.GRAPH_DRIVE_USER ||
            "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
          // Read at publish time: "{year}" follows the active convention year.
          get folderPath() {
            return distributionFolderPath(config.GRAPH_FOLDER_PATH);
          },
        },
      }),
    );
    app.use(
      "/",
      schedulesRouter({
        csrfProtection,
        logError,
        graphConfig: {
          tenantId: config.GRAPH_TENANT_ID,
          clientId: config.GRAPH_CLIENT_ID,
          clientSecret: config.GRAPH_CLIENT_SECRET,
          driveUser:
            config.GRAPH_DRIVE_USER ||
            "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
          // Read at publish time: "{year}" follows the active convention year.
          get folderPath() {
            return distributionFolderPath(config.GRAPH_FOLDER_PATH);
          },
        },
      }),
    );
app.use(
    "/webhook/sms",
    smsWebhookRouter({
        twilioAuthToken:  config.TWILIO_AUTH_TOKEN,
        requireSignature: isProd,
        twilioAccountSid: config.TWILIO_ACCOUNT_SID,
        twilioMsgSid:     config.TWILIO_MSG_SID,
        smtpConfig: {
            host: config.IONOS_SMTP_HOST,
            port: config.IONOS_SMTP_PORT,
            user: config.IONOS_SMTP_USER_INFO,
            pass: config.IONOS_SMTP_PASS,
        },
        logError,
    }),
);

app.use("/", noteAnalysisRouter({ csrfProtection, logError }));
app.use("/", constraintRouter({ csrfProtection, logError }));
app.use("/", scheduleAnalysisRouter({ csrfProtection, logError }));
app.use("/", blackoutRouter({ csrfProtection, logError }));
app.use("/", countsRouter({
  csrfProtection,
  logError,
  twilioAccountSid: config.TWILIO_ACCOUNT_SID,
  twilioAuthToken:  config.TWILIO_AUTH_TOKEN,
  twilioMsgSid:     config.TWILIO_MSG_SID,
}));
app.use("/", systemVariablesRouter({
  csrfProtection,
  logError,
  googleServerApiKey: config.GOOGLE_SERVER_API_KEY,
}));
app.use("/", positionsRouter({ csrfProtection, logError }));
app.use("/", departmentSettingsRouter({ csrfProtection, logError }));
app.use("/", accountUpgradeRouter({ csrfProtection, logError, senders: accountSenders }));
app.use("/", recruitsRouter({ csrfProtection, logError }));
app.use("/", customMessagesRouter({ csrfProtection, logError }));
app.use("/", congregationRouter({ csrfProtection, logError }));
app.use("/", whatsNewRouter({ csrfProtection, logError }));
app.use("/", askRouter({ csrfProtection, logError }));
app.use("/", todoRouter({ csrfProtection, logError }));
app.use("/", detailsCheckRouter({ csrfProtection, logError }));
app.use("/", capacityAlertRouter({ csrfProtection, logError }));
app.use("/", conventionYearRouter({ csrfProtection, logError }));
app.use(
    "/",
    lessonsLearnedRouter({
        csrfProtection,
        logError,
        serverPort: PORT,
        graphConfig: {
            tenantId:     config.GRAPH_TENANT_ID,
            clientId:     config.GRAPH_CLIENT_ID,
            clientSecret: config.GRAPH_CLIENT_SECRET,
            driveUser:
                config.GRAPH_DRIVE_USER ||
                "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
            // Read at publish time: "{year}" follows the active convention year.
            get folderPath() {
                return distributionFolderPath(config.GRAPH_FOLDER_PATH) + "/reports/lessons-learned";
            },
        },
    }),
);

app.use(
  "/",
  oversightRouter({
    csrfProtection,
    logError,
    twilioAccountSid: config.TWILIO_ACCOUNT_SID,
    twilioAuthToken: config.TWILIO_AUTH_TOKEN,
    twilioMsgSid: config.TWILIO_MSG_SID,
    smtpConfig: {
      host: config.IONOS_SMTP_HOST,
      port: config.IONOS_SMTP_PORT,
      user: config.IONOS_SMTP_USER_INFO,
      pass: config.IONOS_SMTP_PASS,
    },
    serverPort: PORT,
    graphConfig: {
      tenantId: config.GRAPH_TENANT_ID,
      clientId: config.GRAPH_CLIENT_ID,
      clientSecret: config.GRAPH_CLIENT_SECRET,
      driveUser:
        config.GRAPH_DRIVE_USER ||
        "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
      // Read at publish time: "{year}" follows the active convention year.
      get folderPath() {
        return distributionFolderPath(config.GRAPH_FOLDER_PATH);
      },
    },
  }),
);
    /**
     * GET /api/session/touch
     * Lightweight endpoint called by sessionKeepAlive.js to reset the
     * rolling session timer while the user is active. Returns 401 when
     * no session exists so the client knows to redirect to login.
     */
    app.get("/api/session/touch", signedInRoute("session keep-alive (checked in handler)"), (req, res) => {
      if (!req.session?.userId) {
        return res.status(401).json({ ok: false, reason: "unauthenticated" });
      }
      // touching req.session marks it dirty so rolling re-saves it
      req.session.lastTouched = Date.now();
      return res.json({ ok: true });
    });
    // ========================================================
    // Validation Endpoints (Kickbox / Twilio)
    // ========================================================

    app.get("/validate-email", publicRoute("registration: email validation"), async (req, res) => {
      const email = (req.query.email || "").toString().trim();
      if (!email) {
        return res.status(400).json({
          valid: false,
          reason: "Please enter an email address",
        });
      }

      if (email.toLowerCase().endsWith("@jwpub.org")) {
        return res.json({
          result: "invalid",
          reason: "Domain not allowed",
        });
      }

      try {
        const result = await verifyEmail(email);
        res.json({
          result: result.result,
          reason: result.reason,
        });
      } catch (err) {
        logError("Kickbox verification error:", err);
        res.status(500).json({ error: "Verification failed" });
      }
    });

    app.get("/validate-phone", publicRoute("registration: phone validation"), async (req, res) => {
      try {
        const raw = (req.query.phone || "").toString();
        const digits = raw.replace(/\D+/g, "");
        if (!digits) {
          return res.status(400).json({ error: "Phone number required" });
        }

        const e164 = digits.length === 10 ? `+1${digits}` : `+${digits}`;
        const tw = await initTwilio();
        const lookup = await tw.lookups.v2
          .phoneNumbers(e164)
          .fetch({ type: ["carrier"] });

        return res.json({
          valid: true,
          normalized: e164,
          carrierType: lookup?.carrier?.type || "",
        });
      } catch (err) {
        // @ts-ignore Twilio errors often have status
        if (err.status === 404) {
          return res.json({
            valid: false,
            validation_errors: "Invalid or unrecognized phone number.",
          });
        }
        logError("Twilio Lookup error:", err);
        res.status(500).json({ error: "Lookup failed" });
      }
    });
    // ========================================================
    // Public RSVP — Invite Response
    // No authentication required; token is the credential.
    // ========================================================

    /**
     // ── Public rendezvous detail (token-gated, no login) ──────────
    /**
     * GET /rv/:scheduleAssignmentId
     * Public page showing rendezvous point details + photo.
     * Access is gated by an HMAC token in the ?t= query parameter.
     *
     * The page carries Open Graph tags (og:title, og:description and, with a
     * photo, og:image pointing at the token-gated /rv/photo/ address), so a
     * phone that previews links shows the meet-up photo under the texted link.
     */
    app.get("/rv/:saId", publicRoute("rendezvous link (token checked in handler)"), async (req, res) => {
      const saId = Number(req.params.saId);
      const token = String(req.query.t || "");

      if (!saId || !token || !verifyRvToken(saId, token)) {
        return res.errorPage(403, "Invalid or expired link.");
      }

      try {
        const rv = await getShiftRendezvous(saId);
        if (!rv) {
          return res.errorPage(404, "Rendezvous point not found.");
        }

        // Absolute addresses for the link preview (Open Graph), built from
        // the address the page was opened at.
        const base = getBaseUrl(req);
        const t = encodeURIComponent(token);
        const where = [
          rv.location_name,
          rv.floor_number ? `Floor ${rv.floor_number}` : null,
        ].filter(Boolean).join(", ");

        return res.render("authentication_and_accounts/rendezvousDetail", {
          rv,
          token,
          shiftLabel: `${rv.event_type_name || "Shift"} — ${rv.shift_label || ""}`,
          locationName: rv.location_name || "",
          og: {
            title: `Meet-up: ${where || "your shift"}`,
            description: rv.description || rv.address || "Where to meet for your shift.",
            url: `${base}/rv/${saId}?t=${t}`,
            image: rv.photo_blob_name
              ? `${base}/rv/photo/${encodeURIComponent(rv.photo_blob_name)}?a=${saId}&t=${t}`
              : null,
          },
        });
      } catch (err) {
        logError("rv/:saId GET error:", err);
        return res.errorPage(500, "Server error.");
      }
    });

    /**
     * GET /rv/photo/:blobName
     * Unauthenticated photo proxy for the public RV detail page.
     * Validates an HMAC token passed as ?t= query param with the
     * assignment ID in ?a= to prevent enumeration.
     */
    app.get("/rv/photo/:blobName", publicRoute("rendezvous photo (token checked in handler)"), async (req, res) => {
      const blobName = req.params.blobName;
      const saId = Number(req.query.a || 0);
      const token = String(req.query.t || "");

      if (
        !blobName?.startsWith("rv-") ||
        !saId ||
        !verifyRvToken(saId, token)
      ) {
        return res.status(403).send("Forbidden.");
      }

      try {
        const { streamSignPhotoToResponse } =
          await import("./lib/blobStorage.js");
        await streamSignPhotoToResponse(blobName, res);
      } catch (err) {
        logError("rv/photo GET error:", err);
        if (!res.headersSent) res.status(404).send("Not found.");
      }
    });
    /**
     * The settings change alerts are sent with (lib/rsvp.js).
     * @type {import("./lib/rsvp.js").AlertSenders}
     */
    const rsvpAlertSenders = {
      twilioAccountSid: config.TWILIO_ACCOUNT_SID,
      twilioAuthToken: config.TWILIO_AUTH_TOKEN,
      twilioMsgSid: config.TWILIO_MSG_SID,
      smtpConfig: {
        host: config.IONOS_SMTP_HOST,
        port: config.IONOS_SMTP_PORT,
        user: config.IONOS_SMTP_USER_INFO,
        pass: config.IONOS_SMTP_PASS,
      },
    };

    /**
     * Look an invitation up by its link token in every department (system
     * scope): the person opening it may be signed in to another department,
     * or not at all.
     *
     * @param {string} token
     * @returns {Promise<object|null>}
     */
    function findInvitationByToken(token) {
      return withScope("system", () => db.getInvitationByToken(token));
    }

    /**
     * Whether this invitation's person must finish their account (3.14.0):
     * basic accounts are off, they have no password, and their answer is
     * Yes or Maybe.
     *
     * @param {object} invitation  From getInvitationByToken().
     * @returns {Promise<boolean>}
     */
    async function needsAccountUpgrade(invitation) {
      if (!invitation || invitation.revoked || invitation.has_password) return false;
      if (invitation.response !== "yes" && invitation.response !== "maybe") return false;
      return !(await db.isBasicAccountsEnabled());
    }

    /**
     * Send the person to the "Finish your account" page: a one-time
     * set-password link made on the spot (the invitation link already
     * proves who they are).
     *
     * @param {import("express").Response} res
     * @param {number} volunteerId
     * @returns {Promise<void>}
     */
    async function redirectToFinishAccount(res, volunteerId) {
      const path = await withScope("system", () => createFinishAccountPath(volunteerId));
      res.redirect(path);
    }

    /**
     * GET /invite/respond/:token
     * The RSVP page for an invitation link: the answer buttons, or the
     * answer on file with "Change my answer" while a change is allowed
     * (lib/rsvp.js answerWindow), and next steps after a Yes.
     *
     * Query: responded=1 | changed=1 after a POST, change=1 to show the
     * answer buttons again, error=invalid | closed.
     */
    app.get("/invite/respond/:token", publicRoute("invitation reply link (token checked in handler)"), csrfProtection, async (req, res) => {
      const { token } = req.params;
      try {
        const invitation = await findInvitationByToken(token);
        if (!invitation) {
          return res.status(404).render("404", { url: req.originalUrl });
        }
        const window = answerWindow(invitation);
        const wantsChange = req.query.change === "1" && window.canChange;
        // 3.16.4: the answer was changed from another window meanwhile.
        const staleText = req.query.error === "stale"
          ? await departmentMessageText(invitation.department_id ?? null, "invite.answer_changed", {
              answer: answerLabel(invitation.response, invitation.response_other) || "no answer",
            })
          : null;
        return res.render("authentication_and_accounts/inviteRespond", {
          csrfToken: req.csrfToken(),
          invitation,
          answer: {
            ...window,
            config: parseAnswerConfig(invitation.response_config),
            label: answerLabel(invitation.response, invitation.response_other),
            respondByText: formatDay(window.respondBy),
            changeUntilText: formatDay(window.changeUntil),
            showForm: window.canAnswer || wantsChange,
          },
          departmentName: invitation.department_name || "Convention",
          responded: req.query.responded === "1",
          changed: req.query.changed === "1",
          error: req.query.error || null,
          staleText,
          // 3.14.0: Standard account + Yes/Maybe while basic accounts are off.
          account: { needsUpgrade: await needsAccountUpgrade(invitation) },
          // 3.27.0: the yearly details check, next after a Yes. null hides it.
          detailsYear: invitation.response === "yes"
            ? await getActiveYear()
              .then(async (year) => ((await needsDetailsCheck(invitation.volunteer_id, year, false)) ? year : null))
              .catch((err) => {
                logError("invite/respond details check error:", err);
                return null;
              })
            : null,
        });
      } catch (err) {
        logError("invite/respond GET error:", err);
        return res.errorPage(500, "Server error");
      }
    });

    /**
     * POST /invite/respond/:token
     * Record or change a volunteer's answer. A first answer is always taken
     * (marked late after the Respond-by date); a change only while
     * answerWindow() allows it. A change alerts the campaign department
     * (lib/rsvp.js). Answering an invitation that came by text records text
     * consent, unless the person texted STOP.
     */
    app.post("/invite/respond/:token", publicRoute("invitation reply (token checked in handler)"), csrfProtection, async (req, res) => {
      const { token } = req.params;
      const back = (query) => res.redirect(`/invite/respond/${encodeURIComponent(token)}${query}`);
      const response = String(req.body?.response || "");
      const other = String(req.body?.response_other || "").trim();

      try {
        const invitation = await findInvitationByToken(token);
        if (!invitation) {
          return res.status(404).render("404", { url: req.originalUrl });
        }
        if (invitation.revoked) return back("");

        const window = answerWindow(invitation);
        if (!window.canAnswer && !window.canChange) return back("?error=closed");

        // 3.16.4: the form carries the answer it was drawn with. If the
        // answer changed since (another tab or device), don't overwrite it:
        // show the answer as it is now. Older pages without the field pass.
        const seen = req.body?.seen_response;
        if (typeof seen === "string"
            && seen.trim().toLowerCase() !== String(invitation.response || "").trim().toLowerCase()) {
          return back(window.canChange ? "?change=1&error=stale" : "?error=stale");
        }

        const config = parseAnswerConfig(invitation.response_config);
        if (!isOfferedAnswer(config, response, other)) {
          return back(window.answered ? "?change=1&error=invalid" : "?error=invalid");
        }

        const result = await withScope("system", () =>
          recordAnswer({
            invitation,
            response,
            responseOther: response === "other" ? other.slice(0, 500) : null,
            source: "link",
            senders: rsvpAlertSenders,
          }),
        );

        if (invitation.channel === "sms" || invitation.channel === "both") {
          await withScope("system", () => db.setVolunteerSmsOptIn(invitation.volunteer_id, "rsvp")).catch((err) =>
            logError("invite/respond opt-in stamp error:", err),
          );
        }

        // A Yes (3.14.0): this year's phone-sharing consent message, unless
        // already sent or answered. Not awaited.
        if (response === "yes") {
          sendPhoneConsentMessage({
            volunteerId: invitation.volunteer_id,
            departmentId: invitation.department_id ?? null,
            trigger: "invite",
            senders: rsvpAlertSenders,
          }).catch((err) => logError("invite/respond consent message error:", err));
        }

        // Yes or Maybe from a Standard account while basic accounts are off
        // (3.14.0): the answer is saved; now they set a password.
        if (await needsAccountUpgrade({ ...invitation, response })) {
          return redirectToFinishAccount(res, invitation.volunteer_id);
        }

        return back(result.changed ? "?changed=1" : "?responded=1");
      } catch (err) {
        logError("invite/respond POST error:", err);
        return res.errorPage(500, "Server error");
      }
    });

    /**
     * POST /invite/respond/:token/account
     * "Set my password" on the invitation page (3.14.0): for a Standard
     * account whose answer is Yes or Maybe while basic accounts are off,
     * open the Finish Your Account page. Anyone else goes back to the
     * invitation.
     */
    app.post("/invite/respond/:token/account", publicRoute("invitation: finish account (token checked in handler)"), csrfProtection, async (req, res) => {
      const { token } = req.params;
      try {
        const invitation = await findInvitationByToken(token);
        if (!invitation) {
          return res.status(404).render("404", { url: req.originalUrl });
        }
        if (!(await needsAccountUpgrade(invitation))) {
          return res.redirect(`/invite/respond/${encodeURIComponent(token)}`);
        }
        return redirectToFinishAccount(res, invitation.volunteer_id);
      } catch (err) {
        logError("invite/respond/account POST error:", err);
        return res.errorPage(500, "Server error");
      }
    });

    // ========================================================
    // Twilio SMS Webhook — Opt-out handling
    // Receives STOP / UNSTOP / HELP messages from Twilio.
    // Twilio sends application/x-www-form-urlencoded POST.
    // Validated via X-Twilio-Signature — no CSRF or session needed.
    // ========================================================

    /**
     * POST /api/sms/webhook
     * Handle inbound SMS events from Twilio (STOP, UNSTOP, HELP).
     * Twilio delivers these as URL-encoded form POST, not JSON.
     *
     * Validation: We check the X-Twilio-Signature header using the
     * Twilio auth token to confirm the request genuinely came from Twilio.
     * Invalid signatures are rejected with 403.
     */
    app.post(
      "/api/sms/webhook",
      publicRoute("Twilio opt-out webhook (signature checked in handler)"),
      express.urlencoded({ extended: false }),
      async (req, res) => {
        try {
          // ── Signature validation ───────────────────────────────────
          const twilioSignature = req.headers["x-twilio-signature"] || "";
          const webhookUrl = `${getBaseUrl(req)}/api/sms/webhook`;

          // Build the Twilio client to access the validator
          const twilio = await import("twilio");
          const twRoot = twilio.default ?? twilio;
          const isValid = twRoot.validateRequest(
            config.TWILIO_AUTH_TOKEN,
            twilioSignature,
            webhookUrl,
            req.body || {},
          );

          if (!isValid) {
            logError("SMS webhook: invalid Twilio signature — rejected");
            return res.status(403).send("Forbidden");
          }

          // ── Extract fields from Twilio payload ─────────────────────
          // Twilio sends: From, To, Body, MessageSid, etc.
          const fromPhone = (req.body.From || "").trim();
          const bodyText = (req.body.Body || "").trim().toUpperCase();
          const rawPayload = JSON.stringify(req.body);

          // ── Classify the event ─────────────────────────────────────
          // STOP keywords: STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT
          // UNSTOP keywords: START, YES, UNSTOP
          // HELP keywords: HELP, INFO
          let eventType = null;

          const stopWords = [
            "STOP",
            "STOPALL",
            "UNSUBSCRIBE",
            "CANCEL",
            "END",
            "QUIT",
          ];
          const unstopWords = ["START", "YES", "UNSTOP"];
          const helpWords = ["HELP", "INFO"];

          if (stopWords.includes(bodyText)) eventType = "STOP";
          else if (unstopWords.includes(bodyText)) eventType = "UNSTOP";
          else if (helpWords.includes(bodyText)) eventType = "HELP";

          if (!eventType) {
            // ── Shift code / CHECK handler ─────────────────────────
            // Find the volunteer by phone before doing anything.
            const smsVol = await db.findVolunteerIdByPhone(fromPhone);

            // Volunteer not in system — ignore silently
            if (!smsVol) {
              res.set("Content-Type", "text/xml");
              return res.send(
                `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
              );
            }

            // Today in the convention's time zone (lib/conventionTime.js)
            const easternToday = conventionToday(new Date(), await getConventionTimeZone());

            // ── CHECK = arrive / check-in ────────────────────────
            if (bodyText === "CHECK") {
              const shift = await db.getVolunteerActiveShiftToday(
                smsVol.id,
                easternToday,
              );

              if (!shift) {
                res.set("Content-Type", "text/xml");
                return res.send(
                  `<?xml version="1.0" encoding="UTF-8"?><Response>` +
                    `<Message>Albany JW Parking: We don't have you scheduled for a shift today. ` +
                    `Questions? Contact your overseer.</Message></Response>`,
                );
              }

              const checkT15 = await db.hasT15AlertBeenSent(
                smsVol.id,
                shift.shift_id,
              );
              if (!checkT15) {
                res.set("Content-Type", "text/xml");
                return res.send(
                  `<?xml version="1.0" encoding="UTF-8"?><Response>` +
                    `<Message>Albany JW Parking: Thanks! We\u2019ll check you in automatically ` +
                    `when your T-15 reminder goes out. See you soon!</Message></Response>`,
                );
              }

              const checkDayId =
                (await db.getSchedulerDayForVolunteerShift(
                  smsVol.id,
                  shift.shift_id,
                )) ?? shift.convention_day_id;
              await db.upsertAttendance({
                volunteerId: smsVol.id,
                conventionDayId: checkDayId,
                sessionId: shift.session_id,
                shiftId: shift.shift_id,
                attended: true,
                recordedBy: `sms:${fromPhone}`,
              });

              log(
                `SMS CHECK-IN: vol ${smsVol.id} shift ${shift.shift_id} day ${checkDayId}`,
              );
              res.set("Content-Type", "text/xml");
              return res.send(
                `<?xml version="1.0" encoding="UTF-8"?><Response>` +
                  `<Message>Albany JW Parking: Checked in! Thanks for being here, ` +
                  `we've recorded your attendance for ${shift.shift_label}.</Message></Response>`,
              );
            }

            // ── Shift code = confirm attendance ───────────────────
            if (/^[A-Z0-9]{2,8}$/.test(bodyText)) {
              const shift = await db.getVolunteerShiftByCode(
                smsVol.id,
                bodyText,
              );

              if (!shift) {
                // Code doesn't match any of their shifts — ignore silently
                res.set("Content-Type", "text/xml");
                return res.send(
                  `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
                );
              }

              // Confirm RSVP (no-op if already answered)
              await db.confirmShiftRsvpBySms(smsVol.id, shift.shift_id);

              // If shift is today, also mark attended
              const shiftDate = new Date(shift.convention_date)
                .toISOString()
                .slice(0, 10);

              if (shiftDate === easternToday) {
                const codeT15 = await db.hasT15AlertBeenSent(
                  smsVol.id,
                  shift.shift_id,
                );
                if (codeT15) {
                  const codeDayId =
                    (await db.getSchedulerDayForVolunteerShift(
                      smsVol.id,
                      shift.shift_id,
                    )) ?? shift.convention_day_id;
                  await db.upsertAttendance({
                    volunteerId: smsVol.id,
                    conventionDayId: codeDayId,
                    sessionId: shift.session_id,
                    shiftId: shift.shift_id,
                    attended: true,
                    recordedBy: `sms:${fromPhone}`,
                  });
                }
              }

              log(
                `SMS code confirm: vol ${smsVol.id} code ${bodyText} shift ${shift.shift_id}`,
              );
              res.set("Content-Type", "text/xml");
              return res.send(
                `<?xml version="1.0" encoding="UTF-8"?><Response>` +
                  `<Message>Albany JW Parking: Got it! You're confirmed for ` +
                  `${shift.shift_label}. See you there. Reply STOP to opt out.</Message></Response>`,
              );
            }

            // Not a keyword, not a shift code — ignore
            res.set("Content-Type", "text/xml");
            return res.send(
              `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
            );
          }

          // ── Process the event ──────────────────────────────────────
          await db.handleSmsOptOutWebhook({
            phone: fromPhone,
            eventType,
            rawPayload,
          });

          log(`SMS webhook: ${eventType} from ${fromPhone}`);

          // Twilio expects a TwiML response — empty is fine for opt-out
          res.set("Content-Type", "text/xml");
          return res.send(
            `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
          );
        } catch (err) {
          logError("SMS webhook error:", err);
          // Still return 200 so Twilio doesn't retry indefinitely
          res.set("Content-Type", "text/xml");
          return res.send(
            `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
          );
        }
      },
    );
    // ========================================================
    // Public — SMS opt-in stamp (called from RSVP page)
    // ========================================================

    /**
     * POST /invite/opt-in/:token
     * Stamp SMS opt-in on a volunteer when they submit their RSVP.
     * Public route — no session auth, invitation token is the credential.
     * Fire-and-forget from the client — always returns 200.
     */
    app.post("/invite/opt-in/:token", publicRoute("SMS opt-in link (token checked in handler)"), csrfProtection, async (req, res) => {
      const { token } = req.params;
      try {
        const invitation = await db.getInvitationByToken(token);
        if (invitation?.volunteer_id) {
          await db.setVolunteerSmsOptIn(invitation.volunteer_id, "rsvp");
        }
      } catch (err) {
        logError("invite/opt-in POST error:", err);
      }
      return res.json({ success: true });
    });

    // ========================================================
    // Health & 404
    // ========================================================
    /**
     * GET /api/dashboard/shifts?dayId=N
     * Returns a volunteer's slot assignments for one convention day.
     * Used by the home page day-navigator widget.
     */
    app.get("/api/dashboard/shifts", requirePermission("self.viewSchedule"), async (req, res) => {
      if (!req.session?.userId)
        return res
          .status(401)
          .json({ success: false, error: "Not authenticated." });
      const dayId = Number(req.query.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "dayId required." });
      try {
        const shifts = await db.getVolunteerShiftsForDay(
          req.session.userId,
          dayId,
        );
        return res.json({ success: true, shifts });
      } catch (err) {
        logError("dashboard shifts API error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    });

    /**
     * GET /api/dashboard/weather
     * The dashboard weather widget's forecast (3.3.2): fetched by the server
     * from Open-Meteo for the active year's venue (System Variables) and
     * kept in memory (lib/weather.js), so page loads don't call Open-Meteo
     * and a short outage shows the last forecast (stale: true).
     *
     * Response: { success, city, current, daily, fetchedAt, stale }, or
     * 503 { success: false } when there is no forecast to show.
     */
    app.get("/api/dashboard/weather", signedInRoute("dashboard weather (checked in handler)"), async (req, res) => {
      if (!req.session?.userId)
        return res
          .status(401)
          .json({ success: false, error: "Not authenticated." });
      try {
        const venue = await db.getActiveConventionVenue().catch((err) => {
          logError("dashboard weather venue read error:", err);
          return null;
        });
        const weather = await getDashboardWeather(venue);
        if (!weather)
          return res
            .status(503)
            .json({ success: false, error: "Weather unavailable." });
        return res.json({ success: true, ...weather });
      } catch (err) {
        logError("dashboard weather API error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    });

    // ── Tour dismissal API ──────────────────────────────────────

    /**
     * GET /api/tours/status
     * Returns the list of tour IDs this user has dismissed.
     * Used by tourBase.js to decide whether to show the first-visit prompt.
     */
    app.get("/api/tours/status", signedInRoute("tour prompts (empty when signed out)"), async (req, res) => {
      if (!req.session?.userId) return res.json({ dismissed: [] });
      try {
        const dismissed = await db.getTourDismissals(req.session.userId);
        return res.json({ dismissed });
      } catch (err) {
        logError("Tour status error:", err);
        return res.json({ dismissed: [] });
      }
    });

    /**
     * POST /api/tours/dismiss
     * Permanently dismisses a tour prompt for the logged-in user.
     * Body: { tourId: string } — the tour key, or '_all' to disable all prompts.
     */
    app.post("/api/tours/dismiss", signedInRoute("dismiss a tour prompt (checked in handler)"), express.json(), csrfProtection, async (req, res) => {
      if (!req.session?.userId) {
        return res.status(401).json({ error: "Not logged in" });
      }
      const { tourId } = req.body;
      if (!tourId || typeof tourId !== "string" || tourId.length > 50) {
        return res.status(400).json({ error: "Invalid tour ID" });
      }
      try {
        await db.dismissTour(req.session.userId, tourId);
        return res.json({ ok: true });
      } catch (err) {
        logError("Tour dismiss error:", err);
        return res.status(500).json({ error: "Failed" });
      }
    });

    /**
     * GET /privacy
     * Renders the Privacy Policy page (public, no auth required).
     */
    app.get("/privacy", publicRoute("privacy policy"), (req, res) => {
      res.render("privacy");
    });

    /**
     * GET /terms
     * Renders the Terms of Service page (public, no auth required).
     */
    app.get("/terms", publicRoute("terms of use"), (req, res) => {
      res.render("terms");
    });

    // The body stays exactly "OK" (deploy.sh and the load balancer check it);
    // X-Jobs-Leader says whether this copy runs the background jobs (3.32.0).
    app.get("/health", publicRoute("health check"), (req, res) => {
      res.set("X-Jobs-Leader", jobsLeader?.isLeader() ? "true" : "false");
      res.send("OK");
    });

    app.use((req, res) => {
      if (wantsJson(req)) {
        return res.status(404).json({ success: false, error: "Not found." });
      }
      res.status(404);
      res.render("404", { url: req.originalUrl });
    });

    // ========================================================
    // Global Error Handler
    // Must be registered after all routes and the 404 handler.
    // Four-argument signature is required for Express to treat
    // this as an error-handling middleware.
    // ========================================================

    /**
     * Determine whether a request is an AJAX/JSON API call rather than a
     * full-page navigation, so the error handler can respond with JSON
     * instead of an HTML render. Without this, a CSRF/session expiry on
     * an AJAX endpoint (e.g. attendance check-in, crew toggles) returns
     * an HTML page that client-side `res.json().catch(() => ({}))` calls
     * silently swallow — the save just quietly fails with no visible cause.
     *
     * @param {import("express").Request} req
     * @returns {boolean}
     */
    function _wantsJsonError(req) {
      return wantsJson(req);
    }

    /**
     * Global error handler.
     * Handles CSRF token expiry with a user-friendly re-render (or a JSON
     * error for AJAX/API callers). All other errors are logged and
     * surfaced as a 500 (JSON for AJAX/API callers, the styled error page
     * otherwise — res.errorPage(), middleware/errorPage.js).
     * @param {any} err
     * @param {import("express").Request} req
     * @param {import("express").Response} res
     * @param {import("express").NextFunction} next
     */
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
      if (err.code === "EBADCSRFTOKEN") {
        logError("CSRF token invalid or expired:", req.method, req.path);

        if (_wantsJsonError(req)) {
          return res.status(403).json({
            success: false,
            error: "Your session expired. Please refresh and try again.",
          });
        }

        // Re-render whichever page the user was on with a clear message.
        // We attempt to match the originating path to avoid dumping them
        // on a random error page. Falls back to a plain 403 if the view
        // can't be inferred.
        const path = req.path;

        if (path.startsWith("/submit-emailPass") || path === "/email-pass") {
          return res.status(403).render("emailPass", {
            csrfToken: req.csrfToken(),
            email: "",
            error: "Your session expired. Please try again.",
          });
        }

        if (
          path.startsWith("/submit-nonProfileInfo") ||
          path === "/nonProfile"
        ) {
          return res.status(403).render("nonProfile", {
            csrfToken: req.csrfToken(),
            error: "Your session expired. Please try again.",
          });
        }

        if (
          path.startsWith("/submit-volunteerInfo") ||
          path === "/volunteerIn"
        ) {
          return res.status(403).render("volunteerIn", {
            csrfToken: req.csrfToken(),
            disableNameFields: !!req.session?.disableNameFields,
            hasActiveRegistration: !!req.session?.registrationId,
            error: "Your session expired. Please try again.",
          });
        }

        // Fallback for any other CSRF-protected route. (Before 3.1.1 this
        // rendered the 404 page, which showed "Page Not Found".)
        return res.errorPage(403, "Your session expired. Please go back, refresh the page and try again.", {
          title: "Session expired",
          icon: "fa-clock-rotate-left",
        });
      }

      // All other errors
      logError("Unhandled error:", err);

      if (_wantsJsonError(req)) {
        return res
          .status(500)
          .json({ success: false, error: "Server error." });
      }

      if (typeof res.errorPage === "function") {
        return res.errorPage(500, "An unexpected error occurred. Please try again.");
      }
      res.status(500).send("An unexpected error occurred. Please try again.");
    });

    // ========================================================
    // Start Server
    // ========================================================

    server.listen(PORT, HOST, () =>
      log(`Server running at http://${HOST}:${PORT}`),
    );

    await initTwilio();
    startExternalServiceWatchdog();

    // Load the active convention year now so the SharePoint folder getters
    // (distributionFolderPath) and the Maps sync use it from the first run.
    log(`Active convention year: ${await getActiveYear()}.`);
    // Warm the convention time zone so synchronous callers have it.
    log(`Convention time zone: ${await getConventionTimeZone()}.`);

    // Background jobs run in a fixed production context for department 1
    // (Parking); their timers keep it. They move to one run per active
    // department together with row-level security (phase 2c) — looping now,
    // while queries aren't filtered by department, would repeat every send.
    //
    // 3.32.0: with two copies of the app (two app VMs behind the load
    // balancer), only the copy holding the jobs-leader lock in Valkey runs
    // them; the other takes over within 45 s if the leader stops.
    const startBackgroundJobs = () => {
      alertScheduler = runAsDepartment(DEFAULT_DEPARTMENT_ID, () => startAlertScheduler({
        accountSid: config.TWILIO_ACCOUNT_SID,
        authToken: config.TWILIO_AUTH_TOKEN,
        messagingSid: config.TWILIO_MSG_SID,
        logError,
      }));
      log("Shift alert scheduler started.");

      grantExpiryHandle = startGrantExpiry();
      log("Grant expiry job started.");

      mapsSyncHandle = runAsDepartment(DEFAULT_DEPARTMENT_ID, () => startMapsSyncInterval({
        graphConfig: {
          tenantId: config.GRAPH_TENANT_ID,
          clientId: config.GRAPH_CLIENT_ID,
          clientSecret: config.GRAPH_CLIENT_SECRET,
          driveUser:
            config.GRAPH_DRIVE_USER ||
            "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
          // Read at publish time: "{year}" follows the active convention year.
          get folderPath() {
            return distributionFolderPath(config.GRAPH_FOLDER_PATH);
          },
        },
        intervalMs: 30 * 60 * 1000,
      }));
      log("Maps sync interval started.");
    };

    const stopBackgroundJobs = () => {
      if (alertScheduler) alertScheduler.stop();
      if (grantExpiryHandle) grantExpiryHandle.stop();
      if (mapsSyncHandle) mapsSyncHandle.stop();
      alertScheduler = null;
      grantExpiryHandle = null;
      mapsSyncHandle = null;
      log("Background jobs stopped.");
    };

    jobsLeader = startJobsLeader({
      client: valkeyClient,
      onAcquire: startBackgroundJobs,
      onLose: stopBackgroundJobs,
      log,
      logError,
    });
  } catch (err) {
    logError("Failed to start server:", err);
    // eslint-disable-next-line no-process-exit
    process.exit(1);
  }
})();

// Graceful shutdown: stop this copy's jobs and hand the jobs-leader lock
// to the other copy at once (3.32.0), then stop serving.
async function shutdown() {
  stopDbUpdate();
  if (jobsLeader) {
    await jobsLeader.stop();
  } else {
    if (alertScheduler) alertScheduler.stop();
    if (grantExpiryHandle) grantExpiryHandle.stop();
    if (mapsSyncHandle) mapsSyncHandle.stop();
  }
  server.close(() => process.exit(0));
}
process.on("SIGINT", () => { shutdown(); });
process.on("SIGTERM", () => { shutdown(); });
