// routes/accountRoutes.js
import express from "express";
import { tidyCongregation } from "../lib/congregations.js";
import { publicRoute, signedInRoute } from "../middleware/publicRoute.js";
import { requirePermission, sessionCan } from "../middleware/requirePermission.js";
import sql from "mssql";

import {
  exec,
  updateUserContact,
  updateUserPersonal,
  updateUserCongregation,
  updateUserSpiritual,
  updateUserNotes,
  updateUserPassword,
  getCongregations,
  getVolunteerForContinueRegistration,
  updateSecurityAttemptCount,
  markVolunteerCompromised,
  finalizeContinueRegistration,
  getVolunteerByEmailNonArchived,
  isBasicAccountsEnabled,
  getOwnVolunteerRecord,
  getVolunteerCrews,
  getVolunteerRsvpHistory,
  getConventionDays,
  getBlackoutsForVolunteer,
  createBlackout,
  deleteBlackoutForVolunteer,
  getActiveMagicLoginTokenByHash,
  touchMagicLoginToken,
  getDepartmentMemberships,
  getActiveDepartments,
  setLastDepartment,
} from "../lib/dbSync.js";
import { DEFAULT_DEPARTMENT_ID, withScope } from "../lib/sql.js";
import { loadSessionPermissions } from "../lib/positions.js";
import { verifyPassword, hashPassword, isOldTemporaryPassword } from "../lib/passwordVer.js";
import { requireEmailedLink, emailAddressChange } from "../lib/accountMessages.js";
import {
  phoneKey,
  emailKey,
  isUsableEmail,
  findContactConflicts,
  checkContactChange,
  isDuplicateError,
} from "../lib/contactChecks.js";
import {
  makeEmailChangeToken,
  readEmailChangeToken,
  isEmailChangeCurrent,
  applyEmailChange,
} from "../lib/emailChange.js";
import { hashMagicLinkToken } from "../lib/magicLinkToken.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { googleAuthRouter } from "./googleAuthRoutes.js";
import { isGoogleSignInOn } from "../lib/googleAuth.js";
import { getGoogleConnection } from "../lib/googleAccounts.js";

import { INCOMPATIBILITIES } from "../src/config/privilegeRules.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { getConventionTimeZoneSync } from "../lib/conventionTime.js";

/**
 * Factory: build router that handles login + my-account.
 *
 * Usage in index.js:
 *   app.use("/", loginRouter({ csrfProtection, logError, accountSenders }));
 *
 * @param {{
 *   csrfProtection: import("csurf").RequestHandler;
 *   logError?: (...args: any[]) => void;
 *   accountSenders: import("../lib/accountMessages.js").AccountSenders;
 * }} deps - Dependencies injected from index.js.
 * @returns {import("express").Router} Configured Express router.
 */
