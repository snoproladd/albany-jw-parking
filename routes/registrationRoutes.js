// routes/registrationRoutes.js
import express from "express";
import { publicRoute } from "../middleware/publicRoute.js";
import crypto from "crypto";
import { getBrand } from "../lib/branding.js";
import { sendPhoneConsentMessage } from "../lib/accountMessages.js";
import { getActiveYear } from "../lib/conventionYear.js";
import { withScope } from "../lib/sql.js";

/**
 * Registration Router (Final Correct Version)
 *
 * This file handles ALL volunteer registration steps:
 * 1. emailPass (registered users)
 * 2. nonProfile (guest users)
 * 3. volunteerInfo (phone)
 * 4. personalInfo
 * 5. congregationInfo
 * 6. spiritualInfo
 * 7. notes
 * 8. final summary
 *
 * All flows operate on a DRAFT-based registration record:
 *  - Created in nonProfile or emailPass
 *  - Updated step-by-step
 *  - Completed in submitSummary
 */
export function createRegistrationRouter(deps) {
  const {
    csrfProtection,
    loadVolunteerCache,
    startDbUpdate,
    stopDbUpdate,
    getCongregations,
    db,
    INCOMPATIBILITIES,
    logError,
    accountSenders = null,
  } = deps;

  const {
    insertDraftEmailPass,
    insertDraftNameEmail,
    updateDraftNameEmail,
    updateDraftNamePhone,
    updateDraftPersonalInfo,
    updateDraftCongregationInfo,
    updateDraftSpiritualInfo,
    updateDraftNotes,
    emailExists,
    nameExists,
    phoneExists,
    getDraftByEmail,
    markDraftCompleted,
    upgradeDraftEmailPass,
    getOwnVolunteerRecord,
    isBasicAccountsEnabled,
    getVolunteerIdByRegistrationId,
    isRequestChainYear,
    getJoinableDepartments,
    isBlockedFromDepartment,
    openVolunteerRequest,
    hasDepartmentForYear,
    hasRequestOrMembership,
  } = db;

  const router = express.Router();

  // ------------------------------------------------------------
  // Registration Session Guards
  // ------------------------------------------------------------

  /** Create a new registrationId if missing. */
  function requireRegistration(req, res, next) {
    if (!req.session.registrationId) {
      req.session.registrationId = crypto.randomUUID();
      req.session.disableNameFields = true;
      console.log(
        "[requireRegistration] New registrationId:",
        req.session.registrationId,
      );
    } else {
      console.log(
        "[requireRegistration] Existing registrationId:",
        req.session.registrationId,
      );
    }
    next();
  }

  /** Ensure draft exists, or redirect to start. */
  function requireDraft(req, res) {
    if (!req.session.registrationId) {
      console.warn(
        "[requireDraft] No active registration — redirecting to /email-pass",
      );
      res.redirect("/email-pass");
      return false;
    }

    loadVolunteerCache();
    startDbUpdate(loadVolunteerCache, req.app);
    return true;
  }

  /**
   * Basic accounts (3.14.0, System Variables → Accounts): when they are off,
   * the Standard (no password) sign-up is closed. Pages go to the Enhanced
   * sign-up; form posts get a 403 with where to go instead.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {import("express").NextFunction} next
   * @returns {Promise<void>}
   */
  async function requireBasicAccounts(req, res, next) {
    if (await isBasicAccountsEnabled()) return next();
    if (req.method === "GET") return res.redirect("/email-pass");
    res.status(403).json({
      success: false,
      redirectUrl: "/email-pass",
      fieldErrors: {
        form: "Every account now needs a password. Please use Create enhanced account.",
      },
    });
  }

  /**
   * The Enhanced sign-up pages (3.14.0) say "Standard" / "Enhanced" only
   * while Standard accounts are on: res.locals.basicAccountsEnabled for
   * every render of emailPass.ejs.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {import("express").NextFunction} next
   * @returns {Promise<void>}
   */
  async function setBasicAccountsLocal(req, res, next) {
    res.locals.basicAccountsEnabled = await isBasicAccountsEnabled();
    next();
  }
  router.use(["/email-pass", "/submit-emailPass"], setBasicAccountsLocal);

  // ============================================================
  // Recruits (3.15.0): /join/<department>, "Which department invited
  // you?" and "Ask to join". A request is made for the active year when
  // it is run by requests (recruits.first_year); the department confirms
  // it on Recruits.
  // ============================================================

  /**
   * The active year when it is run by requests, else null.
   *
   * @returns {Promise<number|null>}
   */
  async function requestYear() {
    const year = await getActiveYear();
    return (await isRequestChainYear(year)) ? year : null;
  }

  /**
   * A department by its /join slug (active departments only).
   *
   * @param {string} slug
   * @returns {Promise<{ id: number, name: string, slug: string }|null>}
   */
  async function departmentBySlug(slug) {
    const wanted = String(slug || "").trim().toLowerCase();
    const list = await getJoinableDepartments();
    return list.find((d) => (d.slug || "").toLowerCase() === wanted) || null;
  }

  /**
   * Whether the session is a signed-in person (not someone part-way
   * through signing up).
   *
   * @param {import("express").Request} req
   * @returns {boolean}
   */
  function isSignedIn(req) {
    return Boolean(req.session.userId) && !req.session.registrationId;
  }

  /**
   * Open the request for a sign-up's department and remember it was asked.
   *
   * @param {import("express").Request} req
   * @param {number} departmentId
   * @param {'link'|'question'} source
   * @param {number} year
   * @returns {Promise<void>}
   */
  async function openSignupRequest(req, departmentId, source, year) {
    await withScope("system", () => openVolunteerRequest({
      volunteerId: Number(req.session.userId),
      departmentId,
      year,
      source,
      by: "sign-up",
    }));
    req.session.departmentAsked = true;
    req.session.joinDepartmentId = null;
    req.session.joinDepartmentName = null;
  }

  /**
   * GET /join/:slug
   * A department's recruitment link: remembers the department, then goes to
   * Create Profile, or to "Ask to join" for someone signed in. An unknown
   * link goes to Create Profile (the question is asked there).
   */
  router.get("/join/:slug", publicRoute("recruitment link"), async (req, res) => {
    try {
      const dept = await departmentBySlug(req.params.slug);
      if (!dept) return res.redirect("/create-profile");
      if (isSignedIn(req)) return res.redirect(`/join/${encodeURIComponent(dept.slug)}/ask`);
      req.session.joinDepartmentId = dept.id;
      req.session.joinDepartmentName = dept.name;
      return res.redirect("/create-profile");
    } catch (err) {
      (logError || console.error)("GET /join/:slug error:", err);
      return res.redirect("/create-profile");
    }
  });

  /**
   * Render "Ask to join" for a signed-in person.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {{ id: number, name: string, slug: string }} dept
   * @param {string|null} [error]
   * @returns {Promise<void>}
   */
  async function renderAsk(req, res, dept, error = null) {
    const year = await requestYear();
    const vol = Number(req.session.userId);
    let notice = null;
    if (!year) notice = "not_open";
    else if (await withScope("system", () => isBlockedFromDepartment(vol, dept.id))) notice = "blocked";
    else {
      const has = await withScope("system", () => hasRequestOrMembership(vol, dept.id, year));
      if (has) notice = "already";
    }
    res.render("registration/whichDepartment", {
      csrfToken: req.csrfToken(),
      mode: "ask",
      department: dept,
      departments: [],
      notice,
      error,
    });
  }

  /**
   * GET /join/:slug/ask
   * Someone signed in followed another department's link: "Ask to join".
   */
  router.get("/join/:slug/ask", publicRoute("recruitment link: ask to join (signed in, checked in handler)"), csrfProtection, async (req, res) => {
    try {
      if (!isSignedIn(req)) return res.redirect(`/join/${encodeURIComponent(req.params.slug)}`);
      const dept = await departmentBySlug(req.params.slug);
      if (!dept) return res.redirect("/");
      return renderAsk(req, res, dept);
    } catch (err) {
      (logError || console.error)("GET /join/:slug/ask error:", err);
      return res.errorPage(500, "Server error");
    }
  });

  /**
   * POST /join/:slug/ask
   * Send the request (source 'ask'), unless the person may not ask.
   */
  router.post("/join/:slug/ask", publicRoute("recruitment link: ask to join (signed in, checked in handler)"), csrfProtection, async (req, res) => {
    try {
      if (!isSignedIn(req)) return res.redirect(`/join/${encodeURIComponent(req.params.slug)}`);
      const dept = await departmentBySlug(req.params.slug);
      if (!dept) return res.redirect("/");
      const year = await requestYear();
      const vol = Number(req.session.userId);
      if (!year
          || await withScope("system", () => isBlockedFromDepartment(vol, dept.id))
          || await withScope("system", () => hasRequestOrMembership(vol, dept.id, year))) {
        return renderAsk(req, res, dept);
      }
      await withScope("system", () => openVolunteerRequest({
        volunteerId: vol, departmentId: dept.id, year, source: "ask", by: "ask to join",
      }));
      return res.redirect("/?asked=" + encodeURIComponent(dept.name));
    } catch (err) {
      (logError || console.error)("POST /join/:slug/ask error:", err);
      return res.errorPage(500, "Server error");
    }
  });

  /**
   * Render "Which department invited you?".
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {string|null} [error]
   * @returns {Promise<void>}
   */
  async function renderQuestion(req, res, error = null) {
    const vol = Number(req.session.userId);
    const all = await getJoinableDepartments();
    const departments = [];
    for (const d of all) {
      if (!(await withScope("system", () => isBlockedFromDepartment(vol, d.id)))) departments.push(d);
    }
    res.status(error ? 400 : 200).render("registration/whichDepartment", {
      csrfToken: req.csrfToken(),
      mode: "question",
      departments,
      department: null,
      notice: null,
      error,
    });
  }

  /**
   * GET /which-department
   * After the email/password step: the department that invited them. A
   * /join link already gave it, so the request is made and they go on.
   */
  router.get("/which-department", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      if (!req.session.userId) return res.redirect("/email-pass");
      const year = await requestYear();
      if (!year) {
        req.session.departmentAsked = true;
        return res.redirect("/volunteerIn");
      }
      const linked = Number(req.session.joinDepartmentId);
      if (Number.isInteger(linked) && linked > 0
          && !(await withScope("system", () => isBlockedFromDepartment(Number(req.session.userId), linked)))) {
        await openSignupRequest(req, linked, "link", year);
        return res.redirect("/volunteerIn");
      }
      return renderQuestion(req, res);
    } catch (err) {
      (logError || console.error)("GET /which-department error:", err);
      return res.errorPage(500, "Server error");
    }
  });

  /**
   * POST /which-department
   * Body (form): { departmentId }. Required; must be an active department
   * the person may ask.
   */
  router.post("/which-department", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      if (!req.session.userId) return res.redirect("/email-pass");
      const year = await requestYear();
      if (!year) {
        req.session.departmentAsked = true;
        return res.redirect("/volunteerIn");
      }
      const departmentId = Number(req.body?.departmentId);
      const dept = (await getJoinableDepartments()).find((d) => d.id === departmentId);
      if (!dept || await withScope("system", () => isBlockedFromDepartment(Number(req.session.userId), departmentId))) {
        return renderQuestion(req, res, "Choose the department that invited you.");
      }
      await openSignupRequest(req, departmentId, "question", year);
      return res.redirect("/volunteerIn");
    } catch (err) {
      (logError || console.error)("POST /which-department error:", err);
      return res.errorPage(500, "Server error");
    }
  });

  /**
   * Before the first profile step (3.15.0): a new sign-up in a request year
   * with no department yet answers "Which department invited you?" first.
   *
   * @param {import("express").Request} req
   * @param {import("express").Response} res
   * @param {import("express").NextFunction} next
   * @returns {Promise<void>}
   */
  async function askDepartmentFirst(req, res, next) {
    try {
      if (req.method !== "GET" || req.session.departmentAsked || !req.session.userId) return next();
      const year = await requestYear();
      if (!year || await withScope("system", () => hasDepartmentForYear(Number(req.session.userId), year))) {
        req.session.departmentAsked = true;
        return next();
      }
      return res.redirect("/which-department");
    } catch (err) {
      (logError || console.error)("askDepartmentFirst error:", err);
      return next();
    }
  }
  router.use("/volunteerIn", askDepartmentFirst);

  router.use("/volunteerIn", requireRegistration);
  router.use("/congregationInfo", requireRegistration);
  router.use("/submit-nonProfileInfo", requireRegistration);
  router.use("/submit-volunteerInfo", requireRegistration);

  // ------------------------------------------------------------
  // GET routes
  // ------------------------------------------------------------

  router.get("/", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    res.render("index", { csrfToken: req.csrfToken() });
  });

  router.get("/email-pass", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    const pending = (req.session.emailPassSetup || "").trim().toLowerCase();
    const isUpgrade = !!pending;

    // We deliberately do NOT pass the email to the view for upgrade,
    // to avoid showing it in a visible field. For new signups, the
    // user will type the email directly.
    res.render("emailPass", {
      csrfToken: req.csrfToken(),
      email: "", // keep blank in the UI
      isUpgrade, // let the template adapt text if desired
      error: null,
    });
  });

  router.get("/nonProfile", publicRoute("volunteer registration"), requireBasicAccounts, csrfProtection, (req, res) => {
    console.log("[GET /nonProfile] session:", req.session);
    res.render("nonProfile", { csrfToken: req.csrfToken() });
  });

  router.get("/volunteerIn", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    const disableNameFields = req.query.disable === "true";
    req.session.disableNameFields = disableNameFields;

    const hasActiveRegistration = Boolean(req.session.registrationId);

    if (hasActiveRegistration) {
      loadVolunteerCache();
      startDbUpdate(loadVolunteerCache, req.app);
    }

    res.render("volunteerIn", {
      disableNameFields,
      hasActiveRegistration,
      csrfToken: req.csrfToken(),
    });
  });

  router.get("/personalInfo", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    if (!requireDraft(req, res)) return;
    res.render("personalInfo", { csrfToken: req.csrfToken() });
  });

  router.get("/congregationInfo", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    if (!requireDraft(req, res)) return;
    const congregations = await getCongregations();
    res.render("congregationInfo", {
      congregations,
      csrfToken: req.csrfToken(),
    });
  });

  router.get("/spiritualInfo", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    if (!requireDraft(req, res)) return;
    const regId = req.session.registrationId;
    const volunteer =
      req.app.locals.volunteerCache?.byRegistrationId?.[regId] || null;

    res.render("spiritualInfo", {
      csrfToken: req.csrfToken(),
      privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
      gender: volunteer?.gender || null,
      volunteer,
    });
  });

  router.get("/notes", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    if (!requireDraft(req, res)) return;
    res.render("notes", { csrfToken: req.csrfToken() });
  });

  router.get("/volunteerSummary", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    if (!requireDraft(req, res)) return;

    try {
      const registrationId = req.session.registrationId;

      // Try cache first — may be cold on fresh login resume
      let volunteer =
        req.app.locals.volunteerCache?.byRegistrationId?.[registrationId] ||
        null;

      // Cache miss — load directly from DB using userId
      if (!volunteer && req.session.userId) {
        volunteer = await getOwnVolunteerRecord(req.session.userId);
      }

      if (!volunteer) {
        return res.status(404).render("404", { url: req.originalUrl });
      }

      const congregations = await getCongregations();
      const gender =
        typeof req.session.gender === "string"
          ? req.session.gender
          : volunteer.gender || null;

      res.render("formSummary", {
        volunteer,
        congregations,
        csrfToken: req.csrfToken(),
        privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
        gender,
        disableNameFields: !!req.session.disableNameFields,
      });
    } catch (err) {
      logError("Error rendering /volunteerSummary:", err);
      res.errorPage(500, "Internal Server Error");
    }
  });

  router.get("/formDone", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    if (!requireDraft(req, res)) return;
    res.render("formDone", { csrfToken: req.csrfToken() });
  });

  // ------------------------------------------------------------
  // POST — Non‑Profile Step (firstName + lastName + email)
  // ------------------------------------------------------------

  router.post("/submit-nonProfileInfo", publicRoute("volunteer registration"), requireBasicAccounts, csrfProtection, async (req, res) => {
    try {
      console.log("──────────────────────────────────────────");
      console.log("[POST /submit-nProfileInfo] HIT");
      console.log("[payload]", req.body);
      console.log("[session BEFORE]", req.session);

      const { firstName, lastName, suffix, email } = req.body;

      if (!firstName || !lastName || !email) {
        return res.status(400).json({
          success: false,
          fieldErrors: {
            form: "First name, last name, and email are required.",
          },
        });
      }

      const regId = req.session.registrationId;
      const errors = {};

      if (await emailExists(email, regId)) {
        // Email is taken — check if it belongs to an abandoned draft.
        // If so, issue a confirmation challenge rather than a hard error.
        const existingDraft = await getDraftByEmail(email);
        if (existingDraft) {
          const mask = (str) =>
            str ? str[0] + "*".repeat(Math.max(str.length - 1, 2)) : "";
          const maskedName = [
            mask(existingDraft.firstName),
            existingDraft.suffix ? mask(existingDraft.suffix) : null,
            mask(existingDraft.lastName),
          ]
            .filter(Boolean)
            .join(" ");

          req.session.pendingDraftRecovery = {
            registrationId: existingDraft.registration_id,
            userId: existingDraft.id,
          };

          return res.status(409).json({
            success: false,
            requiresConfirmation: true,
            maskedName,
          });
        }
        errors.email = "This email address is already registered.";
      }

      if (await nameExists(firstName, lastName, suffix, regId)) {
        errors.name = "A volunteer with this name already exists.";
      }

      if (Object.keys(errors).length > 0) {
        console.warn("[submit-nonProfileInfo] duplicate errors:", errors);
        return res.status(409).json({ success: false, fieldErrors: errors });
      }

      // UPDATE existing draft
      console.log("[submit-nonProfileInfo] Attempting updateDraftNameEmail...");
      let row = await updateDraftNameEmail(
        regId,
        firstName,
        lastName,
        suffix,
        email,
      );

      // If no update happened, INSERT new draft
      if (!row) {
        console.log(
          "[submit-nonProfileInfo] No draft updated; inserting draft...",
        );
        row = await insertDraftNameEmail(firstName, lastName, suffix, email);
        if (!row) {
          return res.status(500).json({
            success: false,
            fieldErrors: { form: "Failed to create registration." },
          });
        }
      }

      console.log("[submit-nonProfileInfo] row returned from DB:", row);

      req.session.userId = row.id;
      req.session.registrationId = row.registration_id;
      req.session.disableNameFields = true;

      req.app.locals.volunteerCache = await loadVolunteerCache();
      startDbUpdate(loadVolunteerCache, req.app);

      console.log("[session AFTER]", req.session);
      console.log("[submit-nonProfileInfo] SUCCESS (200)");
      console.log("──────────────────────────────────────────");

      return res.status(200).json({
        success: true,
        disableNameFields: true,
        hasActiveRegistration: true,
      });
    } catch (err) {
      console.error("submit-nonProfileInfo error:", err);
      return res.status(500).json({
        success: false,
        fieldErrors: { form: "Registration failed due to a server error." },
      });
    }
  });

  // ------------------------------------------------------------
  // POST — Volunteer Contact (phone)
  // ------------------------------------------------------------

  router.post("/submit-volunteerInfo", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      console.log("──────────────────────────────────────────");
      console.log("[POST /submit-volunteerInfo] HIT");
      console.log("[payload]", req.body);
      console.log("[session BEFORE]", req.session);

      const { firstName, lastName, suffix, phone, SMSCapable, whatsappid, sharePhoneWithNeighbours } =
        req.body;
      const namesEditable = !req.session.disableNameFields;
      const regId = req.session.registrationId;

      if ((namesEditable && (!firstName || !lastName)) || !phone) {
        return res.status(400).json({
          success: false,
          fieldErrors: {
            form: "First name, last name, and phone are required.",
          },
        });
      }

      if (!regId) {
        console.error(
          "[submit-volunteerInfo] No active registration — session expired.",
        );
        return res.status(400).json({
          success: false,
          fieldErrors: { form: "No active registration. Please start again." },
        });
      }

      const errors = {};

      if (namesEditable) {
        if (await nameExists(firstName, lastName, suffix, regId)) {
          errors.name = "A volunteer with this name already exists.";
        }
      }

      if (await phoneExists(phone, regId)) {
        errors.phone = "This phone number is already registered.";
      }

      if (Object.keys(errors).length > 0) {
        console.warn("[submit-volunteerInfo] duplicate errors:", errors);
        return res.status(409).json({ success: false, fieldErrors: errors });
      }

      console.log("[submit-volunteerInfo] Performing updateDraftNamePhone...");
      const row = await updateDraftNamePhone(
        regId,
        namesEditable ? firstName : null,
        namesEditable ? lastName : null,
        namesEditable ? suffix : null,
        phone,
        SMSCapable,
        whatsappid,
        // 3.11.1: share my phone with my shift neighbours (boolean, or left as it is)
        typeof sharePhoneWithNeighbours === "boolean" ? sharePhoneWithNeighbours : undefined,
      );

      if (!row) {
        console.error(
          "[submit-volunteerInfo] updateDraftNamePhone returned null",
        );
        return res.status(400).json({
          success: false,
          fieldErrors: {
            form: "Invalid or expired registration. Please restart.",
          },
        });
      }

      req.app.locals.volunteerCache = await loadVolunteerCache();

      console.log("[session AFTER]", req.session);
      console.log("[submit-volunteerInfo] SUCCESS");
      console.log("──────────────────────────────────────────");

      return res.json({ success: true });
    } catch (err) {
      console.error("submit-volunteerInfo error:", err);
      return res.status(500).json({
        success: false,
        fieldErrors: { form: "Failed to update phone information." },
      });
    }
  });

  // ------------------------------------------------------------
  // POST — Personal Info
  // ------------------------------------------------------------

  router.post("/submit-personalInfo", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      const regId = req.session.registrationId;
      if (!regId) return res.redirect("/email-pass");

      const { genderRaw, dobirthRaw, staminaRaw } = req.body;

      const gender = genderRaw?.trim().toLowerCase() || null;

      let dobirth = null;
      if (dobirthRaw) {
        const parsed = new Date(dobirthRaw);
        if (isNaN(parsed.valueOf())) {
          return res.errorPage(400, "Invalid date of birth.");
        }
        dobirth = parsed;
      }

      let stamina = null;
      if (typeof staminaRaw === "string") {
        const num = parseInt(staminaRaw.split("-")[0].trim(), 10);
        if (!isNaN(num)) stamina = num;
      }

      await updateDraftPersonalInfo(regId, { gender, dobirth, stamina });

      req.app.locals.volunteerCache = await loadVolunteerCache();
      req.session.gender = gender;

      return res.redirect("/congregationInfo");
    } catch (err) {
      console.error("submit-personalInfo error:", err);
      return res.errorPage(500, "Server error.");
    }
  });

  // ------------------------------------------------------------
  // POST — Congregation Info
  // ------------------------------------------------------------

  router.post("/submitCongregation", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      const regId = req.session.registrationId;
      if (!regId) return res.redirect("/email-pass");

      const {
        congAssigned,
        congregation,
        congregationOtherCity,
        congregationOtherState,
        congregationOtherLang,
        extraAttend,
      } = req.body;

      const assignedToConv = String(congAssigned).toLowerCase() === "yes";
      const attendExtra = String(extraAttend).toLowerCase() === "yes";

      let congregationValue = null;

      if (assignedToConv) {
        // 🔒 Normalize and validate congregation from dropdown
        const congregationTrimmed = (congregation || "").trim();

        // Block empty or whitespace-only values
        if (!congregationTrimmed) {
          return res.errorPage(400, getBrand().text("Congregation selection is required."));
          // (Optional: instead of .send, you could re-render the form with an error)
        }

        congregationValue = congregationTrimmed;
      } else {
        // Visiting congregation path
        const city = (congregationOtherCity || "").trim();
        const state = (congregationOtherState || "").trim().toUpperCase();
        const lang = (congregationOtherLang || "").trim().toUpperCase();

        if (!city || !state || !lang) {
          return res.errorPage(400, getBrand().text("Visiting congregation details are required."));
        }

        congregationValue = `${city}, ${state} - ${lang}`;
      }

      await updateDraftCongregationInfo(regId, {
        assignedToConv,
        congregation: congregationValue,
        attendExtra,
      });

      req.app.locals.volunteerCache = await loadVolunteerCache();

      return res.redirect("/spiritualInfo");
    } catch (err) {
      console.error("submit-congregationInfo error:", err);
      return res.errorPage(500, getBrand().text("Failed to save congregation information."));
    }
  });

  // ------------------------------------------------------------
  // POST — Spiritual Info
  // ------------------------------------------------------------

  router.post("/submitSpiritual", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      const regId = req.session.registrationId;
      if (!regId) return res.redirect("/email-pass");

      const { privileges } = req.body;
      const privilegeList = Array.isArray(privileges)
        ? privileges
        : privileges
          ? [privileges]
          : [];

      await updateDraftSpiritualInfo(regId, privilegeList);

      req.app.locals.volunteerCache = await loadVolunteerCache();

      return res.redirect("/notes");
    } catch (err) {
      console.error("submitSpiritual error:", err);
      return res.errorPage(500, getBrand().text("Failed to save spiritual information."));
    }
  });

  // ------------------------------------------------------------
  // POST — Notes
  // ------------------------------------------------------------

  router.post("/submitNotes", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    try {
      const regId = req.session.registrationId;
      if (!regId) return res.redirect("/email-pass");

      const notes = (req.body.notes || "").trim();
      await updateDraftNotes(regId, notes);

      req.app.locals.volunteerCache = await loadVolunteerCache();

      return res.redirect("/volunteerSummary");
    } catch (err) {
      console.error("submitNotes error:", err);
      return res.errorPage(500, "Failed to save extra notes.");
    }
  });

  // ------------------------------------------------------------
  // POST — Final Submission
  // ------------------------------------------------------------

  router.post("/submitSummary", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    const regId = req.session.registrationId;
    const isJson = req.is("application/json");

    try {
      if (!regId) {
        if (isJson) {
          return res.status(400).json({
            success: false,
            message: "No active registration. Please start again.",
          });
        }
        return res.redirect("/email-pass");
      }

      const ok = await markDraftCompleted(regId);
      if (ok && accountSenders) {
        // Phone-sharing consent message (3.14.0): once a year, skipped when
        // they answered the sharing question this year (they just did,
        // unless the draft is an old one). Not awaited: never holds up the page.
        const departmentId = req.departmentId ?? null;
        getVolunteerIdByRegistrationId(regId)
          .then((volunteerId) => volunteerId
            ? sendPhoneConsentMessage({ volunteerId, departmentId, trigger: "registration", senders: accountSenders })
            : null)
          .catch((err) => (logError || console.error)("submitSummary consent message:", err));
      }
      if (!ok) {
        if (isJson) {
          return res.status(400).json({
            success: false,
            message:
              "Your registration could not be finalized. Please restart the process.",
          });
        }
        return res.errorPage(400, "Your registration could not be finalized. Please restart.");
      }

      // Stop background DB updater for this app instance
      stopDbUpdate();

      // Destroy session, then respond appropriately
      req.session.destroy((err) => {
        if (err) {
          console.error("Error destroying session after summary:", err);
        }

        if (isJson) {
          // ✅ JSON response for modal+toast+client redirect
          return res.json({
            success: true,
            redirectUrl: "/", // client JS will redirect here after 5 seconds
          });
        }

        // ✅ Non-JS fallback: redirect to "formDone" page
        return res.redirect("/formDone");
      });
    } catch (err) {
      console.error("submitSummary error:", err);

      if (isJson) {
        return res.status(500).json({
          success: false,
          message: "Failed to finalize registration due to a server error.",
        });
      }

      return res.errorPage(500, "Failed to finalize registration.");
    }
  });

  // ------------------------------------------------------------
  // POST — EmailPass (registered users)
  // ------------------------------------------------------------

  router.post("/submit-emailPass", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    const sessionEmail = (req.session.emailPassSetup || "")
      .trim()
      .toLowerCase();
    const formEmail = (req.body.email || "").trim().toLowerCase();
    const { password } = req.body || {};
    const rawPassword = password || "";

    // In upgrade flow, session email is authoritative. Otherwise use form email.
    const effectiveEmail = sessionEmail || formEmail;
    const isUpgrade = !!sessionEmail;

    if (!effectiveEmail || !rawPassword) {
      return res.status(400).render("emailPass", {
        csrfToken: req.csrfToken(),
        email: "",
        isUpgrade,
        error: "Email and password are required.",
      });
    }

    try {
      let row;

      if (isUpgrade) {
        // UPGRADE: update existing volunteer_in row
        row = await upgradeDraftEmailPass(effectiveEmail, rawPassword);

        if (!row) {
          console.error(
            "submit-emailPass upgrade: row not found or update failed",
          );
          return res.status(500).render("emailPass", {
            csrfToken: req.csrfToken(),
            email: "",
            isUpgrade,
            error: "Failed to upgrade registration. Please try again.",
          });
        }

        // Clear the upgrade flag
        req.session.emailPassSetup = null;
      } else {
        // REPLACE WITH:
        // NEW SIGNUP: pre-check for duplicate before inserting.
        // Exclude draft-status rows so a user who started registration
        // but abandoned it can retry with the same email.
        if (await emailExists(effectiveEmail, null, true)) {
          return res.status(409).render("emailPass", {
            csrfToken: req.csrfToken(),
            email: "",
            isUpgrade: false,
            error: "This email is already registered. Try logging in instead.",
          });
        }

        // Check for an abandoned non-registered draft with this email.
        // Redirect back to the form with a pending flag so emailPass.js
        // can show the identity confirmation modal.
        const existingDraft = await getDraftByEmail(effectiveEmail);
        if (existingDraft) {
          const mask = (str) =>
            str ? str[0] + "*".repeat(Math.max(str.length - 1, 2)) : "";
          const maskedName = [
            mask(existingDraft.firstName),
            existingDraft.suffix ? mask(existingDraft.suffix) : null,
            mask(existingDraft.lastName),
          ]
            .filter(Boolean)
            .join(" ");

          req.session.pendingEmailPassRecovery = {
            registrationId: existingDraft.registration_id,
            userId: existingDraft.id,
            email: effectiveEmail,
          };

          return res.redirect(
            `/email-pass?pending=1&maskedName=${encodeURIComponent(maskedName)}`,
          );
        }

        row = await insertDraftEmailPass(effectiveEmail, rawPassword);

        if (!row) {
          return res.status(500).render("emailPass", {
            csrfToken: req.csrfToken(),
            email: "",
            isUpgrade: false,
            error: "Failed to create registration. Please try again.",
          });
        }
      }

      // Shared session setup for both new signups and upgrades
      req.session.userId = row.id;
      req.session.registrationId = row.registration_id;
      req.session.formCache = { email: effectiveEmail };

      return res.redirect("/volunteerIn");
    } catch (err) {
      // SQL unique constraint violation — email registered between check and insert
      if (err?.number === 2627 || err?.number === 2601) {
        return res.status(409).render("emailPass", {
          csrfToken: req.csrfToken(),
          email: "",
          isUpgrade,
          error: "This email is already registered. Try logging in instead.",
        });
      }

      console.error("submit-emailPass error:", err);
      return res.status(500).render("emailPass", {
        csrfToken: req.csrfToken(),
        email: "",
        isUpgrade,
        error: "Something went wrong. Please try again.",
      });
    }
  });

  /**
   * POST /confirm-draft-recovery
   * Called when the user confirms "yes, that's me" on the identity modal.
   * Promotes the pending draft recovery into the active session.
   */
  /**
   * POST /confirm-emailpass-recovery
   * Called when the user confirms identity on the emailPass confirmation modal.
   * Converts the pending non-registered draft to a registered draft using
   * the supplied password, then sets up the session.
   */
  router.post("/confirm-emailpass-recovery", publicRoute("volunteer registration"), csrfProtection, async (req, res) => {
    const pending = req.session.pendingEmailPassRecovery;
    if (!pending) {
      return res.status(400).json({ success: false, error: "No pending recovery." });
    }

    const { password, continueAsStandard } = req.body || {};

    // User chose to continue their existing standard account without upgrading.
    // Not while Standard accounts are off (3.14.0).
    if (continueAsStandard && !(await isBasicAccountsEnabled())) {
      return res.status(403).json({
        success: false,
        error: "Every account now needs a password. Enter one to finish your account.",
      });
    }
    if (continueAsStandard) {
      req.session.registrationId = pending.registrationId;
      req.session.userId = pending.userId;
      req.session.disableNameFields = true;
      req.session.pendingEmailPassRecovery = null;
      return res.json({ success: true });
    }

    if (!password) {
      return res.status(400).json({ success: false, error: "Password is required." });
    }

    const row = await insertDraftEmailPass(pending.email, password);
    if (!row) {
      return res.status(500).json({ success: false, error: "Failed to convert profile. Please try again." });
    }

    req.session.userId = row.id;
    req.session.registrationId = row.registration_id;
    req.session.formCache = { email: pending.email };
    req.session.pendingEmailPassRecovery = null;

    return res.json({ success: true });
  });

  router.post("/confirm-draft-recovery", publicRoute("volunteer registration"), csrfProtection, (req, res) => {
    const pending = req.session.pendingDraftRecovery;
    if (!pending) {
      return res
        .status(400)
        .json({ success: false, error: "No pending recovery." });
    }

    req.session.registrationId = pending.registrationId;
    req.session.userId = pending.userId;
    req.session.disableNameFields = true;
    req.session.pendingDraftRecovery = null;

    return res.json({ success: true });
  });
  /**
   * GET /create-profile
   * Landing page where volunteers choose between a Standard or Enhanced account.
   * No authentication required.
   */
  router.get("/create-profile", publicRoute("volunteer registration"), async (req, res) => {
    // 3.14.0: the Standard card only while basic accounts are on.
    res.render("registration/createProfileLaunch", {
      basicAccountsEnabled: await isBasicAccountsEnabled(),
    });
  });

  return router;
}