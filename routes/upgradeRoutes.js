// routes/upgradeRoutes.js
import { hashPassword, isOldTemporaryPassword } from "../lib/passwordVer.js";
import { publicRoute } from "../middleware/publicRoute.js";
import { requirePermission } from "../middleware/requirePermission.js";
import {
  sendResetEmail,
  sendResetSms,
  getBaseUrl,
  normalizeToE164,
} from "../lib/messaging.js";
import {
  sendPhoneConsentMessage,
  createSetPasswordPath,
  countLinkRequest,
  departmentMessageText,
} from "../lib/accountMessages.js";
import { getBrand } from "../lib/branding.js";

const RESET_RESEND_COOLDOWN_MS = 60 * 1000 * 2; // 2 minutes

/**
 * Upgrade routes: convert non-registered (or existing) records into
 * registered accounts by sending a password reset link via email or SMS.
 *
 * Send helpers (sendResetEmail, sendResetSms, getBaseUrl, normalizeToE164)
 * are imported from lib/messaging.js and shared with oversightRoutes.js.
 *
 * Main flows:
 * - GET  /upgrade                → enter phone/email
 * - POST /upgrade/find           → locate account by phone/email
 * - GET  /upgrade/name           → confirm name
 * - POST /upgrade/name           → verify name
 * - GET  /upgrade/send           → choose email vs SMS
 * - POST /upgrade/send           → generate reset hash + send link
 * - GET  /upgrade/sent           → confirmation page
 * - GET  /reset-password/:hash   → show reset form
 * - POST /reset-password/:hash   → set new password + clear pending flag
 * - POST /upgrade/test-sms       → dev-only SMS test endpoint (NODE_ENV=development + convention.testSms)
 *
 * @param {object} deps
 * @param {import("express")} deps.express
 * @param {import("csurf").RequestHandler} deps.csrfProtection
 * @param {typeof import("../lib/dbSync.js")} deps.db
 * @param {typeof import("../lib/dbSync.js").updateUserPassword} deps.updateUserPassword
 * @param {string} deps.twilioAccountSid
 * @param {string} deps.twilioAuthToken
 * @param {string} deps.twilioMsgSid
 */