export function loginRouter({ csrfProtection, logError, accountSenders }) {
  const router = express.Router();

  /**
   * Derive the "edited by" identity for audit fields.
   *
   * Priority:
   *  1. `req.session.userEmail` (set at login)
   *  2. `req.body.email` (if present)
   *  3. `"self-service"` fallback
   *
   * @param {import("express").Request} req
   * @returns {string}
   */
  function getEditedBy(req) {
    if (req.session.userEmail) return req.session.userEmail;
    if (req.body && req.body.email) return req.body.email;
    return "self-service";
  }

  /**
   * Middleware: require authenticated user (session.userId).
   * Redirects to /login if not authenticated.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {import("express").NextFunction} next
   * @returns {void}
   */
  function requireAuth(req, res, next) {
    if (!req.session.userId) {
      if (req.method === "GET") {
        req.session.returnTo = req.originalUrl;
      }
      return res.redirect("/login");
    }
    next();
  }

  /**
   * Pick the department a signed-in person starts in: their last department
   * when they are still a member of it, otherwise their first membership.
   * (_establishSession() also returns a convention admin to their last
   * department when they aren't a member of it.)
   *
   * @param {import("../lib/dbSync.js").DepartmentMembership[]} memberships
   * @param {number|null} lastDepartmentId
   * @returns {import("../lib/dbSync.js").DepartmentMembership|null}
   */
  function _pickCurrentMembership(memberships, lastDepartmentId) {
    if (!memberships.length) return null;
    return (
      memberships.find((m) => m.departmentId === lastDepartmentId) ||
      memberships[0]
    );
  }

  /**
   * Store the person's positions, effective permissions and permission
   * stamp for the current department in the session (multi-department
   * phases 3c-3d; lib/positions.js loadSessionPermissions()). Their
   * positions are first brought in step with their role and extra_* flags.
   *
   * A failure is logged and never blocks signing in or switching: the
   * person is left with no catalogue permissions and a null stamp, and
   * middleware/permissionStamp.js tries again on their next request.
   *
   * @param {import("express").Request} req
   * @returns {Promise<void>}
   */
  async function _loadPositions(req) {
    try {
      await loadSessionPermissions(req.session, "sign-in");
    } catch (err) {
      (logError || console.error)("[accountRoutes] could not load positions:", err);
    }
  }

  /**
   * Establish an authenticated session for a volunteer record, shared
   * by both password login and magic-link login so the two paths
   * can never drift out of sync.
   *
   * Multi-department (phase 2b-2): the person works in one department at a
   * time; their access there comes from their positions (_loadPositions,
   * phase 3d). Since 3d-8 the old role, permission matrix and extra_* flags
   * are no longer put in the session. Someone with no membership is signed
   * in to department 1 so they are never locked out; that is logged.
   *
   * @param {import("express").Request} req
   * @param {{
   *   id: number, email: string, firstName: string, lastName: string,
   *   registration_status: string|null,
   * }} user
   * @returns {Promise<void>}
   */
  async function _establishSession(req, user) {
    function makeInitials(first, last) {
      const f = (first || "").trim();
      const l = (last || "").trim();
      if (!f && !l) return null;
      const fi = f ? f[0].toUpperCase() : "";
      const li = l ? l[0].toUpperCase() : "";
      return fi + li || null;
    }

    const initials = makeInitials(user.firstName, user.lastName);
    req.session.userId = user.id;
    req.session.userEmail = user.email;
    req.session.userInitials = initials;
    req.session.firstName = user.firstName || "";
    req.session.lastName = user.lastName || "";
    // ── Department membership → current department and role ──────────
    const { isConventionAdmin, lastDepartmentId, memberships } =
      await getDepartmentMemberships(user.id);
    let current = _pickCurrentMembership(memberships, lastDepartmentId);

    // A convention admin may work in any active department, member or not
    // (the department switcher offers them all), so return them to the last
    // one they used even when they aren't a member of it.
    if (isConventionAdmin && lastDepartmentId && current?.departmentId !== lastDepartmentId) {
      const { options } = await _departmentOptions(user.id);
      const last = options.find((o) => o.id === lastDepartmentId);
      if (last) current = { departmentId: last.id, departmentName: last.name };
    }

    if (!current) {
      (logError || console.error)(
        `[accountRoutes] volunteer ${user.id} has no department membership — signing in as REGISTERED in department ${DEFAULT_DEPARTMENT_ID}.`,
      );
    }

    req.session.isConventionAdmin = isConventionAdmin;
    req.session.departmentId = current?.departmentId ?? DEFAULT_DEPARTMENT_ID;
    req.session.departmentName = current?.departmentName ?? null;
    req.session.memberships = memberships.map((m) => ({
      id: m.departmentId,
      name: m.departmentName,
      slug: m.departmentSlug,
    }));
    // This request started signed out (system scope); switch its context
    // now so the rest of the login runs in the person's department.
    if (req.requestContext) {
      req.requestContext.departmentId = req.session.departmentId;
      req.requestContext.scope = "department";
    }

    req.session.registrationStatus = user.registration_status || null;


    // Restricted scheduler category access (session.sensitiveCategories) is
    // set with the permissions below, from crews.viewRestricted (phase 3d-4).

    // Positions and effective permissions (phase 3c; enforced from 3d)
    await _loadPositions(req);

    // Login success → clear any leftover pendingEmail
    req.session.pendingEmail = null;
    req.session.loginSuccess = true;
  }

  // Normalize phone like phoneVer.js "digitsOnly": strip non-digits only.
  function normalizePhone(p) {
    return (p || "").replace(/\D+/g, "");
  }

  // Determine next registration step based on last_step
  function getNextRegistrationStep(lastStep) {
    switch ((lastStep || "").trim()) {
      case "":
      case null:
      case undefined:
      case "emailPass":
        return "/volunteerIn";
      case "nonProfile":
        return "/nonProfile";
      case "volunteerIn":
        return "/personalInfo";
      case "personalInfo":
        return "/congregationInfo";
      case "congregationInfo":
        return "/spiritualInfo";
      case "spiritualInfo":
        return "/notes";
      case "notes":
        return "/volunteerSummary";
      case "formSummary":
        return "/volunteerSummary";
      default:
        return "/volunteerIn";
    }
  }

  /**
   * Format raw RSVP history rows for display in myAccount.ejs.
   * Converts raw DB values to pre-formatted display strings so EJS
   * contains no logic.
   *
   * @param {Array<object>} rows - Raw rows from getVolunteerRsvpHistory.
   * @returns {Array<object>} Rows augmented with display-ready string fields.
   */
  function formatRsvpHistory(rows) {
    /**
     * Format a MSSQL TIME column (epoch-anchored Date) to "h:MM".
     * @param {Date|string|null} val
     * @returns {string}
     */
    function fmtTime(val) {
      if (!val) return "";
      const d = new Date(val);
      const h = d.getUTCHours();
      const m = String(d.getUTCMinutes()).padStart(2, "0");
      return `${h % 12 || 12}:${m}`;
    }

    /**
     * Format a MSSQL TIME column to "AM" or "PM".
     * @param {Date|string|null} val
     * @returns {string}
     */
    function fmtAmPm(val) {
      if (!val) return "";
      return new Date(val).getUTCHours() >= 12 ? "PM" : "AM";
    }

    const channelMap = { email: "Email", sms: "SMS", both: "Email & SMS" };
    const responseMap = { yes: "Yes", no: "No", maybe: "Maybe" };

    return rows.map((r) => {
      // Convention date: "Fri, Jul 11"
      const conventionDateFmt = r.convention_date
        ? new Date(r.convention_date).toLocaleDateString("en-US", {
            weekday: "short",
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          })
        : "—";

      // Shift time: "8:00–10:00 AM" or "8:00 AM–12:00 PM"
      let shiftTimeFmt = null;
      if (r.shift_start && r.shift_end) {
        const startAp = fmtAmPm(r.shift_start);
        const endAp = fmtAmPm(r.shift_end);
        shiftTimeFmt =
          startAp === endAp
            ? `${fmtTime(r.shift_start)}–${fmtTime(r.shift_end)} ${endAp}`
            : `${fmtTime(r.shift_start)} ${startAp}–${fmtTime(r.shift_end)} ${endAp}`;
      }

      // Last sent: "Jul 10" (the day in the convention's time zone; the
      // server's own zone is UTC in production)
      const tz = getConventionTimeZoneSync();
      const lastSentFmt = r.last_sent_at
        ? new Date(r.last_sent_at).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            timeZone: tz,
          })
        : "—";

      // Responded at: "Jul 11" or "—"
      const respondedAtFmt = r.responded_at
        ? new Date(r.responded_at).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            timeZone: tz,
          })
        : "—";

      return {
        ...r,
        conventionDateFmt,
        shiftDisplay: r.shift_label || "Full Day",
        shiftTimeFmt,
        lastSentFmt,
        respondedAtFmt,
        channelDisplay: channelMap[r.channel] || r.channel,
        responseDisplay: r.response
          ? responseMap[r.response] || r.response
          : "Pending",
      };
    });
  }
  // Render the global "account disabled" page
  function renderAccountDisabled(req, res) {
    return res.render("authentication_and_accounts/accountDisabled", {
      csrfToken: req.csrfToken(),
      message:
        "This account is locked after too many tries. Please sign up again, or ask your overseer for help.",
      signUpUrl: "/email-pass",
    });
  }

  // Sign in with Google (3.25.0): same session code as a password sign-in.
  router.use(
    googleAuthRouter({
      csrfProtection,
      requireAuth,
      establishSession: _establishSession,
      renderAccountDisabled,
      logError,
      accountSenders,
    }),
  );

  // ===========================
  // Continue/Upgrade Routes
  // ===========================
  // Show choice when an email exists in DB but no password is stored.
  // User can choose to continue without an account or upgrade to a full account.
  // Show choice when an email exists in DB but no password is stored.
  // User can choose to continue without an account or upgrade to a full account.
  router.get("/chooseContinueOrUpgrade", publicRoute("registration: continue or upgrade choice"), csrfProtection, async (req, res) => {
    const error =
      typeof req.query.error === "string" && req.query.error.trim()
        ? req.query.error.trim()
        : null;

    // Must come from a login that set pendingEmail
    if (!req.session.pendingEmail) {
      return res.redirect("/login");
    }

    res.render("authentication_and_accounts/chooseContinueOrUpgrade", {
      csrfToken: req.csrfToken(),
      error,
      // 3.14.0: without basic accounts only the upgrade is offered.
      basicAccountsEnabled: await isBasicAccountsEnabled(),
    });
  });

  // AUTO-RESUME: /continue-registration/auto
  router.get("/continue-registration/auto", requireAuth, signedInRoute("resume own draft registration"), async (req, res) => {
    try {
      const userId = req.session.userId;
      if (!userId) return res.redirect("/login");

      const user = await getVolunteerForContinueRegistration(userId);
      if (!user) return res.redirect("/volunteerIn");

      // Compromised accounts get the locked-out screen
      if (user.account_status === "compromised") {
        return res.render("continueRegistration", {
          csrfToken: req.csrfToken(),
          disabled: true,
          requireName: false,
          requirePhoneConfirm: false,
          firstName: "",
          lastName: "",
          suffix: "",
          digits: "",
          nameStatus: "",
          phoneStatus: "",
        });
      }

      // If no draft exists, start new registration
      if (!user.last_step || user.registration_status === "new") {
        return res.redirect("/volunteerIn");
      }

      // If registration already completed
      if (user.registration_status === "completed") {
        // if they have account, redirect home
        if (req.session.userEmail) {
          return res.redirect("/my-account");
        }
        // non-registered? Show summary page
        return res.redirect("/volunteerSummary");
      }
      // Restore the existing registration_id into session so
      // requireDraft guards on subsequent steps don't kick the
      // user back to /email-pass.
      if (user.registration_id) {
        req.session.registrationId = user.registration_id;
        req.session.disableNameFields = true;
      }

      const nextStep = getNextRegistrationStep(user.last_step);

      // Non-registered users have no login credentials so mid-flow
      // resume is unreliable. Restart their draft from the beginning.
      if (nextStep === "/nonProfile") {
        req.session.disableNameFields = null;
        return res.redirect("/nonProfile?resume=1");
      }

      return res.redirect(nextStep);
    } catch (err) {
      logError("Auto-resume continue-registration failed:", err);
      return res.redirect("/volunteerIn");
    }
  });
  router.get("/continue-registration", publicRoute("registration: continue a draft (verified in handler)"), csrfProtection, async (req, res) => {
    if (!req.session.userId) {
      return res.redirect("/login");
    }

    try {
      const user = await getVolunteerForContinueRegistration(
        req.session.userId,
      );
      if (!user) {
        return res.redirect("/login");
      }

      if (user.account_status === "compromised") {
        return renderAccountDisabled(req, res);
      }

      const requireName = !user.firstName && !user.lastName;
      const requirePhoneConfirm = !user.phone;

      return res.render("authentication_and_accounts/continueRegistration", {
        csrfToken: req.csrfToken(),
        requireName,
        requirePhoneConfirm,
        error: null,
        success: null,
      });
    } catch (err) {
      (logError || console.error)("[continue-registration GET] error:", err);
      return res.errorPage(500, "Server error");
    }
  });

  router.post("/continue-registration", publicRoute("registration: continue a draft (verified in handler)"), csrfProtection, async (req, res) => {
    if (!req.session.userId) {
      return res.redirect("/login");
    }

    const {
      firstName,
      lastName,
      suffix,
      phone,
      confirmPhone,
      requireName: requireNameFlag,
      requirePhoneConfirm: requirePhoneConfirmFlag,
    } = req.body;

    const requireName = requireNameFlag === "true";
    const requirePhoneConfirm = requirePhoneConfirmFlag === "true";

    try {
      const user = await getVolunteerForContinueRegistration(
        req.session.userId,
      );
      if (!user) {
        return res.redirect("/login");
      }

      if (user.account_status === "compromised") {
        return renderAccountDisabled(req, res);
      }

      let attempts = user.security_attempt_count || 0;

      //
      // 1) NAME LOGIC
      //
      if (requireName) {
        // DB has no name yet — we are *creating* the name
        if (!firstName?.trim() || !lastName?.trim()) {
          return res.render(
            "authentication_and_accounts/continueRegistration",
            {
              csrfToken: req.csrfToken(),
              error: "Please enter your first and last name.",
              success: null,
              requireName: true,
              requirePhoneConfirm,
            },
          );
        }
        // No comparison for create
      } else {
        // DB already has a name — we must verify it
        const submittedFirst = (firstName || "").trim().toLowerCase();
        const submittedLast = (lastName || "").trim().toLowerCase();
        const submittedSuffix = (suffix || "").trim().toLowerCase();

        const dbFirst = (user.firstName || "").trim().toLowerCase();
        const dbLast = (user.lastName || "").trim().toLowerCase();
        const dbSuffix = (user.suffix || "").trim().toLowerCase();

        const firstOk = submittedFirst === dbFirst;
        const lastOk = submittedLast === dbLast;
        const suffixOk = dbSuffix ? submittedSuffix === dbSuffix : true;

        if (!firstOk || !lastOk || !suffixOk) {
          attempts += 1;

          if (attempts >= 3) {
            await markVolunteerCompromised(user.id);
            return renderAccountDisabled(req, res);
          }

          await updateSecurityAttemptCount(user.id, attempts);

          return res.render(
            "authentication_and_accounts/continueRegistration",
            {
              csrfToken: req.csrfToken(),
              error: "Name does not match our records. Please try again.",
              success: null,
              requireName: false,
              requirePhoneConfirm,
            },
          );
        }
      }

      //
      // 2) PHONE LOGIC
      //
      const normalizedPhone = normalizePhone(phone);

      if (!normalizedPhone) {
        return res.render("authentication_and_accounts/continueRegistration", {
          csrfToken: req.csrfToken(),
          error: "Please enter your phone number.",
          success: null,
          requireName,
          requirePhoneConfirm,
        });
      }

      if (requirePhoneConfirm) {
        // No phone on file — we are creating a new phone and need confirmation
        const normalizedConfirm = normalizePhone(confirmPhone);
        if (!normalizedConfirm || normalizedConfirm !== normalizedPhone) {
          return res.render(
            "authentication_and_accounts/continueRegistration",
            {
              csrfToken: req.csrfToken(),
              error: "Phone numbers do not match.",
              success: null,
              requireName,
              requirePhoneConfirm: true,
            },
          );
        }
        // OK: we'll save normalizedPhone as the new phone.
      } else {
        // DB already has a phone — verify single entry against it
        const normalizedDbPhone = normalizePhone(user.phone);

        if (normalizedPhone !== normalizedDbPhone) {
          attempts += 1;

          if (attempts >= 3) {
            await markVolunteerCompromised(user.id);
            return renderAccountDisabled(req, res);
          }

          await updateSecurityAttemptCount(user.id, attempts);

          return res.render(
            "authentication_and_accounts/continueRegistration",
            {
              csrfToken: req.csrfToken(),
              error: "Phone does not match our records.",
              success: null,
              requireName,
              requirePhoneConfirm: false,
            },
          );
        }
        // OK: phone matches DB.
      }

      //
      // 3) UPDATE DB (name/phone/last_step + reset attempts)
      //
      const nextPath = getNextRegistrationStep(user.last_step); // e.g., "/personalInfo"
      const nextStep = nextPath.startsWith("/") ? nextPath.slice(1) : nextPath;

      await finalizeContinueRegistration({
        id: user.id,
        requireName,
        requirePhoneConfirm,
        firstName: firstName || null,
        lastName: lastName || null,
        suffix: suffix || null,
        normalizedPhone,
        nextStep, // e.g., "personalInfo"
      });

      //
      // 4) Redirect to the correct next step
      //
      return res.redirect(nextPath);
    } catch (err) {
      (logError || console.error)("[continue-registration POST] error:", err);
      return res
        .status(500)
        .render("authentication_and_accounts/continueRegistration", {
          csrfToken: req.csrfToken(),
          error: "Server error. Please try again.",
          success: null,
          requireName: true,
          requirePhoneConfirm: true,
        });
    }
  });

  // Continue registration WITHOUT creating a password (non-registered path)
  router.post("/continue-without-account", publicRoute("registration without an account"), csrfProtection, async (req, res) => {
    // Get the email securely from session, set in the login route
    const trimmedEmail = (req.session.pendingEmail || "").trim().toLowerCase();

    if (!trimmedEmail) {
      return res.render("authentication_and_accounts/chooseContinueOrUpgrade", {
        csrfToken: req.csrfToken(),
        error: "Your session has expired. Please sign in again.",
      });
    }

    try {
      // Basic accounts off (3.14.0): continuing without a password is closed.
      if (!(await isBasicAccountsEnabled())) {
        return res.render("authentication_and_accounts/chooseContinueOrUpgrade", {
          csrfToken: req.csrfToken(),
          error: "Every account now needs a password. Choose Upgrade Account to set one.",
          basicAccountsEnabled: false,
        });
      }

      // Use dbSync helper instead of inline SQL
      const user = await getVolunteerByEmailNonArchived(trimmedEmail);

      // No matching draft/nonregistered record
      if (!user) {
        return res.render(
          "authentication_and_accounts/chooseContinueOrUpgrade",
          {
            csrfToken: req.csrfToken(),
            error:
              "We couldn't locate your draft registration. Please start a new one.",
          },
        );
      }

      // If account was compromised, block completely
      if (user.account_status === "compromised") {
        req.session.pendingEmail = null;
        return renderAccountDisabled(req, res);
      }

      // Non-registered continuation: do NOT treat this as a logged-in account
      req.session.userId = user.id; // needed for registration editing
      req.session.userEmail = null; // ensures edits are treated as non-registered
      req.session.nonRegistered = true; // flag used by your nonProfile flow

      // This email is now "used" for this continuation; clear it from session
      req.session.pendingEmail = null;

      const nextStep = getNextRegistrationStep(user.last_step);
      return res.redirect(nextStep);
    } catch (err) {
      (logError || console.error)(
        "[accountRoutes] continue-without-account error:",
        err,
      );
      return res
        .status(500)
        .render("authentication_and_accounts/chooseContinueOrUpgrade", {
          csrfToken: req.csrfToken(),
          error: "Server error. Please try again.",
        });
    }
  });
  // ===========================================================
  // UPGRADE TO ACCOUNT (an email with no password gets a set-password link)
  // Uses email stored in session.pendingEmail (secure, not in HTML/URL)
  // ===========================================================
  router.post("/upgrade-to-account", publicRoute("registration: upgrade to an account"), csrfProtection, async (req, res) => {
    const pendingEmail = (req.session.pendingEmail || "").trim().toLowerCase();

    if (!pendingEmail) {
      return res.render("authentication_and_accounts/chooseContinueOrUpgrade", {
        csrfToken: req.csrfToken(),
        error: "Your session has expired. Please sign in again.",
      });
    }

    try {
      // Use dbSync helper instead of inline SQL
      const user = await getVolunteerByEmailNonArchived(pendingEmail);

      if (!user) {
        return res.render(
          "authentication_and_accounts/chooseContinueOrUpgrade",
          {
            csrfToken: req.csrfToken(),
            error:
              "We couldn't locate your draft registration. Please start again or sign up.",
          },
        );
      }

      if (user.account_status === "compromised") {
        req.session.pendingEmail = null;
        return renderAccountDisabled(req, res);
      }

      // If a password already exists, this path shouldn't be used
      if (user.passwordHash) {
        req.session.pendingEmail = null;
        return res.redirect("/login");
      }

      // Valid draft/partial account with no password (3.23.0): knowing the
      // email isn't proof it's theirs, so the link goes to that address.
      req.session.pendingEmail = null;
      const result = await requireEmailedLink(req, {
        volunteer: user,
        pageKey: "account.link_sent",
        senders: accountSenders,
      });
      return res.status(result.status).render("authentication_and_accounts/accountLinkSent", {
        sent: result.sent,
        message: result.message,
      });
    } catch (err) {
      (logError || console.error)("[upgrade-to-account] error:", err);
      return res.render("authentication_and_accounts/chooseContinueOrUpgrade", {
        csrfToken: req.csrfToken(),
        error: "Server error. Please try again.",
      });
    }
  });

  // ===========================
  // LOGIN ROUTES
  // ===========================
  router.get("/login", publicRoute("sign-in page"), csrfProtection, (req, res) => {
    const loginSuccess = req.session.loginSuccess || false;
    req.session.loginSuccess = null; // clear flash flag

    res.render("authentication_and_accounts/login", {
      csrfToken: req.csrfToken(),
      error: null,
      email: "",
      loginSuccess,
    });
  });

  /**
   * Failed sign-ins: at most 10 per email from one IP, and 50 per IP across
   * all emails, in 15 minutes. Only failures count; a successful sign-in
   * clears that email's count.
   */
  const loginFailuresByEmail = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
  const loginFailuresByIp = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 50 });

  router.post("/login", publicRoute("sign-in"), csrfProtection, async (req, res) => {
    const { email, password } = req.body || {};
    const trimmedEmail = (email || "").trim().toLowerCase();
    const rawPassword = password || "";

    if (!trimmedEmail || !rawPassword) {
      return res.status(400).render("authentication_and_accounts/login", {
        csrfToken: req.csrfToken(),
        error: "Please enter both email and password.",
        email: trimmedEmail,
        loginSuccess: false,
      });
    }

    const ipKey = req.ip || "unknown";
    const emailKey = `${ipKey}|${trimmedEmail}`;

    /**
     * Count a failed sign-in for this email and IP.
     * @returns {void}
     */
    const recordFailure = () => {
      loginFailuresByEmail.hit(emailKey);
      loginFailuresByIp.hit(ipKey);
    };

    const limit = [loginFailuresByEmail.check(emailKey), loginFailuresByIp.check(ipKey)]
      .find((r) => r.limited);
    if (limit) {
      const minutes = Math.ceil(limit.retryAfterSeconds / 60);
      res.set("Retry-After", String(limit.retryAfterSeconds));
      return res.status(429).render("authentication_and_accounts/login", {
        csrfToken: req.csrfToken(),
        error: `Too many sign-in attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
        email: trimmedEmail,
        loginSuccess: false,
      });
    }

    try {
      const result = await exec(
        `
      SELECT TOP (1)
        id,
        email,
        firstName,
        lastName,
        passwordHash,
        passwordSalt,
        passwordIter,
        passwordAlgo,
        registration_status,
        last_step,
        account_status
      FROM dbo.volunteer_in
      WHERE LOWER(email) = @email
        AND accountType = 'registered'
        AND registration_status NOT IN ('archived', 'deleted');
      `,
        (reqSql) => {
          reqSql.input("email", sql.NVarChar(255), trimmedEmail);
        },
      );

      const user = result.recordset?.[0];

      // No matching account at all → invalid
      if (!user) {
        recordFailure();
        return res.status(401).render("authentication_and_accounts/login", {
          csrfToken: req.csrfToken(),
          error: "Invalid email or password.",
          email: trimmedEmail,
          loginSuccess: false,
        });
      }

      // Compromised accounts are globally locked
      if (user.account_status === "compromised") {
        return renderAccountDisabled(req, res);
      }

      // Email exists in DB but NO password stored yet → go to choose-continue-or-upgrade
      if (!user.passwordHash) {
        req.session.pendingEmail = trimmedEmail;
        return res.redirect("/chooseContinueOrUpgrade");
      }

      // Normal password verification
      const isValid = verifyPassword(rawPassword, {
        hash: user.passwordHash,
        salt: user.passwordSalt,
        iterations: user.passwordIter,
        algo: user.passwordAlgo,
      });

      if (!isValid) {
        recordFailure();
        return res.status(401).render("authentication_and_accounts/login", {
          csrfToken: req.csrfToken(),
          error: "Invalid email or password.",
          email: trimmedEmail,
          loginSuccess: false,
        });
      }
      loginFailuresByEmail.reset(emailKey);

      // Old temporary passwords (3.23.0) are easy to guess, so they don't
      // sign anyone in: a set-password link goes to the email on file.
      if (isOldTemporaryPassword(rawPassword, user.lastName)) {
        const result = await requireEmailedLink(req, {
          volunteer: user,
          pageKey: "account.old_password",
          senders: accountSenders,
        });
        return res.status(result.status).render("authentication_and_accounts/accountLinkSent", {
          sent: result.sent,
          message: result.message,
        });
      }

      await _establishSession(req, user);
      // One-shot flag consumed by GET /counts to force the setup panel on the
      // first visit after login, even if localStorage holds a prior session's
      // location/day. Guards against shared-account handoffs (COUNTER role)
      // and against any user silently resuming someone else's garage.
      req.session.forceCountsSelection = true;
      // Redirect to intended destination if one was captured, then clear it
      const returnTo = req.session.returnTo || null;
      req.session.returnTo = null;
      return res.redirect("/login");
    } catch (err) {
      (logError || console.error)("[accountRoutes] Login error:", err);
      return res.status(500).render("authentication_and_accounts/login", {
        csrfToken: req.csrfToken(),
        error: "An unexpected error occurred. Please try again.",
        email: trimmedEmail,
        loginSuccess: false,
      });
    }
  });

  /**
   * GET /login/magic/:token
   * Passwordless login via a magic-link token (e.g. a printed QR code
   * for a shared account like COUNTER). Establishes the same session
   * a password login would, then redirects home.
   */
  router.get("/login/magic/:token", publicRoute("magic sign-in link (token checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const tokenHash = hashMagicLinkToken(req.params.token || "");
      const row = await getActiveMagicLoginTokenByHash(tokenHash);

      if (!row) {
        return res.status(401).render("authentication_and_accounts/login", {
          csrfToken: req.csrfToken(),
          error: "This link is invalid or has been revoked.",
          email: "",
          loginSuccess: false,
        });
      }

      if (row.account_status === "compromised") {
        return renderAccountDisabled(req, res);
      }

      await _establishSession(req, row);
      await touchMagicLoginToken(row.tokenId);

      // Mirrors the password-login one-shot flag for shared-account
      // handoffs (COUNTER role) -- see POST /login above.
      req.session.forceCountsSelection = true;

      return res.redirect("/");
    } catch (err) {
      (logError || console.error)("[accountRoutes] Magic link login error:", err);
      return res.status(500).render("authentication_and_accounts/login", {
        csrfToken: req.csrfToken(),
        error: "An unexpected error occurred. Please try again.",
        email: "",
        loginSuccess: false,
      });
    }
  });

  // ===========================
  // Logout route: destroy session and redirect to home
  // ==========================
  router.post("/logout", publicRoute("sign out"), csrfProtection, (req, res) => {
    req.session.destroy(() => {
      res.redirect("/");
    });
  });

  //==========================
  // Disallow GET on logout for security reasons (avoid CSRF issues)
  // ==========================

  router.get("/logout", publicRoute("sign out"), (req, res) => {
    res.errorPage(405, "Logout must be POST");
  });

  // ===========================
  // DEPARTMENT SWITCHER (multi-department phase 2c-3)
  // ===========================

  /**
   * The departments the signed-in person may switch to: their memberships,
   * or every active department for a convention admin. Membership is read
   * in system scope because, with row-level security on, a convention admin
   * working in a department they don't belong to can't see their own
   * volunteer_in row.
   *
   * @param {number} volunteerId
   * @returns {Promise<{
   *   isConventionAdmin: boolean,
   *   memberships: import("../lib/dbSync.js").DepartmentMembership[],
   *   options: Array<{ id: number, name: string }>,
   * }>}
   */
  async function _departmentOptions(volunteerId) {
    const { isConventionAdmin, memberships } = await withScope("system", () =>
      getDepartmentMemberships(volunteerId),
    );

    let options;
    if (isConventionAdmin) {
      const all = await getActiveDepartments();
      options = all.map((d) => ({
        id: d.id,
        name: d.name,
      }));
    } else {
      options = memberships.map((m) => ({
        id: m.departmentId,
        name: m.departmentName,
      }));
    }
    return { isConventionAdmin, memberships, options };
  }

  /**
   * GET /account/departments
   * Departments the person can switch to, plus a CSRF token for the switch.
   * Loaded by public/js/departmentSwitcher.js when the menu opens.
   *
   * @returns {{ success: boolean, currentId: number,
   *   departments: Array<{ id: number, name: string }>, csrfToken: string }}
   */
  router.get("/account/departments", requireAuth, signedInRoute("department switcher list"), csrfProtection, async (req, res) => {
    try {
      const { options } = await _departmentOptions(req.session.userId);
      return res.json({
        success: true,
        currentId: req.session.departmentId,
        departments: options.map((o) => ({ id: o.id, name: o.name })),
        csrfToken: req.csrfToken(),
      });
    } catch (err) {
      (logError || console.error)("[GET /account/departments]", err);
      return res.status(500).json({ success: false, message: "Could not load departments." });
    }
  });

  /**
   * POST /account/department
   * Switch the session to another department. Allowed for the person's own
   * memberships, or any active department for a convention admin. Updates
   * the session's department, role and scheduler category access, and
   * remembers the choice for the next sign-in.
   *
   * @param {{ departmentId: number }} req.body
   * @returns {{ success: boolean, departmentId?: number, departmentName?: string, message?: string }}
   */
  router.post("/account/department", requireAuth, signedInRoute("switch department (membership checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const departmentId = Number(req.body?.departmentId);
      if (!Number.isInteger(departmentId) || departmentId <= 0) {
        return res.status(400).json({ success: false, message: "Invalid department." });
      }

      const userId = req.session.userId;
      const { isConventionAdmin, memberships, options } =
        await _departmentOptions(userId);
      const target = options.find((o) => o.id === departmentId);
      if (!target) {
        return res.status(403).json({ success: false, message: "You are not a member of that department." });
      }

      req.session.isConventionAdmin = isConventionAdmin;
      req.session.departmentId = target.id;
      req.session.departmentName = target.name;
      req.session.memberships = memberships.map((m) => ({
        id: m.departmentId,
        name: m.departmentName,
        slug: m.departmentSlug,
      }));
      // The rest of this request runs in the new department
      if (req.requestContext) {
        req.requestContext.departmentId = target.id;
        req.requestContext.scope = "department";
      }

      // Positions and effective permissions for the new department (phase 3c)
      await _loadPositions(req);

      await withScope("system", () => setLastDepartment(userId, target.id));

      req.session.save((err) => {
        if (err) {
          (logError || console.error)("[POST /account/department] session save", err);
          return res.status(500).json({ success: false, message: "Could not switch department." });
        }
        return res.json({ success: true, departmentId: target.id, departmentName: target.name });
      });
    } catch (err) {
      (logError || console.error)("[POST /account/department]", err);
      return res.status(500).json({ success: false, message: "Could not switch department." });
    }
  });

  // ===========================
  // MY ACCOUNT ROUTES
  // ===========================

  /** Confirmation emails one person can ask for. */
  const emailChangeRequests = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });

  /**
   * Save someone's own contact details (3.25.1). An email or phone number
   * that someone else has is refused. A new email isn't saved yet: a link goes
   * to it, and the old one stays until that is confirmed (lib/emailChange.js).
   *
   * @param {import("express").Request} req
   * @param {number} id
   * @param {{ email?: string, phone?: string, smsCapable?: boolean, whatsappid?: string,
   *           smsShiftAlertsOptIn?: boolean, sharePhoneWithNeighbours?: boolean }} contact
   * @returns {Promise<{ error: string|null,
   *                     emailPending: { email: string, sent: boolean }|null }>}
   *          error: why nothing was saved.
   */
  async function _saveOwnContact(req, id, contact) {
    const refuse = (error) => ({ error, emailPending: null });
    const check = await checkContactChange(id, contact);
    if (!check) return refuse("We couldn't find your account. Please sign in again.");

    const newEmail = emailKey(contact.email);
    if (check.emailChanged && !isUsableEmail(newEmail)) {
      return refuse("Please enter a valid email address.");
    }
    if (check.phoneChanged && phoneKey(contact.phone).length < 10) {
      return refuse("Please enter a phone number with at least 10 digits.");
    }
    if (check.emailTaken) return refuse("Another account already uses that email address.");
    if (check.phoneHolders.length) {
      return refuse("Another account already uses that phone number. If you share a phone, ask your overseer to add it for you.");
    }
    if (check.emailChanged && emailChangeRequests.hit(String(id)).limited) {
      return refuse("You've asked for too many confirmation emails. Please try again in an hour.");
    }

    await withScope("system", () => updateUserContact(
      id,
      {
        ...contact,
        email: check.current.email,
        phone: contact.phone === undefined ? check.current.phone : contact.phone,
      },
      getEditedBy(req),
    ));
    if (!check.emailChanged) return { error: null, emailPending: null };

    const token = makeEmailChangeToken({ volunteerId: id, newEmail, oldEmail: check.current.email });
    const sent = await emailAddressChange({
      to: newEmail,
      firstName: check.current.firstName,
      departmentId: req.departmentId ?? null,
      key: "account.email_confirm",
      path: `/confirm-email/${token}`,
      senders: accountSenders,
    });
    return { error: null, emailPending: { email: newEmail, sent } };
  }

  /**
   * Work out what a confirmation link can do for whoever opened it.
   *
   * @param {import("express").Request} req
   * @returns {Promise<{ state: "ask"|"expired"|"sign-in"|"other-account",
   *                     newEmail?: string, oldEmail?: string|null, firstName?: string|null }>}
   */
  async function _readEmailChange(req) {
    const change = readEmailChangeToken(req.params.token);
    if (!change) return { state: "expired" };
    // The address may have been mistyped, so having the link isn't enough.
    if (!req.session.userId) return { state: "sign-in" };
    if (Number(req.session.userId) !== change.volunteerId) return { state: "other-account" };
    const check = await checkContactChange(change.volunteerId, {});
    if (!check || !isEmailChangeCurrent(change, check.current.email)) return { state: "expired" };
    return {
      state: "ask",
      newEmail: change.newEmail,
      oldEmail: check.current.email,
      firstName: check.current.firstName,
    };
  }

  /**
   * GET /confirm-email/:token
   * The link sent to a new email address (3.25.1). Opening it changes
   * nothing, since mail programs open links by themselves; Confirm does.
   */
  router.get("/confirm-email/:token", publicRoute("confirm a new email (token and sign-in checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const change = await _readEmailChange(req);
      return res.render("authentication_and_accounts/confirmEmail", {
        csrfToken: req.csrfToken(),
        state: change.state,
        newEmail: change.newEmail || "",
        token: req.params.token,
      });
    } catch (err) {
      (logError || console.error)("[GET /confirm-email]", err);
      return res.errorPage(500, "Server error.");
    }
  });

  /** POST /confirm-email/:token  Change the address, and tell the old one. */
  router.post("/confirm-email/:token", publicRoute("confirm a new email (token and sign-in checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const change = await _readEmailChange(req);
      let state = change.state;
      if (state === "ask") {
        let changed = false;
        try {
          changed = await applyEmailChange(Number(req.session.userId), change.oldEmail, change.newEmail);
        } catch (err) {
          if (!isDuplicateError(err)) throw err;
        }
        state = changed ? "done" : "taken";
        if (changed) {
          req.session.userEmail = change.newEmail;
          if (change.oldEmail) {
            emailAddressChange({
              to: change.oldEmail,
              firstName: change.firstName,
              departmentId: req.departmentId ?? null,
              key: "account.email_changed",
              senders: accountSenders,
            }).catch((err) => (logError || console.error)("[confirm-email] notice:", err));
          }
        }
      }
      return res.status(state === "done" ? 200 : 409).render("authentication_and_accounts/confirmEmail", {
        csrfToken: req.csrfToken(),
        state,
        newEmail: change.newEmail || "",
        token: req.params.token,
      });
    } catch (err) {
      (logError || console.error)("[POST /confirm-email]", err);
      return res.errorPage(500, "Server error.");
    }
  });

  /** Phone checks while typing, per signed-in person. */
  const contactChecks = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 120 });

  /**
   * POST /account/phone-check  { phone, volunteerId? }
   * Whether someone else already has a phone number, while it is typed on My
   * Account or (volunteerId) the oversight edit page. Only people who may edit
   * volunteers see whose it is. The save checks again.
   *
   * Response: { taken: boolean, holders?: string[] }
   */
  router.post("/account/phone-check", requireAuth, signedInRoute("phone already in use (own record, or volunteers.edit checked in handler)"), csrfProtection, async (req, res) => {
    const ownId = Number(req.session.userId);
    const wanted = Number(req.body?.volunteerId) || ownId;
    const forOther = wanted !== ownId;
    if (forOther && !sessionCan(req.session, "volunteers.edit")) {
      return res.status(403).json({ error: "Access denied." });
    }
    if (contactChecks.hit(String(ownId)).limited) {
      return res.status(429).json({ error: "Too many checks. Please wait a few minutes and try again." });
    }
    try {
      const { phoneHolders } = await findContactConflicts({ phone: req.body?.phone, excludeId: wanted });
      return res.json({
        taken: phoneHolders.length > 0,
        ...(sessionCan(req.session, "volunteers.edit") ? { holders: phoneHolders.map((p) => p.name) } : {}),
      });
    } catch (err) {
      (logError || console.error)("[POST /account/phone-check]", err);
      return res.status(500).json({ error: "Could not check that number." });
    }
  });

  // GET /my-account → show account page
  router.get("/my-account", requireAuth, requirePermission("self.editProfile"), csrfProtection, async (req, res) => {
    const id = req.session.userId;
    const pwError = req.query.pwError === "1";
    const pwTooEasy = req.query.pwError === "old";
    const pwSuccess = req.query.pwSuccess === "1";

    try {
      const user = await getOwnVolunteerRecord(id);

      if (!user) {
        // If the record disappeared, force re-login
        req.session.destroy?.(() => {});
        return res.redirect("/login");
      }

      // Google sign-in card (3.25.0): undefined hides it, null = not connected.
      const readGoogle = isGoogleSignInOn()
        ? getGoogleConnection(id).catch((err) => {
          (logError || console.error)("myAccount Google sign-in error:", err);
          return undefined;
        })
        : undefined;

      const [congregations, rawRsvpHistory, conventionDays, volunteerCrews, google] = await Promise.all([
        getCongregations(),
        getVolunteerRsvpHistory(id, await getActiveYear()),
        getConventionDays(await getActiveYear()),
        // The crews they're on (3.2.1, TODO #16); a failure just hides the line.
        getVolunteerCrews(id).catch((err) => {
          (logError || console.error)("myAccount crews error:", err);
          return null;
        }),
        readGoogle,
      ]);
      const gender = user.gender || "";
      const rsvpHistory = formatRsvpHistory(rawRsvpHistory);

      res.render("myAccount", {
        csrfToken: req.csrfToken(),
        user,
        congregations,
        privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
        gender,
        pwError,
        pwTooEasy,
        pwSuccess,
        rsvpHistory,
        conventionDays,
        volunteerCrews,
        google,
        googleResult: typeof req.query.google === "string" ? req.query.google : null,
      });
    } catch (err) {
      (logError || console.error)("myAccount GET error:", err);
      res.errorPage(500, "Server error");
    }
  });

  // CONTACT
  router.post(
    "/my-account/update/contact",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      const { email, phone, SMSCapable, whatsappid, smsShiftAlertsOptIn, sharePhoneWithNeighbours } =
        req.body;
      const smsCapable = SMSCapable === "yes";
      // Checkbox: present in body when checked, absent when unchecked.
      // Treat presence as opt-in and absence as opt-out (explicit per submit).
      const smsShiftAlertsOptInBool =
        smsShiftAlertsOptIn !== undefined && smsShiftAlertsOptIn !== "";
      // 3.11.0: same rule for "Share my phone number with my shift neighbours".
      const sharePhoneBool =
        sharePhoneWithNeighbours !== undefined && sharePhoneWithNeighbours !== "";

      try {
        const saved = await _saveOwnContact(req, id, {
          email,
          phone,
          smsCapable,
          whatsappid,
          smsShiftAlertsOptIn: smsShiftAlertsOptInBool,
          sharePhoneWithNeighbours: sharePhoneBool,
        });
        if (saved.error) return res.errorPage(409, saved.error);
        return res.redirect("/my-account");
      } catch (err) {
        (logError || console.error)("my-account contact update error:", err);
        return res.errorPage(500, "Failed to update contact info.");
      }
    },
  );

  // PERSONAL
  router.post(
    "/my-account/update/personal",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      const { dobirthRaw, genderRaw, staminaRaw } = req.body;

      try {
        await updateUserPersonal(
          id,
          { dobirthRaw, genderRaw, staminaRaw },
          getEditedBy(req),
        );
        return res.redirect("/my-account");
      } catch (err) {
        (logError || console.error)("my-account personal update error:", err);
        return res.errorPage(500, "Failed to update personal info.");
      }
    },
  );

  // CONGREGATION
  router.post(
    "/my-account/update/congregation",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      const {
        congAssigned,
        congregation,
        congregationOtherCity,
        congregationOtherState,
        congregationOtherLang,
        extraAttend,
      } = req.body;

      try {
        const tidied = await tidyCongregation(congregation);
        if (congAssigned === "yes" && tidied.error) return res.errorPage(400, tidied.error);
        await updateUserCongregation(
          id,
          {
            congAssigned,
            congregation: tidied.value,
            congregationOtherCity,
            congregationOtherState,
            congregationOtherLang,
            extraAttend,
          },
          getEditedBy(req),
        );
        return res.redirect("/my-account");
      } catch (err) {
        (logError || console.error)(
          "my-account congregation update error:",
          err,
        );
        return res.errorPage(500, "Failed to update congregation info.");
      }
    },
  );

  // SPIRITUAL (privileges)
  router.post(
    "/my-account/update/spiritual",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      let { privileges } = req.body;
      // If only one checkbox is checked, Express sends a string
      if (!Array.isArray(privileges) && typeof privileges === "string") {
        privileges = [privileges];
      }

      try {
        await updateUserSpiritual(id, privileges || [], getEditedBy(req));
        return res.redirect("/my-account");
      } catch (err) {
        (logError || console.error)("my-account spiritual update error:", err);
        return res.errorPage(500, "Failed to update spiritual info.");
      }
    },
  );

  // NOTES
  router.post(
    "/my-account/update/notes",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      const { notes } = req.body;

      try {
        await updateUserNotes(id, notes, getEditedBy(req));
        return res.redirect("/my-account");
      } catch (err) {
        (logError || console.error)("my-account notes update error:", err);
        return res.errorPage(500, "Failed to update notes.");
      }
    },
  );

  // PASSWORD CHANGE
  router.post(
    "/my-account/change-password",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) return res.redirect("/login");

      const { newPassword, confirmPassword } = req.body || {};

      if (!newPassword || !confirmPassword || newPassword !== confirmPassword) {
        return res.redirect("/my-account?pwError=1");
      }

      try {
        // The old temporary password can't be chosen again (3.23.0).
        const own = await getVolunteerForContinueRegistration(id);
        if (isOldTemporaryPassword(newPassword, own?.lastName)) {
          return res.redirect("/my-account?pwError=old");
        }
        const pwd = hashPassword(newPassword);
        await updateUserPassword(id, pwd, getEditedBy(req));
        return res.redirect("/my-account?pwSuccess=1");
      } catch (err) {
        (logError || console.error)("myAccount password change error:", err);
        return res.redirect("/my-account?pwError=1");
      }
    },
  );

  /**
   * Finalize changes for the current user (cached + finalize-all model).
   *
   * Expected JSON body (all fields optional; only provided sections are saved):
   * {
   *   contact?: {
   *     email?: string;
   *     phone?: string;
   *     smsCapable?: boolean;
   *   };
   *   personal?: {
   *     dobirthRaw?: string;
   *     genderRaw?: string;
   *     staminaRaw?: string;
   *   };
   *   congregation?: {
   *     congAssigned?: string;
   *     congregation?: string;
   *     congregationOtherCity?: string;
   *     congregationOtherState?: string;
   *     congregationOtherLang?: string;
   *     extraAttend?: string;
   *   };
   *   spiritual?: string[]; // privilege codes
   *   notes?: string;
   * }
   *
   * The route:
   *  - Applies updates via updateUser* helpers if data is present
   *  - Sets last_updated + edited_by audit fields
   */
  router.post(
    "/my-account/finalize",
    requireAuth,
    requirePermission("self.editProfile"),
    csrfProtection,
    async (req, res) => {
      const id = req.session.userId;
      if (!id) {
        return res.status(401).json({
          success: false,
          message: "Not authenticated.",
        });
      }

      /** @type {{
       *  contact?: {
       *    email?: string;
       *    phone?: string;
       *    smsCapable?: boolean;
       *    smsShiftAlertsOptIn?: boolean;
       *    sharePhoneWithNeighbours?: boolean;
       *  };
       *  personal?: { dobirthRaw?: string; genderRaw?: string; staminaRaw?: string };
       *  congregation?: {
       *    congAssigned?: string;
       *    congregation?: string;
       *    congregationOtherCity?: string;
       *    congregationOtherState?: string;
       *    congregationOtherLang?: string;
       *    extraAttend?: string;
       *  };
       *  spiritual?: string[];
       *  notes?: string;
       * }} */
      const payload = req.body || {};

      const editedBy = getEditedBy(req);

      try {
        const promises = [];

        const typed = await tidyCongregation(payload.congregation?.congregation);
        if (payload.congregation?.congAssigned === "yes" && typed.error) {
          return res.status(400).json({ success: false, message: typed.error });
        }

        // Contact first (3.25.1): when the email or phone is refused, nothing
        // else is saved either, so the page can simply be corrected.
        let emailPending = null;
        if (payload.contact) {
          const saved = await _saveOwnContact(req, id, {
            email: payload.contact.email,
            phone: payload.contact.phone,
            smsCapable: payload.contact.smsCapable,
            whatsappid: payload.contact.whatsappid,
            smsShiftAlertsOptIn: payload.contact.smsShiftAlertsOptIn,
            sharePhoneWithNeighbours: payload.contact.sharePhoneWithNeighbours,
          });
          if (saved.error) {
            return res.status(409).json({ success: false, message: saved.error });
          }
          emailPending = saved.emailPending;
        }

        if (payload.personal) {
          promises.push(
            updateUserPersonal(
              id,
              {
                dobirthRaw: payload.personal.dobirthRaw,
                genderRaw: payload.personal.genderRaw,
                staminaRaw: payload.personal.staminaRaw,
              },
              editedBy,
            ),
          );
        }

        if (payload.congregation) {
          promises.push(
            updateUserCongregation(
              id,
              {
                congAssigned: payload.congregation.congAssigned,
                congregation: typed.value,
                congregationOtherCity:
                  payload.congregation.congregationOtherCity,
                congregationOtherState:
                  payload.congregation.congregationOtherState,
                congregationOtherLang:
                  payload.congregation.congregationOtherLang,
                extraAttend: payload.congregation.extraAttend,
              },
              editedBy,
            ),
          );
        }

        if (payload.spiritual) {
          promises.push(
            updateUserSpiritual(
              id,
              Array.isArray(payload.spiritual)
                ? payload.spiritual
                : [payload.spiritual],
              editedBy,
            ),
          );
        }

        if (typeof payload.notes === "string") {
          promises.push(updateUserNotes(id, payload.notes, editedBy));
        }

        // Apply all section updates
        await Promise.all(promises);

        return res.json({ success: true, emailPending });
      } catch (err) {
        (logError || console.error)("my-account finalize error:", err);
        return res.status(500).json({
          success: false,
          message: "Failed to finalize changes.",
        });
      }
    },
  );

  // ─── Self-Service Blackout Routes ─────────────────────────────────────

  /**
   * GET /api/my-account/blackouts
   * Fetch the logged-in volunteer's blackout windows for a convention day.
   *
   * Query: ?dayId=N
   * Response: { success: boolean, blackouts: Array }
   */
  router.get(
    "/api/my-account/blackouts",
    requireAuth,
    requirePermission("self.manageBlackouts"),
    async (req, res) => {
      const volunteerId = req.session.userId;
      const dayId = Number(req.query.dayId);
      if (!dayId) {
        return res
          .status(400)
          .json({ success: false, error: "Missing dayId." });
      }
      try {
        const blackouts = await getBlackoutsForVolunteer(volunteerId, dayId);
        return res.json({ success: true, blackouts });
      } catch (err) {
        (logError || console.error)("my-account blackouts GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/my-account/blackouts
   * Create a blackout window for the logged-in volunteer.
   *
   * Body: { conventionDayId, startMins, endMins, reason? }
   * Response: { success: boolean, id: number }
   */
  router.post(
    "/api/my-account/blackouts",
    requireAuth,
    requirePermission("self.manageBlackouts"),
    csrfProtection,
    async (req, res) => {
      const volunteerId = req.session.userId;
      const { conventionDayId, startMins, endMins, reason } = req.body || {};

      if (
        !conventionDayId ||
        startMins == null ||
        endMins == null ||
        Number(endMins) <= Number(startMins)
      ) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid parameters." });
      }

      try {
        const id = await createBlackout({
          volunteerId,
          conventionDayId: Number(conventionDayId),
          startMins: Number(startMins),
          endMins: Number(endMins),
          reason: reason || null,
          createdBy: req.session.userEmail || "self-service",
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("my-account blackouts POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/my-account/blackouts/:id
   * Remove a blackout window only if it belongs to the logged-in volunteer.
   *
   * Response: { success: boolean }
   */
  router.delete(
    "/api/my-account/blackouts/:id",
    requireAuth,
    requirePermission("self.manageBlackouts"),
    csrfProtection,
    async (req, res) => {
      const volunteerId = req.session.userId;
      const id = Number(req.params.id);
      if (!id) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid ID." });
      }
      try {
        const deleted = await deleteBlackoutForVolunteer(id, volunteerId);
        if (!deleted) {
          return res
            .status(404)
            .json({ success: false, error: "Blackout not found." });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("my-account blackouts DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  return router;
}