export default function upgradeRoutes({
  express,
  csrfProtection,
  db,
  updateUserPassword,
  twilioAccountSid,
  twilioAuthToken,
  twilioMsgSid,
  smtpConfig,
}) {
  const router = express.Router();

  // --- DB helpers from dbSync (no exec/sql here) ---
  const {
    findVolunteerByPhoneOrEmail,
    findVolunteerByIdNonArchived,
    findVolunteerByResetHash,
    clearPendingReset,
  } = db;

  // ─────────────────────────────────────────────────────────────
  // Masking helpers (display only — not shared)
  // ─────────────────────────────────────────────────────────────

  /**
   * Mask an email address for display, e.g. j••••e@g••••l.com
   * @param {string} email
   * @returns {string}
   */
  function maskEmail(email) {
    if (!email) return "";
    const [local, domain] = email.split("@");
    if (!domain) return email;

    const domainParts = domain.split(".");
    const tld = domainParts.pop() || "";
    const domainHead = domainParts.join(".") || "";

    const localMasked =
      local.length <= 2 ? local[0] + "••" : local[0] + "••••" + local.slice(-1);

    const domainMasked =
      domainHead.length <= 2
        ? domainHead[0] + "••"
        : domainHead[0] + "••••" + domainHead.slice(-1);

    return `${localMasked}@${domainMasked}.${tld}`;
  }

  /**
   * Mask a phone number for display, e.g. (***) ***-1234
   * @param {string} phone
   * @returns {string}
   */
  function maskPhone(phone) {
    if (!phone) return "";
    const digits = phone.replace(/\D+/g, "");
    if (digits.length < 4) return "****";
    return `(***) ***-${digits.slice(-4)}`;
  }

  // ─────────────────────────────────────────────────────────────
  // Routes
  // ─────────────────────────────────────────────────────────────

  // GET /upgrade → start: enter phone/email
  router.get("/upgrade", publicRoute("upgrade a registration to an account"), csrfProtection, (req, res) => {
    res.render("upgrade/upgradeStart", {
      csrfToken: req.csrfToken(),
    });
  });

  // POST /upgrade/find → lookup by phone/email
  router.post("/upgrade/find", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const { phone, email } = req.body || {};
      if (!phone && !email) {
        return res.status(400).json({
          success: false,
          fieldErrors: { form: "Please enter an email or a phone number." },
        });
      }

      const volunteer = await findVolunteerByPhoneOrEmail(phone, email);
      if (!volunteer) {
        return res.status(404).json({
          success: false,
          fieldErrors: {
            form: "We could not find any account with that email or phone.",
          },
        });
      }

      return res.status(200).json({
        success: true,
        redirectUrl: `/upgrade/name?id=${volunteer.id}`,
      });
    } catch (err) {
      console.error("[POST /upgrade/find] error:", err);
      return res.status(500).json({
        success: false,
        fieldErrors: {
          form: "An unexpected error occurred. Please try again.",
        },
      });
    }
  });

  // GET /upgrade/name → show name confirmation form
  router.get("/upgrade/name", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const id = req.query.id;
      if (!id) return res.redirect("/upgrade");

      const volunteer = await findVolunteerByIdNonArchived(id);
      if (!volunteer)
        return res.status(404).render("404", { url: req.originalUrl });

      res.render("upgrade/upgradeName", {
        csrfToken: req.csrfToken(),
        volunteer,
      });
    } catch (err) {
      console.error("[GET /upgrade/name] error:", err);
      return res.errorPage(500, "Server error.");
    }
  });

  // POST /upgrade/name → verify name against DB record
  router.post("/upgrade/name", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const { id, firstName, lastName, suffix } = req.body || {};
      if (!id || !firstName || !lastName) {
        return res.status(400).json({
          success: false,
          fieldErrors: { form: "First and last name are required." },
        });
      }

      const volunteer = await findVolunteerByIdNonArchived(id);
      if (!volunteer) {
        return res.status(404).json({
          success: false,
          fieldErrors: { form: "No matching account was found." },
        });
      }

      const matchesFirst =
        (volunteer.firstName || "").trim().toLowerCase() ===
        firstName.trim().toLowerCase();
      const matchesLast =
        (volunteer.lastName || "").trim().toLowerCase() ===
        lastName.trim().toLowerCase();
      const matchesSuffix =
        ((volunteer.suffix || "").trim().toLowerCase() || "") ===
        ((suffix || "").trim().toLowerCase() || "");

      if (!matchesFirst || !matchesLast || !matchesSuffix) {
        return res.status(400).json({
          success: false,
          fieldErrors: { form: "The name entered does not match our records." },
        });
      }

      return res.status(200).json({
        success: true,
        redirectUrl: `/upgrade/send?id=${volunteer.id}`,
      });
    } catch (err) {
      console.error("[POST /upgrade/name] error:", err);
      return res.status(500).json({
        success: false,
        fieldErrors: { form: "Server error while verifying your name." },
      });
    }
  });

  // GET /upgrade/send → choose email vs SMS
  router.get("/upgrade/send", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const id = req.query.id;
      if (!id) return res.redirect("/upgrade");

      const volunteer = await findVolunteerByIdNonArchived(id);
      if (!volunteer)
        return res.status(404).render("404", { url: req.originalUrl });

      res.render("upgrade/upgradeSend", {
        csrfToken: req.csrfToken(),
        volunteer,
        maskedEmail: maskEmail(volunteer.email),
        maskedPhone: maskPhone(volunteer.phone),
      });
    } catch (err) {
      console.error("[GET /upgrade/send] error:", err);
      return res.errorPage(500, "Server error.");
    }
  });

  // GET /upgrade/sent → confirmation that reset link was sent
  router.get("/upgrade/sent", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const { id, method } = req.query;
      if (!id || !method) return res.redirect("/upgrade");

      const volunteer = await findVolunteerByIdNonArchived(id);
      if (!volunteer)
        return res.status(404).render("404", { url: req.originalUrl });

      res.render("upgrade/upgradeSent", {
        csrfToken: req.csrfToken(),
        volunteer,
        method,
        maskedEmail: maskEmail(volunteer.email),
        maskedPhone: maskPhone(volunteer.phone),
        message: "Reset link sent successfully.",
        errorMessage: null,
      });
    } catch (err) {
      console.error("[GET /upgrade/sent] error:", err);
      return res.errorPage(500, "Server error.");
    }
  });

  // POST /upgrade/send → set pending flag & send link
  router.post("/upgrade/send", publicRoute("upgrade a registration to an account"), csrfProtection, async (req, res) => {
    try {
      const { id, method } = req.body || {};

      if (!id || !method) {
        return res.status(400).json({
          success: false,
          fieldErrors: {
            form: "Please choose how you would like to receive your link.",
          },
        });
      }

      const volunteer = await findVolunteerByIdNonArchived(id);
      if (!volunteer) {
        return res.status(404).json({
          success: false,
          fieldErrors: { form: "No matching account was found." },
        });
      }

      // Anyone can ask for a link, so there's a limit (3.23.0).
      const limit = countLinkRequest(volunteer.id, req.ip);
      if (limit.limited) {
        res.set("Retry-After", String(limit.retryAfterSeconds));
        return res.status(429).json({
          success: false,
          fieldErrors: {
            form: "Too many links have been requested. Check for one we already sent, or try again in an hour.",
          },
        });
      }

      const path = await createSetPasswordPath(volunteer.id, method === "phone" ? "sms" : "email");
      const resetUrl = `${getBaseUrl(req)}${path}`;

      let ok = false;

      if (method === "email") {
        if (!volunteer.email) {
          return res.status(400).json({
            success: false,
            fieldErrors: { form: "No email is on file for this account." },
          });
        }
      ok = await sendResetEmail(volunteer.email, resetUrl, {
        ...smtpConfig,
        firstName: volunteer.firstName || "there",
      });
      } else if (method === "phone") {
        if (!volunteer.phone) {
          return res.status(400).json({
            success: false,
            fieldErrors: {
              form: "No phone number is on file for this account.",
            },
          });
        }
        ok = await sendResetSms(
          volunteer.phone,
          resetUrl,
          twilioAccountSid,
          twilioAuthToken,
          twilioMsgSid,
        );
      } else {
        return res.status(400).json({
          success: false,
          fieldErrors: { form: "Invalid delivery method." },
        });
      }

      if (!ok) {
        return res.status(502).json({
          success: false,
          fieldErrors: {
            form: "We were unable to send the reset link. Please try again.",
          },
        });
      }

      return res.status(200).json({
        success: true,
        redirectUrl: `/upgrade/sent?id=${volunteer.id}&method=${encodeURIComponent(method)}`,
      });
    } catch (err) {
      console.error("[POST /upgrade/send] error:", err);
      return res.status(500).json({
        success: false,
        fieldErrors: { form: "Failed to send reset link. Please try again." },
      });
    }
  });

  /**
   * The page for a set-password link that no longer works (3.23.0): over
   * RESET_LINK_DAYS days old, already used, or replaced.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @returns {Promise<void>}
   */
  async function renderExpiredLink(req, res) {
    const message = await departmentMessageText(req.departmentId ?? null, "account.link_expired", {
      siteName: getBrand().siteName,
    });
    res.status(410).render("authentication_and_accounts/resetPassword", {
      csrfToken: req.csrfToken(),
      hash: "",
      finish: false,
      expired: true,
      message,
    });
  }

  // GET /reset-password/:hash → show password reset form
  router.get("/reset-password/:hash", publicRoute("password reset link (hash checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const volunteer = await findVolunteerByResetHash(req.params.hash);
      if (!volunteer) return await renderExpiredLink(req, res);

      res.render("authentication_and_accounts/resetPassword", {
        csrfToken: req.csrfToken(),
        hash: req.params.hash,
        // 3.14.0: a "finish your account" link (lib/accountMessages.js).
        finish: req.query.finish === "1" && !volunteer.passwordHash,
        // 3.25.0: the connect-Google link (lib/accountMessages.js).
        google: req.query.google === "1",
      });
    } catch (err) {
      console.error("[GET /reset-password/:hash] error:", err);
      return res.errorPage(500, "Server error.");
    }
  });

  // POST /reset-password/:hash → set new password and clear pending flag
  router.post("/reset-password/:hash", publicRoute("password reset link (hash checked in handler)"), csrfProtection, async (req, res) => {
    try {
      const volunteer = await findVolunteerByResetHash(req.params.hash);
      if (!volunteer) return await renderExpiredLink(req, res);

      const { password, confirmPasswordInput } = req.body || {};
      if (
        !password ||
        !confirmPasswordInput ||
        password !== confirmPasswordInput
      ) {
        return res.errorPage(400, "Passwords do not match or are missing.");
      }

      // The old temporary password can't be chosen again (3.23.0).
      if (isOldTemporaryPassword(password, volunteer.lastName)) {
        return res.status(400).render("authentication_and_accounts/resetPassword", {
          csrfToken: req.csrfToken(),
          hash: req.params.hash,
          finish: req.query.finish === "1" && !volunteer.passwordHash,
          error: "That password is too easy to guess. Please choose a different one.",
        });
      }

      const firstPassword = !volunteer.passwordHash;
      const pwd = hashPassword(password);
      await updateUserPassword(volunteer.id, pwd, volunteer.email || null);
      await clearPendingReset(volunteer.id);

      // Account finished (3.14.0): this year's phone-sharing consent message,
      // unless already sent or answered. Not awaited.
      if (firstPassword) {
        sendPhoneConsentMessage({
          volunteerId: volunteer.id,
          departmentId: req.departmentId ?? null,
          trigger: "upgrade",
          senders: { twilioAccountSid, twilioAuthToken, twilioMsgSid, smtpConfig },
        }).catch((err) => console.error("[POST /reset-password/:hash] consent message:", err));
      }

      return res.redirect("/login?pwSuccess=1");
    } catch (err) {
      console.error("[POST /reset-password/:hash] error:", err);
      return res.errorPage(500, "Failed to reset password.");
    }
  });

  // POST /upgrade/test-sms → dev-only SMS test endpoint.
  // Sends a real SMS to any number, so it is refused unless the server is
  // explicitly running in development (an unset NODE_ENV counts as not dev)
  // and the caller holds convention.testSms (convention admins).
  router.post("/upgrade/test-sms", requirePermission("convention.testSms"), csrfProtection, async (req, res) => {
    if (process.env.NODE_ENV !== "development") {
      return res.status(404).json({ success: false, error: "Not found." });
    }

    try {
      const { phone } = req.body || {};

      if (!phone) {
        return res
          .status(400)
          .json({ success: false, error: "Missing 'phone' field." });
      }

      let normalized;
      try {
        normalized = normalizeToE164(phone);
      } catch (err) {
        return res.status(400).json({
          success: false,
          error: `Invalid phone number: ${err.message}`,
        });
      }

      const ok = await sendResetSms(
        normalized,
        "https://example.com/test",
        twilioAccountSid,
        twilioAuthToken,
        twilioMsgSid,
      );

      if (!ok) {
        return res
          .status(500)
          .json({
            success: false,
            error: "Failed to send test SMS. Check server logs.",
          });
      }

      return res.json({
        success: true,
        message: "Test SMS queued successfully.",
        to: normalized,
      });
    } catch (err) {
      console.error("[POST /upgrade/test-sms] error:", err);
      return res
        .status(500)
        .json({
          success: false,
          error: "Failed to send test SMS. Check server logs.",
        });
    }
  });

  return router;
}
