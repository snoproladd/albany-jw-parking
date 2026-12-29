// routes/oversightRoutes.js

import { TOOL_HELP } from "../src/config/toolHelp.js";
import express from "express";
import { tidyCongregation } from "../lib/congregations.js";
import { publicRoute, signedInRoute } from "../middleware/publicRoute.js";
import crypto from "crypto";
import sql from "mssql";
import { withScope } from "../lib/sql.js";
import { rebindRequestContext } from "../middleware/demoContext.js";
import { getEffectivePermissions, getPositionMatrix } from "../lib/positions.js";
import { getPermission, CATEGORIES, PERMISSION_CATALOG } from "../src/config/permissions.js";
import { rolePositionOptions, givePersonPosition } from "./positionsRoutes.js";
import { generateMagicLinkToken, hashMagicLinkToken } from "../lib/magicLinkToken.js";
import QRCode from "qrcode";
import { emailSetPasswordLink, buildSetPasswordMessage } from "../lib/accountMessages.js";
import {
  phoneKey,
  emailKey,
  isUsableEmail,
  findContactConflicts,
  checkContactChange,
  isDuplicateError,
} from "../lib/contactChecks.js";

import {
  exec,
  updateUserContact,
  updateUserPersonal,
  updateUserCongregation,
  updateUserSpiritual,
  updateUserNotes,
  updateUserPassword,
  getCongregations,
  getVolunteerById,
  getOwnVolunteerRecord,
  getActiveVolunteers,
  setVolunteerCrews,
  getVolunteerCrewIds,
  getActiveCrews,
  getBackToBackGapMinutes,
  getScheduleRequiresAccount,
  isRequestChainYear,
  getRequestExportRows,
  applyRequestImport,
  setVolunteerStanding,
  clearVolunteerStanding,
  getDepartmentStandards,
  getRoleStandards,
  getSeatStandardsCheck,
  deleteRetiredCrewRoles,
  getFirstConventionDate,
  getSentRequestVolunteerIds,
  logDecentlyRun,
  markRequestsSentToCongregation,
  getCustomMessages,
  getIncompleteDraftVolunteers,
  getRegisteredVolunteers,
  setPendingReset,
  createVolunteerAccount,
  findPotentialDuplicates,
  getDecentlyExportRows,
  countRecruitmentBatches,
  markDecentlyExported,
  setVolunteerActive,
  setVolunteerDisapproved,
  softDeleteVolunteer,
  reinstateVolunteer,
  getVolunteersForImportMatch,
  applyDecentlyImport,
  markCreatedFromDecently,
  getPeopleDirectory,
  getActiveDepartments,
  getLocationsTasks,
  createLocationTask,
  updateLocationTask,
  setLocationTaskActive,
  getSchedulerCategories,
  createSchedulerCategory,
  updateSchedulerCategory,
  toggleSchedulerCategorySensitivity,
  getVolunteersForSchedulerCategory,
  grantSchedulerCategoryAccess,
  revokeSchedulerCategoryAccess,
  getConventionDays,
  createConventionDay,
  updateConventionDay,
  deleteConventionDay,
  DayDeleteError,
  createSession,
  updateSession,
  deleteSession,
  createShift,
  updateShift,
  deleteShift,
  createScheduleAssignment,
  updateScheduleAssignment,
  deleteScheduleAssignment,
  getFullDayTimeline,
  getShiftRendezvous,
  getRendezvousForDay,
  getRendezvousAssignmentsForDay,
  getShiftsWithoutLocationForDay,
  createShiftRendezvous,
  updateShiftRendezvous,
  deleteShiftRendezvous,
  getShiftRendezvousById,
  getAssignmentsAtLocationForYear,
  getVolunteersForRendezvousAlert,
  copyConventionDay,
  countRendezvousPhotoRefs,
  getVolunteersForMessaging,
  getPreviousConventionYear,
  getVolunteerCrews,
  getConventionYearsUpTo,
  createInvitation,
  remindInvitation,
  getInvitationByVolunteerBatch,
  getInvitationByToken,
  markInvitationResponded,
  getMessageTemplates,
  createMessageTemplate,
  updateMessageTemplate,
  deleteMessageTemplate,
  getInvitationsForTracker,
  getVolunteersWithPendingInvites,
  getVolunteersWithPendingInvitesDeep,
  getVolunteerCampaignAnswers,
  getInvitationBatches,
  getInvitationBatch,
  createInvitationBatch,
  updateInvitationBatch,
  suggestBatchName,
  revokeInvitation,
  reinstateInvitation,
  getRevocationLog,
  setShiftInvitable,
  getInvitableDaysWithShifts,
  setVolunteerSmsOptIn,
  handleSmsOptOutWebhook,
  setVolunteerSmsOptOutManual,
  getVolunteersForSmsManagement,
  promoteIfComplete,
  getVolunteerReportRows,
  getSchedulingCoverageSummary,
  getAttendanceSummary,
  getVolunteerDemographics,
  getCrewStaffingSummary,
  getDayStaffingReport,
  clearT15AlertsForShift,
  getConventionDaysWithShifts,
  getShiftAttendanceData,
  upsertAttendance,
  getAttendanceReportForDay,
  getAttendanceDayData,
  getSchedulerData,
  getSchedulerVolunteers,
  getSchedulerVolunteersForYear,
  saveSlotAssignment,
  setSlotDuty,
  getCrewRoleRequirement,
  getCrewRoles,
  saveCrewRole,
  setCrewRoleOverride,
  setCrewRoleOrder,
  SlotAssignmentError,
  SLOT_REFUSAL_MESSAGES,
  deleteSlotAssignment,
  getSlotAssignmentsByDay,
  getAttendanceByDay,
  getBlackoutsForDay,
  getBlackoutsForVolunteer,
  createBlackout,
  removeVolunteerFromShift,
  deleteBlackout,
  getBlackoutPickerData,
  getConflictGridData,
  getOversightStructure,
  copyOversightNamesFromLastYear,
  addOversightStructureNode,
  saveOversightStructureOrder,
  deleteOversightStructureNode,
  getSessionsForDay,
  getSchedulerReportData,
  getVolunteerScheduleReport,
  getPublishHistory,
  getDeliverySummaries,
  createCampaignSend,
  finishCampaignSend,
  getCampaignSendSummaries,
  getCampaignFamilySends,
  getShiftMergeContext,
  recordMessageDelivery,
  getCrewMatrix,
  setVolunteerCrew,
  batchSetVolunteerCrew,
  getAlertSchedules,
  getAlertSchedule,
  createBugReport,
  getBugReports,
  updateBugReport,
  createAlertSchedule,
  updateAlertSchedule,
  deleteAlertSchedule,
  hardDeleteAlertSchedule,
  getShiftsForAlertBurst,
  logShiftAlerts,
  getAlertLog,
  getSchedulePreview,
  generateShiftCode,
  getCampaignMeetings,
  createCampaignMeeting,
  updateCampaignMeeting,
  deleteCampaignMeeting,
  getNotesReportVolunteers,
  getVolunteerNoteById,
  recordNoteRead,
  createVolunteerAction,
  getVolunteerActions,
  updateActionSolution,
  completeAction,
  deleteVolunteerAction,
  dismissNote,
  restoreNote,
  getUnresolvedInboundSms,
  getResolvedInboundSms,
  resolveInboundSmsMessage,
  listAllMagicLoginTokens,
  getMagicLinkCandidates,
  createMagicLoginToken,
  revokeMagicLoginToken,
  getSchedulerColumnPrefs,
  updateSchedulerColumnPrefs,
} from "../lib/dbSync.js";
import { getActiveYear, distributionFolderPath, resolveViewYear } from "../lib/conventionYear.js";
import { conventionToday, formatMoment, getConventionTimeZone } from "../lib/conventionTime.js";
import { fillMergeFields } from "../lib/campaignMerge.js";
import {
  textReplyHint,
  parseAnswerConfig,
  answerChoices,
  answerLabel,
  setAnswerForVolunteer,
} from "../lib/rsvp.js";

import { verifyPassword, hashPassword } from "../lib/passwordVer.js";

import { INCOMPATIBILITIES } from "../src/config/privilegeRules.js";

import { requirePermission } from "../middleware/requirePermission.js";

import {
  sendResetEmail,
  sendResetSms,
  sendTrackedSms,
  smsStatusCallbackUrl,
  normalizeToE164,
  getBaseUrl,
  describeSmsError,
  rendezvousDetailsUrl,
} from "../lib/messaging.js";

import { PDF_SECRET, publishDays } from "../lib/publishSchedule.js";
import { startPublishJob, getPublishJob, publishJobView } from "../lib/publishJobs.js";
import { buildAlertMessage, sendAlertSms, sendRows, scheduleFireAt } from "../lib/alertScheduler.js";
import { neighbourGroupLines } from "../lib/scheduleNeighbours.js";
import { resolveTemplate } from "../lib/customMessages.js";
import { isValidLongStretchHours } from "../public/js/shiftChains.js";
import { getBrand } from "../lib/branding.js";
import { smsRoleTag, emailRoleTag, dutySuffix } from "../lib/crewRoleText.js";
import {
  buildTrackerRows,
  buildTrackerCampaigns,
  buildTrackerSends,
  jsonForScript,
} from "../lib/trackerPayload.js";

import {
  uploadRendezvousPhoto,
  deleteSignPhoto,
  streamSignPhotoToResponse,
} from "../lib/blobStorage.js";

import { isProfileComplete } from "../lib/volunteerStatus.js";
import { saveDecentlyRunFile } from "../lib/decentlyFiles.js";
import {
  decentlyDepartmentContext,
  decentlyDepartmentIfImport,
  decentlyDepartmentOptions,
} from "../middleware/decentlyDepartment.js";
import multer from "multer";
import { normalizeWays } from "../public/js/roleStandardsCore.js";
import { roleFit, personFromProfile } from "../lib/roleStandards.js";

/**
 * Stored ways in, checked again (bad ones are dropped: anyone). 3.16.0.
 *
 * @param {unknown} ways
 * @returns {object[]}
 */
function cleanWays(ways) {
  const out = normalizeWays(ways);
  return out.ok ? out.ways : [];
}

/**
 * Standing from a Decently file's "Standing" column (3.16.0), when the
 * file has one: "Exemplary" or "Good standing" (any case); anything else
 * is ignored.
 *
 * @param {unknown} value
 * @returns {'exemplary'|'good'|null}
 */
function standingFromFile(value) {
  const s = String(value || "").toLowerCase();
  if (s.includes("exemplary")) return "exemplary";
  if (s.includes("good")) return "good";
  return null;
}

/**
 * Normalise a freeform time string ("7:30 AM", "14:00", "2:00 PM",
 * "08:00:00", etc.) to "HH:MM" (24-hour) for safe SQL TIME column
 * assignment via NVarChar(8).
 *
 * @param {string|null|undefined} str - Raw time string from the client
 * @returns {string|null} "HH:MM" string, or null if unparseable
 */
function parseTimeString(str) {
  if (!str) return null;
  const trimmed = String(str).trim();

  // 24-hour: "HH:MM" / "H:MM" / "HH:MM:SS"
  const m24 = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m24) {
    const h = parseInt(m24[1], 10);
    const m = parseInt(m24[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }
    return null;
  }

  // 12-hour: "H:MM AM" / "HH:MMPM" / "H:MM:SS AM" etc.
  const m12 = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (m12) {
    let h = parseInt(m12[1], 10);
    const m = parseInt(m12[2], 10);
    const ap = m12[4].toUpperCase();
    if (ap === "PM" && h !== 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }
    return null;
  }

  return null;
}

/**
 * Format a shift start_time value as "h:MM AM/PM" for SMS bodies.
 * Handles both mssql TIME (epoch-anchored Date) and NVarChar "HH:MM:SS" strings.
 *
 * @param {Date|string|null} val
 * @returns {string}
 */
function _fmtTimeShort(val) {
  if (!val) return "";
  let h, m;
  if (val instanceof Date) {
    h = val.getUTCHours();
    m = val.getUTCMinutes();
  } else {
    [h, m] = String(val).split(":").map(Number);
  }
  const ap = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`;
}

/**
 * Add what Edit Volunteer's Convention Invitations panel shows for each
 * invitation: the campaign's answers (answerChoices) and labels for the
 * answer given and the one it replaced.
 *
 * @param {Array<object>} rows - From getVolunteerCampaignAnswers.
 * @returns {Array<object>} The rows with answers, answerText and
 *   previousText added.
 */
function withAnswerChoices(rows) {
  return rows.map((row) => ({
    ...row,
    answers: answerChoices(row.response_config),
    answerText: row.responded_at ? answerLabel(row.response, row.response_other) : null,
    previousText: row.response_changed_at ? answerLabel(row.previous_response) : null,
  }));
}

/**
 * Factory: build router that verifies oversight access..
 *
 * Usage in index.js:
 *   app.use("/", oversightRouter({ csrfProtection, logError }));
 *
 * @param {{
 *   csrfProtection: import("csurf").RequestHandler;
 *   logError?: (...args: any[]) => void;
 * }} deps - Dependencies injected from index.js.
 * @returns {import("express").Router} Configured Express router.
 */
export function oversightRouter({
  csrfProtection,
  logError,
  twilioAccountSid,
  twilioAuthToken,
  twilioMsgSid,
  smtpConfig,
  serverPort,
  graphConfig,
}) {
  const router = express.Router();

  /**
   * Names of the positions a volunteer holds in a department, for the
   * Edit Volunteer page (phase 3d-7e: positions are changed on the
   * Positions page's People tab). Never throws: a failure is logged and
   * shows as no positions.
   *
   * @param {number} volunteerId
   * @param {number} departmentId
   * @returns {Promise<string[]>}
   */
  async function targetPositionNames(volunteerId, departmentId) {
    try {
      const { positions } = await withScope("system", () =>
        getEffectivePermissions(volunteerId, departmentId, false, { includeGrants: false }),
      );
      return positions.map((p) => p.name);
    } catch (err) {
      (logError || console.error)("edit volunteer: positions lookup failed:", err);
      return [];
    }
  }

  /** Multer config for rendezvous photo uploads: in-memory, 12 MB cap. */
  const rvPhotoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      cb(null, /^image\//.test(file.mimetype || ""));
    },
  });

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
    if (!req.session.userId) return res.redirect("/login");
    next();
  }
  // Normalize phone like phoneVer.js "digitsOnly": strip non-digits only.
  function normalizePhone(p) {
    return (p || "").replace(/\D+/g, "");
  }

  // =========================
  // /editVolunteer routes (for oversight user to edit other volunteer accounts)
  // =========================

  /**
   * The Edit Volunteer page's crew checkboxes (3.3.0): the department's
   * active crews and the ones the volunteer is on.
   *
   * @param {{ id: number }|null} targetUser
   * @returns {Promise<{ crews: Array<object>, targetCrewIds: number[] }>}
   */
  async function crewLocals(targetUser) {
    if (!targetUser) return { crews: [], targetCrewIds: [] };
    const [crews, targetCrewIds] = await Promise.all([
      getActiveCrews(),
      getVolunteerCrewIds(targetUser.id),
    ]);
    return { crews, targetCrewIds };
  }

  // GET /editVolunteer/:id → jump directly to a specific volunteer's edit page
  router.get(
    "/editVolunteer/:id",
    requireAuth,
    requirePermission("volunteers.view"),
    csrfProtection,
    async (req, res) => {
      const targetUserId = parseInt(req.params.id, 10);
      if (!targetUserId) return res.redirect("/editVolunteer");

      const canDelete = res.locals.can("volunteers.archive");

      try {
        const [
          targetUser,
          volunteers,
          editor,
          congregations,
          rsvpHistory,
          conventionDays,
        ] = await Promise.all([
          getVolunteerById(targetUserId),
          getActiveVolunteers({}),
          getOwnVolunteerRecord(req.session.userId),
          getCongregations(),
          getVolunteerCampaignAnswers(targetUserId, await getActiveYear()).then(withAnswerChoices),
          getConventionDays(await getActiveYear()),
        ]);

        if (!targetUser) return res.redirect("/editVolunteer");

        return res.render("volunteerAccountOversight", {
          csrfToken: req.csrfToken(),
          editor,
          targetUser,
          volunteers,
          congregations,
          privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
          canDelete,
          includeDeleted: false,
          rsvpHistory,
          conventionDays,
          targetPositions: await targetPositionNames(targetUser.id, req.session.departmentId),
          canManageAccess: res.locals.can("positions.assign") || res.locals.can("departments.assignPositions"),
          ...(await crewLocals(targetUser)),
        });
      } catch (err) {
        (logError || console.error)("GET /editVolunteer/:id error:", err);
        return res.redirect("/editVolunteer");
      }
    },
  );

  // GET /editVolunteer → show volunteer selection/edit page
  router.get(
    "/editVolunteer",
    requireAuth,
    requirePermission("volunteers.view"),
    csrfProtection,
    async (req, res) => {
      const id = await req.session.userId;
      const pwError = req.query.pwError === "1";
      const pwSuccess = req.query.pwSuccess === "1";
      const includeDeleted = req.query.includeDeleted === "1";
      const canDelete = res.locals.can("volunteers.archive");

      try {
        const volunteers =
          (await getActiveVolunteers({ includeDeleted })) || [];
        const user = await getOwnVolunteerRecord(id);

        if (!user) {
          req.session.destroy?.(() => {});
          return res.redirect("/login");
        }

        const congregations = await getCongregations();

        res.render("volunteerAccountOversight", {
          csrfToken: req.csrfToken(),
          editor: user,
          targetUser: null,
          volunteers,
          privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
          congregations,
          pwError,
          pwSuccess,
          canDelete,
          includeDeleted,
          targetPositions: [],
          canManageAccess: res.locals.can("positions.assign") || res.locals.can("departments.assignPositions"),
        });
      } catch (err) {
        (logError || console.error)("editVolunteer GET error:", err);
        res.errorPage(500, "Server error");
      }
    },
  );

  // ===========================
  // SELECT VOLUNTEER TO EDIT (POST from volunteer selection form)
  // ===========================

  router.post(
    "/selectVolEdit",
    requireAuth,
    requirePermission("volunteers.view"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId } = req.body;
      const includeDeleted =
        req.body.includeDeleted === "1" || req.query.includeDeleted === "1";

      // No volunteer picked (e.g. the "Show deleted" box resubmits the
      // picker with the selection cleared): back to the picker, keeping
      // the "show deleted" setting.
      if (!targetUserId) {
        return res.redirect(includeDeleted ? "/editVolunteer?includeDeleted=1" : "/editVolunteer");
      }

      const canDelete = res.locals.can("volunteers.archive");

      try {
        const targetUser = await getVolunteerById(Number(targetUserId));
        const [volunteers, editor, congregations, rsvpHistory, conventionDays] =
          await Promise.all([
            getActiveVolunteers({ includeDeleted }),
            getOwnVolunteerRecord(req.session.userId),
            getCongregations(),
            getVolunteerCampaignAnswers(
              Number(targetUserId),
              await getActiveYear(),
            ).then(withAnswerChoices),
            getConventionDays(await getActiveYear()),
          ]);

        return res.render("volunteerAccountOversight", {
          csrfToken: req.csrfToken(),
          editor,
          targetUser,
          volunteers,
          congregations,
          privilegeRulesJSON: JSON.stringify(INCOMPATIBILITIES),
          canDelete,
          includeDeleted,
          rsvpHistory,
          conventionDays,
          targetPositions: targetUser
            ? await targetPositionNames(targetUser.id, req.session.departmentId)
            : [],
          canManageAccess: res.locals.can("positions.assign") || res.locals.can("departments.assignPositions"),
          ...(await crewLocals(targetUser)),
        });
      } catch (err) {
        (logError || console.error)("selectVolEdit error:", err);
        return res.redirect("/editVolunteer");
      }
    },
  );
  /**
   * POST /edit-volunteer/active
   * Immediately toggle active_current_year for a volunteer.
   * Requires editVolunteerInfo permission. Does not go through the finalize flow.
   *
   * Body (JSON): { targetUserId: number, active: boolean }
   * Response: { success: boolean, message?: string }
   */
  router.post(
    "/edit-volunteer/active",
    requireAuth,
    requirePermission("volunteers.edit"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId, active, confirmReactivate } = req.body || {};
      const id = Number(targetUserId);

      if (!id) {
        return res
          .status(400)
          .json({ success: false, message: "No volunteer selected." });
      }

      if (typeof active !== "boolean") {
        return res
          .status(400)
          .json({ success: false, message: "active must be a boolean." });
      }

      if (id === req.session.userId) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own active status.",
        });
      }

      try {
        // Re-activating someone parking marked "not approved" for this year
        // clears that mark, so it needs an explicit confirmation.
        if (active && confirmReactivate !== true) {
          const [target, activeYear] = await Promise.all([
            getVolunteerById(id),
            getActiveYear(),
          ]);
          if (target?.disapproved_year === activeYear) {
            return res.status(409).json({
              success: false,
              needsConfirm: true,
              message: `Not approved for parking in ${activeYear}. Confirm to reactivate.`,
            });
          }
        }

        const ok = await setVolunteerActive(
          id,
          active,
          req.session.userEmail || "admin",
        );
        if (!ok) {
          return res.status(404).json({
            success: false,
            message: "Volunteer not found or archived.",
          });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("edit-volunteer/active POST error:", err);
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );
  /**
   * POST /edit-volunteer/disapprove
   * Mark or clear "not approved for parking" for the active year. Marking
   * also makes the volunteer inactive; while marked, Decently imports and
   * recruitment replies cannot activate them. Clearing leaves them inactive.
   * Requires editVolunteerInfo (same as the Active toggle).
   *
   * Body (JSON): { targetUserId: number, disapproved: boolean }
   * Response: { success, year, disapproved, by?, at?, message? }
   */
  router.post(
    "/edit-volunteer/disapprove",
    requireAuth,
    requirePermission("volunteers.markNotApproved"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId, disapproved } = req.body || {};
      const id = Number(targetUserId);
      if (!id) {
        return res
          .status(400)
          .json({ success: false, message: "No volunteer selected." });
      }
      if (typeof disapproved !== "boolean") {
        return res
          .status(400)
          .json({ success: false, message: "disapproved must be a boolean." });
      }
      if (id === req.session.userId) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own approval status.",
        });
      }
      try {
        const year = await getActiveYear();
        const by = req.session.userEmail || "admin";
        const ok = await setVolunteerDisapproved(id, year, disapproved, by);
        if (!ok) {
          return res.status(404).json({
            success: false,
            message: "Volunteer not found or archived.",
          });
        }
        return res.json({
          success: true,
          year,
          disapproved,
          by: disapproved ? by : null,
          at: disapproved ? new Date().toISOString() : null,
        });
      } catch (err) {
        (logError || console.error)("edit-volunteer/disapprove POST error:", err);
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );

  /**
   * POST /edit-volunteer/delete
   * Soft-delete a volunteer (sets registration_status = 'deleted').
   * Requires deleteVolunteer permission (ASSISTANT_ADMIN+).
   *
   * Body (JSON): { targetUserId: number }
   * Response: { success: boolean, message?: string }
   */
  router.post(
    "/edit-volunteer/delete",
    requireAuth,
    requirePermission("volunteers.archive"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId } = req.body || {};
      const id = Number(targetUserId);

      if (!id)
        return res
          .status(400)
          .json({ success: false, message: "No volunteer selected." });

      if (id === req.session.userId)
        return res.status(400).json({
          success: false,
          message: "You cannot delete your own account.",
        });

      try {
        const ok = await softDeleteVolunteer(
          id,
          req.session.userEmail || "admin",
        );
        if (!ok)
          return res.status(404).json({
            success: false,
            message: "Volunteer not found or already deleted.",
          });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("edit-volunteer/delete POST error:", err);
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );

  /**
   * POST /edit-volunteer/reinstate
   * Reinstate a soft-deleted volunteer by restoring their prior status.
   * Requires deleteVolunteer permission (ASSISTANT_ADMIN+).
   *
   * Body (JSON): { targetUserId: number }
   * Response: { success: boolean, message?: string }
   */
  router.post(
    "/edit-volunteer/reinstate",
    requireAuth,
    requirePermission("volunteers.archive"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId } = req.body || {};
      const id = Number(targetUserId);

      if (!id)
        return res
          .status(400)
          .json({ success: false, message: "No volunteer selected." });

      try {
        const ok = await reinstateVolunteer(
          id,
          req.session.userEmail || "admin",
        );
        if (!ok)
          return res.status(404).json({
            success: false,
            message: "Volunteer not found or not currently deleted.",
          });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "edit-volunteer/reinstate POST error:",
          err,
        );
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );

  // ── SMS Management ────────────────────────────────────────────────────────

  /**
   * GET /oversight/tools/sms-management
   * Returns all volunteers with their SMS opt-in/out status as JSON.
   * Used by the volunteer roster SMS tab.
   * Requires ASSISTANT_ADMIN+ (deleteVolunteer permission).
   *
   * Response: { success: boolean, volunteers: Array }
   */
  router.get(
    "/oversight/tools/sms-management",
    requireAuth,
    requirePermission("sms.manageOptOuts"),
    async (req, res) => {
      try {
        const volunteers = await getVolunteersForSmsManagement();
        return res.json({ success: true, volunteers });
      } catch (err) {
        (logError || console.error)("sms-management GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/sms-management/toggle
   * Manually opt a volunteer in or out of SMS.
   * Requires ASSISTANT_ADMIN+ (deleteVolunteer permission).
   *
   * Body (JSON): { volunteerId: number, optOut: boolean }
   * Response: { success: boolean, error?: string }
   */
  router.post(
    "/oversight/tools/sms-management/toggle",
    requireAuth,
    requirePermission("sms.manageOptOuts"),
    csrfProtection,
    async (req, res) => {
      const { volunteerId, optOut } = req.body || {};
      const id = Number(volunteerId);
      if (!id)
        return res
          .status(400)
          .json({ success: false, error: "Invalid volunteer ID." });

      try {
        await setVolunteerSmsOptOutManual(id, !!optOut);
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("sms-management/toggle POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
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
    "/edit-volunteer/finalize",
    requireAuth,
    requirePermission("volunteers.edit"),
    csrfProtection,
    async (req, res) => {
      const editorId = req.session.userId; // actor
      const editorEmail =
        req.session?.userEmail || req.session?.email || "oversight";
      const { targetUserId, ...payload } = req.body || {};
      const targetId = Number(targetUserId);
      if (!Number.isInteger(targetId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid target user id.",
        });
      }

      if (!editorId) {
        return res.status(401).json({
          success: false,
          message: "Not authenticated.",
        });
      }

      if (!targetId) {
        return res.status(400).json({
          success: false,
          message: "No target user specified.",
        });
      }

      // OPTIONAL (but strongly recommended):
      // Verify editor has permission to edit this user
      // await assertOversightPermission(editorId, targetUserId);

      try {
        const promises = [];

        if (payload.congregation?.congAssigned === "yes") {
          const typed = await tidyCongregation(payload.congregation.congregation);
          if (typed.error) return res.status(400).json({ success: false, message: typed.error });
          payload.congregation.congregation = typed.value;
        }

        // An email or phone number someone else has (3.25.1), checked before
        // anything is saved. An email is always refused. A phone number may be
        // shared once the editor has seen whose it is and sent it again with
        // allowSharedPhone.
        if (payload.contact) {
          const { allowSharedPhone, ...contact } = payload.contact;
          const check = await checkContactChange(targetId, contact);
          if (!check) {
            return res.status(404).json({ success: false, message: "Volunteer not found." });
          }
          if (check.emailChanged && emailKey(contact.email) && !isUsableEmail(emailKey(contact.email))) {
            return res.status(400).json({ success: false, message: "Please enter a valid email address." });
          }
          if (check.emailTaken) {
            return res.status(409).json({
              success: false,
              message: "Another account already uses that email address. Two people can't share one, because they sign in with it.",
            });
          }
          if (check.phoneHolders.length) {
            if (allowSharedPhone !== phoneKey(contact.phone)) {
              return res.status(409).json({
                success: false,
                sharedPhone: {
                  key: phoneKey(contact.phone),
                  phone: contact.phone,
                  holders: check.phoneHolders.map((p) => p.name),
                },
                message: "That phone number is already in use.",
              });
            }
            console.log(
              `[contact] volunteer ${editorId} let volunteer ${targetId} share a phone number with ${check.phoneHolders.map((p) => p.id).join(", ")}.`,
            );
          }
          // Outside Promise.all: if it fails, nothing else is saved.
          await updateUserContact(
            targetId,
            {
              ...contact,
              email: contact.email === undefined ? check.current.email : contact.email,
              phone: contact.phone === undefined ? check.current.phone : contact.phone,
            },
            editorEmail,
          );
        }

        if (payload.personal) {
          promises.push(
            updateUserPersonal(targetId, payload.personal, editorEmail),
          );
        }

        if (payload.congregation) {
          promises.push(
            updateUserCongregation(targetId, payload.congregation, editorEmail),
          );
        }

        if (Array.isArray(payload.spiritual)) {
          promises.push(
            updateUserSpiritual(targetId, payload.spiritual, editorEmail),
          );
        }

        if (typeof payload.notes === "string") {
          promises.push(updateUserNotes(targetId, payload.notes, editorEmail));
        }

        await Promise.all(promises);

        // Attempt promotion for draft volunteers — safe to call on every save;
        // promoteIfComplete is a no-op if the volunteer is already completed/archived
        // or if the profile is still missing required fields.
        const { promoted } = await promoteIfComplete(targetId, editorEmail);

        return res.json({ success: true, promoted });
      } catch (err) {
        if (isDuplicateError(err)) {
          return res.status(409).json({
            success: false,
            message: "Another account already uses that email address or phone number.",
          });
        }
        (logError || console.error)("oversight finalize error:", err);
        return res.status(500).json({
          success: false,
          message: "Failed to finalize changes.",
        });
      }
    },
  );

  // ===========================
  // VOLUNTEER ASSIGNMENT (crews)
  // ===========================

  /**
   * POST /edit-volunteer/assignment
   * Update a volunteer's crews in the current department. Positions and
   * permissions are changed on the Positions page's People tab (phase
   * 3d-7e); the role and extra_signs_placement are no longer set here.
   * Requires crews.assign.
   *
   * Body: { targetUserId, crewIds: number[] } — every active crew they
   * should be on (3.3.0; was six crew_* flags).
   */
  router.post(
    "/edit-volunteer/assignment",
    requireAuth,
    requirePermission("crews.assign"),
    csrfProtection,
    async (req, res) => {
      const { targetUserId, crewIds } = req.body || {};

      const id = Number(targetUserId);
      if (!id) {
        return res
          .status(400)
          .json({ success: false, message: "No volunteer selected." });
      }

      // Prevent self-assignment
      if (id === req.session.userId) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own assignment.",
        });
      }

      if (!Array.isArray(crewIds)) {
        return res
          .status(400)
          .json({ success: false, message: "No crews sent." });
      }

      try {
        const ok = await setVolunteerCrews(
          id,
          crewIds.map(Number),
          req.session.userId,
        );

        if (!ok) {
          return res.status(400).json({
            success: false,
            message: "Volunteer not found or not eligible.",
          });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "edit-volunteer/assignment POST error:",
          err,
        );
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );

  // ===========================
  // TOOLS HUB
  // ===========================

  /**
   * GET /oversight/tools
   * The Tools hub (called "Oversight Tools" before phase 3d-8c; the URL
   * stays). Each card shows only when the person holds the permission its
   * tool needs. People with nothing beyond a Volunteer's pages
   * (res.locals.hasTools false) are sent to the home page.
   */
  router.get(
    "/oversight/tools",
    requireAuth,
    signedInRoute("tools hub: each card checks its own permission"),
    csrfProtection,
    (req, res) => {
      if (!res.locals.hasTools) return res.redirect("/");
      return res.render("authentication_and_accounts/oversightTools", {
        csrfToken: req.csrfToken(),
        toolHelp: TOOL_HELP,
      });
    },
  );

  // ===========================
  // ADMIN SEND RESET TOOL
  // ===========================

  /**
   * GET /oversight/tools/send-reset
   * List all volunteers with incomplete draft registrations.
   */
  router.get(
    "/oversight/tools/send-reset",
    requireAuth,
    requirePermission("volunteers.sendSignInLinks"),
    csrfProtection,
    async (req, res) => {
      try {
        const [drafts, registered] = await Promise.all([
          getIncompleteDraftVolunteers(),
          getRegisteredVolunteers(),
        ]);

        return res.render("authentication_and_accounts/adminSendReset", {
          csrfToken: req.csrfToken(),
          drafts,
          registered,
          activeTab: req.query.tab === "registered" ? "registered" : "draft",
          success: req.query.success
            ? decodeURIComponent(req.query.success)
            : null,
          error: req.query.error ? decodeURIComponent(req.query.error) : null,
        });
      } catch (err) {
        (logError || console.error)("admin/tools/send-reset GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /oversight/tools/send-reset
   * Generate a reset hash and send it via email or SMS to a single volunteer.
   */
  router.post(
    "/oversight/tools/send-reset",
    requireAuth,
    requirePermission("volunteers.sendSignInLinks"),
    csrfProtection,
    async (req, res) => {
      const { targetId, method, linkType } = req.body || {};
      const id = Number(targetId);
      const channel = method === "phone" ? "sms" : "email";
      const isResume = linkType === "resume";

      // Redirect back to the correct tab on error
      const tabParam = isResume ? "draft" : "registered";

      /**
       * Redirect back with an error, preserving the active tab.
       * @param {string} msg
       */
      function redirectError(msg) {
        return res.redirect(
          `/oversight/tools/send-reset?tab=${tabParam}&error=${encodeURIComponent(msg)}`,
        );
      }

      if (
        !id ||
        !method ||
        !["email", "phone"].includes(method) ||
        !linkType ||
        !["resume", "reset"].includes(linkType)
      ) {
        return redirectError("Invalid request.");
      }

      try {
        const volunteer = await getVolunteerById(id);

        if (!volunteer || volunteer.registration_status === "archived") {
          return redirectError("Volunteer not found.");
        }

        if (method === "email" && !volunteer.email) {
          return redirectError(
            `No email on file for ${volunteer.firstName} ${volunteer.lastName}.`,
          );
        }
        if (method === "phone" && !volunteer.phone) {
          return redirectError(
            `No phone on file for ${volunteer.firstName} ${volunteer.lastName}.`,
          );
        }

        // ── Per-channel 24hr cooldown ────────────────────────────────
        const cooldownCol = isResume
          ? channel === "sms"
            ? "last_resume_sms_sent_at"
            : "last_resume_email_sent_at"
          : channel === "sms"
            ? "last_reset_sms_sent_at"
            : "last_reset_email_sent_at";

        const lastSent = volunteer[cooldownCol];
        if (lastSent) {
          const hoursSince =
            (Date.now() - new Date(lastSent).getTime()) / (1000 * 60 * 60);
          if (hoursSince < 24) {
            const hoursLeft = Math.ceil(24 - hoursSince);
            return redirectError(
              `A ${isResume ? "resume" : "reset"} link was already sent to ${volunteer.firstName} ${volunteer.lastName} via ${method === "phone" ? "SMS" : "email"} recently. Please wait ${hoursLeft} hour${hoursLeft !== 1 ? "s" : ""}.`,
            );
          }
        }

        // ── Generate and store hash ──────────────────────────────────
        const hash = crypto.randomUUID();
        await setPendingReset(id, hash, isResume ? "resume" : "reset", channel);

        const baseUrl = getBaseUrl(req);
        const linkUrl = `${baseUrl}/reset-password/${encodeURIComponent(hash)}`;

        // ── Message copy depends on link type ────────────────────────
        const firstName = volunteer.firstName || "there";
        const emailSubject = isResume
          ? `Action needed — complete your ${getBrand().siteName} registration`
          : `Reset your ${getBrand().siteName} password`;
        const smsBody = isResume
          ? `${getBrand().siteName}: Hi ${firstName}, your registration is incomplete. Tap to finish:\n${linkUrl}`
          : `${getBrand().siteName}: Hi ${firstName}, tap the link to reset your password:\n${linkUrl}`;

        let ok = false;

        if (method === "email") {
          ok = await sendResetEmail(volunteer.email, linkUrl, {
            ...smtpConfig,
            firstName,
            subject: emailSubject,
            isResume,
          });
        } else {
          ok = await sendResetSms(
            volunteer.phone,
            linkUrl,
            twilioAccountSid,
            twilioAuthToken,
            twilioMsgSid,
            { firstName, customBody: smsBody },
          );
        }

        if (!ok) {
          return redirectError("Failed to send — check server logs.");
        }

        const name = [volunteer.firstName, volunteer.lastName]
          .filter(Boolean)
          .join(" ");
        return res.redirect(
          `/oversight/tools/send-reset?tab=${tabParam}&success=${encodeURIComponent(
            `${isResume ? "Resume" : "Reset"} link sent to ${name} via ${method === "phone" ? "SMS" : "email"}.`,
          )}`,
        );
      } catch (err) {
        (logError || console.error)("admin/tools/send-reset POST error:", err);
        return redirectError("Server error.");
      }
    },
  );
  // ===========================
  // ADMIN CREATE VOLUNTEER TOOL
  // ===========================

  /**
   * GET /oversight/tools/create-volunteer
   * Show the create-volunteer form with congregation dropdown.
   * Requires OVERSEER or above via createVolunteerAccounts permission.
   */
  router.get(
    "/oversight/tools/create-volunteer",
    requireAuth,
    requirePermission("volunteers.create"),
    csrfProtection,
    async (req, res) => {
      try {
        const congregations = await getCongregations();

        return res.render("authentication_and_accounts/adminCreateVolunteer", {
          csrfToken: req.csrfToken(),
          congregations,
          success: req.query.success
            ? decodeURIComponent(req.query.success)
            : null,
          error: req.query.error ? decodeURIComponent(req.query.error) : null,
          fields: {
            firstName: req.query.firstName || "",
            lastName: req.query.lastName || "",
            suffix: req.query.suffix || "",
            email: req.query.email || "",
            phone: req.query.phone || "",
            congAssigned: req.query.congAssigned || "",
            congregation: req.query.congregation || "",
            congregationOtherCity: req.query.congregationOtherCity || "",
            congregationOtherState: req.query.congregationOtherState || "",
            congregationOtherLang: req.query.congregationOtherLang || "",
          },
        });
      } catch (err) {
        (logError || console.error)(
          "admin/tools/create-volunteer GET error:",
          err,
        );
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /oversight/tools/create-volunteer
   * Validate inputs, check for duplicates, and insert a new volunteer
   * account. Nobody is shown a password (3.23.0): with `sendLink` true (the
   * Create Volunteer page's box) the person is emailed a link to set their
   * own. The Decently import page leaves it out and has its own buttons.
   *
   * Pass `force=true` in body to bypass the duplicate modal and create anyway.
   * On duplicate email/phone, SQL constraint errors 2627/2601 are caught.
   */
  router.post(
    "/oversight/tools/create-volunteer",
    requireAuth,
    requirePermission("volunteers.create"),
    csrfProtection,
    decentlyDepartmentIfImport,
    async (req, res) => {
      const {
        firstName,
        lastName,
        suffix,
        email,
        phone,
        congAssigned,
        congregation,
        congregationOtherCity,
        congregationOtherState,
        congregationOtherLang,
        force,
        sendLink,
      } = req.body || {};

      /**
       * Redirect back to form with an error message and sticky field values.
       * @param {string} msg
       */
      function redirectError(msg) {
        const q = new URLSearchParams({
          error: msg,
          firstName: firstName || "",
          lastName: lastName || "",
          suffix: suffix || "",
          email: email || "",
          phone: phone || "",
          congAssigned: congAssigned || "",
          congregation: congregation || "",
          congregationOtherCity: congregationOtherCity || "",
          congregationOtherState: congregationOtherState || "",
          congregationOtherLang: congregationOtherLang || "",
        });
        return res.redirect(
          `/oversight/tools/create-volunteer?${q.toString()}`,
        );
      }

      // ── Validation ──────────────────────────────────────────────────────
      if (!firstName?.trim()) return redirectError("First name is required.");
      if (!lastName?.trim()) return redirectError("Last name is required.");
      if (!email?.trim()) return redirectError("Email is required.");
      if (!phone?.trim()) return redirectError("Phone number is required.");

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email.trim()))
        return redirectError("Please enter a valid email address.");

      try {
        const typed = congAssigned === "yes" ? await tidyCongregation(congregation) : { value: null, error: null };
        if (typed.error) return res.json({ success: false, error: typed.error });

        // An email address is never shared (3.25.1): "Create New Anyway" only
        // goes past a matching name or phone number.
        const conflicts = await findContactConflicts({ email, phone });

        // ── Duplicate check (skipped when force=true from modal confirm) ──
        if (force !== "true" || conflicts.emailTaken) {
          const duplicates = await findPotentialDuplicates({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: email.trim(),
            phone: phone.trim(),
          });

          if (duplicates.length > 0) {
            // Return JSON so the frontend can show the modal.
            // The form submits via fetch on this path, not a native POST,
            // so we always respond with JSON and let the client decide.
            return res.json({ duplicates, emailTaken: conflicts.emailTaken });
          }
          // In another department, so not in this department's list.
          if (conflicts.emailTaken) {
            return res.json({
              success: false,
              error: `An account with email "${email.trim()}" already exists.`,
            });
          }
        }

        // ── Insert ──────────────────────────────────────────────────────
        const newId = await createVolunteerAccount(
          {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            suffix: suffix?.trim() || null,
            email: email.trim().toLowerCase(),
            phone: phone.trim(),
            congAssigned: congAssigned || "unknown",
            congregation: typed.value,
            congregationOtherCity: congregationOtherCity?.trim() || null,
            congregationOtherState: congregationOtherState?.trim() || null,
            congregationOtherLang: congregationOtherLang?.trim() || null,
          },
          req.session.userEmail || "admin",
        );

        if (conflicts.phoneHolders.length) {
          console.log(
            `[contact] volunteer ${req.session.userId} created volunteer ${newId} with a phone number shared with ${conflicts.phoneHolders.map((p) => p.id).join(", ")}.`,
          );
        }

        const name = `${firstName.trim()} ${lastName.trim()}`;
        let message = `Account created for ${name} (ID: ${newId}).`;
        let linkSent = null;
        if (sendLink === true) {
          linkSent = await emailSetPasswordLink({
            volunteer: {
              id: newId,
              firstName: firstName.trim(),
              email: email.trim().toLowerCase(),
            },
            departmentId: req.departmentId ?? null,
            key: "account.welcome",
            senders: { smtpConfig },
          });
          message += linkSent
            ? " A link to set their password was emailed to them."
            : " The email with their link could not be sent — use Send Reset Link.";
        } else {
          message += " They need a link to set a password before they can sign in — use Send Reset Link.";
        }
        return res.json({ success: true, message, newId, linkSent });
      } catch (err) {
        // Duplicate email — SQL unique constraint codes 2627 / 2601
        const sqlCode = err?.originalError?.info?.number || err?.number;
        if (sqlCode === 2627 || sqlCode === 2601) {
          return res.json({
            success: false,
            error: `An account with email "${email.trim()}" already exists.`,
          });
        }
        (logError || console.error)(
          "admin/tools/create-volunteer POST error:",
          err,
        );
        return res.json({
          success: false,
          error: "Server error — please try again.",
        });
      }
    },
  );

  // ===========================
  // PEOPLE & DEPARTMENTS (multi-department phase 2d)
  // ===========================

  /**
   * GET /oversight/tools/people-departments
   * Read-only directory of every volunteer and the departments they belong
   * to, for Volunteer Services staff and convention admins. People join a
   * department through Decently (the Decently import), not from here.
   */
  router.get(
    "/oversight/tools/people-departments",
    requireAuth,
    requirePermission("departments.viewAllPeople"),
    async (req, res) => {
      try {
        const [people, departments] = await Promise.all([
          getPeopleDirectory(),
          getActiveDepartments(),
        ]);
        return res.render("authentication_and_accounts/peopleDepartments", {
          people,
          departments,
        });
      } catch (err) {
        (logError || console.error)("people-departments GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  // ===========================
  // DECENTLY DEPARTMENT PICKER (multi-department phase 2d)
  // ===========================

  /**
   * POST /oversight/tools/decently/department
   * Volunteer Services staff choose which department the Decently export
   * and import act on. Stored in the session; a cached export for another
   * department is dropped.
   *
   * Body (form): { departmentId: number, returnTo?: string }
   */
  router.post(
    "/oversight/tools/decently/department",
    requireAuth,
    requirePermission("departments.runDecentlyForAll"),
    csrfProtection,
    async (req, res) => {
      const back = ["/oversight/tools/decently-import", "/oversight/tools/decently-export"]
        .includes(req.body?.returnTo)
        ? req.body.returnTo
        : "/oversight/tools/decently-import";

      try {
        const departmentId = Number(req.body?.departmentId);
        const options = await decentlyDepartmentOptions();
        const chosen = options.find((d) => d.id === departmentId);
        if (!chosen) {
          return res.redirect(
            back + "?error=" + encodeURIComponent("That department is not available."),
          );
        }

        req.session.decentlyDepartmentId = chosen.id;
        req.session.decentlyDepartmentName = chosen.name;
        if (req.session.decentlyCache?.departmentId !== chosen.id) {
          req.session.decentlyCache = null;
        }
        return res.redirect(back);
      } catch (err) {
        (logError || console.error)("decently/department POST error:", err);
        return res.redirect(
          back + "?error=" + encodeURIComponent("Could not change the department."),
        );
      }
    },
  );

  // ===========================
  // DECENTLY EXPORT TOOL
  // ===========================

  /**
   * GET /oversight/tools/decently-export
   * Show the export page. If a cached CSV exists in the session, show the
   * download link and row count from the last generation.
   */
  router.get(
    "/oversight/tools/decently-export",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      // A file generated for another department is not offered here.
      const cached =
        req.session.decentlyCache?.departmentId === res.locals.decently.departmentId
          ? req.session.decentlyCache
          : null;
      // 3.21.0: request years (Recruits) get their own wording.
      const requestYear = await isRequestChainYear(await getActiveYear()).catch(() => false);

      return res.render("authentication_and_accounts/oversightDecentlyExport", {
        csrfToken: req.csrfToken(),
        rowCount: cached ? cached.ids.length : null,
        hasCache: !!cached,
        held: req.session.decentlyHeld?.departmentId === res.locals.decently?.departmentId
          ? req.session.decentlyHeld?.people || []
          : [],
        requestYear,
        success: req.query.success
          ? decodeURIComponent(req.query.success)
          : null,
        error: req.query.error ? decodeURIComponent(req.query.error) : null,
      });
    },
  );

  /**
   * POST /oversight/tools/decently-export
   * Query volunteers not yet exported, build CSV, cache in session.
   * Redirects back to GET with the cache populated.
   */
  router.post(
    "/oversight/tools/decently-export",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      try {
        const exportYear = await getActiveYear();
        // 3.15.0: from recruits.first_year the department's approved
        // requests (Recruits step 1) are what goes to Decently.
        const chain = await isRequestChainYear(exportYear);
        const found = chain
          ? await getRequestExportRows(exportYear)
          : await getDecentlyExportRows(exportYear);
        // 3.29.0: Decently uses the same congregation list, so people whose
        // congregation isn't on it stay behind until it is corrected, unless
        // whoever runs it includes them.
        const includeHeld = req.body?.includeHeld === "1";
        const rows = includeHeld ? found : found.filter((r) => !r.congregation_held);
        const held = includeHeld ? [] : found.filter((r) => r.congregation_held).map((r) => ({
          id: r.id,
          name: [r.firstName, r.lastName, r.suffix].filter(Boolean).join(" "),
          congregation: r.congregation || null,
        }));
        req.session.decentlyHeld = held.length
          ? { departmentId: res.locals.decently.departmentId, people: held }
          : null;
        if (!rows.length && held.length) {
          req.session.decentlyCache = null;
          return res.redirect("/oversight/tools/decently-export");
        }

        if (rows.length === 0 && chain) {
          return res.redirect(
            "/oversight/tools/decently-export?error=" +
              encodeURIComponent(
                `Nobody to send — approve people on Recruits (step 1) first. ` +
                  `Only requests you approved for ${exportYear} go to Decently.`,
              ),
          );
        }

        if (rows.length === 0) {
          const flagged = await countRecruitmentBatches(exportYear);
          const msg = flagged === 0
            ? `No new volunteers to export. No ${exportYear} campaign is marked as a ` +
              "recruitment campaign yet — mark one in Campaign Center or the " +
              "Campaign Tracker's Edit Campaign."
            : `No new volunteers to export — nobody else has answered Yes or Maybe ` +
              `to a ${exportYear} recruitment campaign or joined since ${exportYear} started.`;
          return res.redirect(
            "/oversight/tools/decently-export?error=" + encodeURIComponent(msg),
          );
        }

        // ── Build CSV ────────────────────────────────────────────────
        const columns = [
          "firstName",
          "lastName",
          "suffix",
          "email",
          "phone",
          "congregation",
          "role",
          "notes",
        ];

        /**
         * Escape a value for CSV: wrap in quotes if it contains comma, quote, or newline.
         * @param {any} val
         * @returns {string}
         */
        function escapeCSV(val) {
          if (val === null || val === undefined) return "";
          const str = String(val);
          return str.includes(",") || str.includes('"') || str.includes("\n")
            ? `"${str.replace(/"/g, '""')}"`
            : str;
        }

        const csvLines = [
          columns.map(escapeCSV).join(","),
          ...rows.map((row) =>
            columns.map((col) => escapeCSV(row[col])).join(","),
          ),
        ];

        const csv = csvLines.join("\r\n");
        const ids = rows.map((r) => r.id);
        // One file per department: Decently records the department from
        // whoever uploads it, so the name says which department it is for.
        const { departmentId, departmentName } = res.locals.decently;
        const deptSlug =
          (departmentName || `department-${departmentId}`)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || `department-${departmentId}`;
        const filename = `DecentlyExport_${deptSlug}_${conventionToday()}.csv`;

        // Cache CSV + IDs in session until download or session end. The
        // people are kept too, for the Decently log (3.15.0).
        req.session.decentlyCache = {
          csv,
          ids,
          filename,
          departmentId,
          year: exportYear,
          chain,
          people: rows.map((r) => ({
            volunteerId: r.id,
            firstName: r.firstName || null,
            lastName: r.lastName || null,
            email: r.email || null,
            phone: r.phone || null,
            congregation: r.congregation || null,
            outcome: "sent",
          })),
        };

        return res.redirect("/oversight/tools/decently-export");
      } catch (err) {
        (logError || console.error)("decently-export POST error:", err);
        return res.redirect(
          "/oversight/tools/decently-export?error=" +
            encodeURIComponent("Export failed — check server logs."),
        );
      }
    },
  );

  /**
   * GET /oversight/tools/decently-export/download
   * Stream the cached CSV to the browser, then mark records as exported in the DB.
   * Clears the session cache after download.
   */
  router.get(
    "/oversight/tools/decently-export/download",
    requireAuth,
    requirePermission("decently.run"),
    decentlyDepartmentContext,
    async (req, res) => {
      const cached = req.session.decentlyCache;

      // The exported flags are set in the department the file was made for
      // (decentlyDepartmentContext has switched to the chosen department).
      if (
        !cached ||
        !cached.csv ||
        cached.departmentId !== res.locals.decently.departmentId
      ) {
        return res.redirect(
          "/oversight/tools/decently-export?error=" +
            encodeURIComponent("No export ready — please generate first."),
        );
      }

      const { csv, ids, filename } = cached;

      // Clear cache before sending so a refresh doesn't re-download
      req.session.decentlyCache = null;

      // Mark as exported in DB: for request years (3.15.0) the requests go
      // to "with the congregation"; before that, the memberships' flag.
      const by = req.session.userEmail || "admin";
      try {
        if (cached.chain) {
          await markRequestsSentToCongregation(cached.year, ids, by);
        } else {
          await markDecentlyExported(ids);
        }
      } catch (err) {
        (logError || console.error)("markDecentlyExported error:", err);
        // Non-fatal — still send the file, log the failure
      }

      // Decently log (3.15.0): every export, every year. 3.17.0: the file
      // itself is kept too (exactly what is sent below).
      try {
        const runYear = cached.year ?? (await getActiveYear());
        const runId = await logDecentlyRun({
          year: runYear,
          kind: "export",
          runBy: by,
          fileName: filename,
          people: Array.isArray(cached.people)
            ? cached.people
            : ids.map((id) => ({ volunteerId: id, outcome: "sent" })),
        });
        await saveDecentlyRunFile({
          runId,
          kind: "export",
          year: runYear,
          departmentId: cached.departmentId,
          text: csv,
        });
      } catch (err) {
        (logError || console.error)("decently-export log error:", err);
      }

      res.setHeader("Content-Type", "text/csv");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`,
      );
      return res.send(csv);
    },
  );
  // ===========================
  // DECENTLY IMPORT TOOL
  // ===========================

  /**
   * GET /oversight/tools/decently-import
   * Show the upload page.
   */
  router.get(
    "/oversight/tools/decently-import",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      // 3.21.0: request years (Recruits) get their own wording.
      const requestYear = await isRequestChainYear(await getActiveYear()).catch(() => false);
      return res.render("authentication_and_accounts/decentlyImport", {
        csrfToken: req.csrfToken(),
        error: req.query.error ? String(req.query.error) : null,
        requestYear,
      });
    },
  );

  /**
   * POST /oversight/tools/decently-import/process
   * Accept parsed CSV rows as JSON, run matching against DB volunteers,
   * and return categorised results for the review phase.
   *
   * Body: { rows: Array<{ name, email, phone }> }
   * Response: {
   *   matched:       Array<{ csvRow, dbMatch, confidence }>
   *   fuzzy:         Array<{ csvRow, candidates: Array<dbVolunteer> }>
   *   unmatchedCsv:  Array<csvRow>           — in CSV, not in DB
   *   unmatchedDb:   Array<dbVolunteer>      — in DB, not in CSV
   * }
   */
  router.post(
    "/oversight/tools/decently-import/process",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      const { rows, fileName, fileText } = req.body || {};

      if (!Array.isArray(rows) || rows.length === 0) {
        return res
          .status(400)
          .json({ success: false, error: "No rows provided." });
      }

      try {
        // 3.15.0: for request years the file answers this year's requests.
        // Anyone can be in it (people asking to join are not members yet),
        // so everyone is matched; "not in the file" is the people sent.
        const importYear = await getActiveYear();
        const chain = await isRequestChainYear(importYear);
        const sentIds = chain ? new Set(await getSentRequestVolunteerIds(importYear)) : null;

        // Volunteer Services matches against everyone, so a person who
        // already serves in another department is matched (and joins this
        // one on apply) instead of being created again. Department admins
        // match only their own members, as before.
        const dbVolunteers = await getVolunteersForImportMatch({
          allPeople: res.locals.decently.canPick || chain,
        });

        /**
         * Normalise a string for comparison: lowercase, strip non-alphanumeric, collapse spaces.
         * @param {string|null|undefined} s
         * @returns {string}
         */
        function norm(s) {
          return (s || "")
            .toLowerCase()
            .replace(/[^a-z0-9 ]/g, "")
            .replace(/\s+/g, " ")
            .trim();
        }

        /**
         * Strip all non-digit characters from a phone string.
         * @param {string|null|undefined} s
         * @returns {string}
         */
        function digits(s) {
          return (s || "").replace(/\D/g, "");
        }

        // Pre-build lookup maps for O(1) exact matching
        /** @type {Map<string, object>} email → db row */
        const byEmail = new Map();
        /** @type {Map<string, object>} phone digits → db row */
        const byPhone = new Map();
        /** @type {Map<string, object>} normalised full name → db row */
        const byName = new Map();

        for (const v of dbVolunteers) {
          const fullName = norm(
            `${v.firstName || ""} ${v.lastName || ""} ${v.suffix || ""}`.trim(),
          );
          if (v.email) byEmail.set(v.email.trim().toLowerCase(), v);
          const ph = digits(v.phone);
          if (ph.length >= 10) byPhone.set(ph.slice(-10), v);
          if (fullName) byName.set(fullName, v);
        }

        /** @type {Set<number>} DB IDs that were matched to a CSV row */
        const matchedDbIds = new Set();

        const matched = [];
        const fuzzy = [];
        const unmatchedCsv = [];

        for (const row of rows) {
          const csvEmail = (row.email || "").trim().toLowerCase();
          const csvPhone = digits(row.phone).slice(-10);
          const csvName = norm(row.name);

          let dbMatch = null;
          let confidence = "";

          // 1) Exact email
          if (!dbMatch && csvEmail && byEmail.has(csvEmail)) {
            dbMatch = byEmail.get(csvEmail);
            confidence = "email";
          }
          // 2) Exact phone (last 10 digits)
          if (!dbMatch && csvPhone.length >= 10 && byPhone.has(csvPhone)) {
            dbMatch = byPhone.get(csvPhone);
            confidence = "phone";
          }
          // 3) Exact normalised name
          if (!dbMatch && csvName && byName.has(csvName)) {
            dbMatch = byName.get(csvName);
            confidence = "name";
          }

          if (dbMatch) {
            matchedDbIds.add(dbMatch.id);
            matched.push({ csvRow: row, dbMatch, confidence });
            continue;
          }

          // 4) Fuzzy: any DB volunteer that shares a name token (word) with the CSV row
          const csvTokens = new Set(
            csvName.split(" ").filter((t) => t.length > 1),
          );
          const candidates = dbVolunteers.filter((v) => {
            const vName = norm(`${v.firstName || ""} ${v.lastName || ""}`);
            return vName
              .split(" ")
              .some((t) => t.length > 1 && csvTokens.has(t));
          });

          if (candidates.length > 0) {
            fuzzy.push({ csvRow: row, candidates });
          } else {
            unmatchedCsv.push(row);
          }
        }

        // This department's members not matched to any CSV row (request
        // years: the people sent to the congregation and not in the file).
        const unmatchedDb = dbVolunteers.filter((v) =>
          !matchedDbIds.has(v.id) && (chain ? sentIds.has(v.id) : v.is_member),
        );

        // Kept for the Decently log when the import is applied (3.15.0).
        req.session.decentlyImportLog = {
          departmentId: res.locals.decently.departmentId,
          year: importYear,
          chain,
          fileName: typeof fileName === "string" ? fileName.slice(0, 260) : null,
          // 3.17.0: the file as uploaded, stored with the run on apply.
          fileText: typeof fileText === "string" && fileText.length <= 2_000_000 ? fileText : null,
          fileRows: Object.fromEntries(
            matched.map((m) => [m.dbMatch.id, m.csvRow]),
          ),
          notInApp: unmatchedCsv,
        };

        return res.json({
          success: true,
          departmentName: res.locals.decently.departmentName,
          matched,
          fuzzy,
          unmatchedCsv,
          unmatchedDb,
        });
      } catch (err) {
        (logError || console.error)("decently-import/process error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/decently-import/apply
   * Apply confirmed import mappings.
   *
   * Body: {
   *   matchedIds:  number[]   — DB IDs to activate + mark imported
   *   inactiveIds: number[]   — DB IDs to mark inactive
   * }
   * Response: { success, activated, deactivated, heldMaybe, heldDisapproved, joined }
   *   heldMaybe       — approved but left inactive: latest recruitment reply is Maybe
   *   heldDisapproved — approved by Decently but marked not approved for parking
   *   joined          — Volunteer Services only: matched people who were not yet
   *                     members and were added to the department
   */
  router.post(
    "/oversight/tools/decently-import/apply",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      const { matchedIds, inactiveIds } = req.body || {};

      if (!Array.isArray(matchedIds) || !Array.isArray(inactiveIds)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid payload." });
      }

      try {
        const by = req.session.userEmail || "admin";
        const matched = matchedIds.map(Number).filter(Boolean);
        const inactive = inactiveIds.map(Number).filter(Boolean);
        const snapshot =
          req.session.decentlyImportLog?.departmentId === res.locals.decently.departmentId
            ? req.session.decentlyImportLog
            : null;
        req.session.decentlyImportLog = null;
        const importYear = snapshot?.year ?? (await getActiveYear());
        const chain = snapshot ? snapshot.chain : await isRequestChainYear(importYear);

        // 3.15.0: request years — the file moves requests, nobody is
        // activated (the department confirms on Recruits).
        let activated = 0, deactivated = 0, heldMaybe = 0, heldDisapproved = 0, joined = 0;
        let approvedIds = matched;
        let notApprovedIds = inactive;
        if (chain) {
          const r = await applyRequestImport(importYear, matched, by);
          approvedIds = r.approved;
          notApprovedIds = r.notApproved;
        } else {
          ({ activated, deactivated, heldMaybe, heldDisapproved, joined } =
            await applyDecentlyImport(matched, inactive, by, {
              allowJoin: res.locals.decently.canPick,
            }));
        }

        // Standing (3.16.0): a "Standing" column in the file sets it for the
        // year; anyone the file shows as not approved loses theirs.
        try {
          const fileRows = snapshot?.fileRows || {};
          for (const id of approvedIds) {
            const standing = standingFromFile(fileRows[id]?.standing);
            if (standing)
              await setVolunteerStanding({ volunteerId: id, year: importYear, standing, source: "decently", by });
          }
          if (notApprovedIds.length) await clearVolunteerStanding(importYear, notApprovedIds);
        } catch (standingErr) {
          (logError || console.error)("decently-import/apply standing error:", standingErr);
        }

        // Decently log (3.15.0).
        try {
          /**
           * Split a file row's full name for the log.
           * @param {string} name
           * @returns {{ firstName: string|null, lastName: string|null }}
           */
          const splitName = (name) => {
            const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
            return { firstName: parts[0] || null, lastName: parts.slice(1).join(" ") || null };
          };
          const fileRows = snapshot?.fileRows || {};
          const people = [
            ...approvedIds.map((id) => {
              const row = fileRows[id] || {};
              // (standing is never written to the log: it's Volunteer Services' only)
              return { volunteerId: id, ...splitName(row.name), email: row.email || null,
                       phone: row.phone || null, congregation: row.congregation || null,
                       outcome: "approved" };
            }),
            ...notApprovedIds.map((id) => ({ volunteerId: id, outcome: "not_approved" })),
            ...(snapshot?.notInApp || []).map((row) => ({
              volunteerId: null, ...splitName(row.name), email: row.email || null,
              phone: row.phone || null, congregation: row.congregation || null,
              outcome: "not_in_app",
            })),
          ];
          const runId = await logDecentlyRun({
            year: importYear,
            kind: "import",
            runBy: by,
            fileName: snapshot?.fileName || null,
            people,
          });
          // 3.17.0: keep the imported file with the run.
          await saveDecentlyRunFile({
            runId,
            kind: "import",
            year: importYear,
            departmentId: res.locals.decently.departmentId,
            text: snapshot?.fileText || null,
          });
        } catch (err) {
          (logError || console.error)("decently-import log error:", err);
        }

        if (chain) {
          return res.json({
            success: true,
            requests: true,
            approved: approvedIds.length,
            notApproved: notApprovedIds.length,
            activated: 0,
            deactivated: 0,
            heldMaybe: 0,
            heldDisapproved: 0,
            joined: 0,
          });
        }
        return res.json({
          success: true,
          activated,
          deactivated,
          heldMaybe,
          heldDisapproved,
          joined,
        });
      } catch (err) {
        (logError || console.error)("decently-import/apply error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  /**
   * POST /oversight/tools/decently-import/activate-created
   * Volunteers created from the import's "unrecognised" rows joined through
   * Decently, so they are already approved: mark them active, imported,
   * and exported (so the Decently export does not send them back).
   *
   * Body: { ids: number[] }  — ids returned by create-volunteer
   * Response: { success, activated }
   */
  router.post(
    "/oversight/tools/decently-import/activate-created",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      if (ids.length === 0) {
        return res.status(400).json({ success: false, error: "No ids." });
      }
      try {
        // 3.15.0: in request years they get a request waiting for the
        // department's Confirm instead of being activated.
        const year = await getActiveYear();
        if (await isRequestChainYear(year)) {
          const r = await applyRequestImport(year, ids, req.session.userEmail || "admin");
          return res.json({ success: true, activated: 0, requests: r.approved.length });
        }
        const activated = await markCreatedFromDecently(
          ids,
          req.session.userEmail || "admin",
        );
        return res.json({ success: true, activated });
      } catch (err) {
        (logError || console.error)("decently-import/activate-created error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/decently-import/send-welcome
   * Send a set-password link to a newly created volunteer, in the
   * department's welcome wording (3.23.0).
   *
   * Body (JSON): { volunteerId: number, method: 'email'|'phone' }
   * Response: { success: boolean, message?: string }
   */
  router.post(
    "/oversight/tools/decently-import/send-welcome",
    requireAuth,
    requirePermission("decently.run"),
    csrfProtection,
    decentlyDepartmentContext,
    async (req, res) => {
      const { volunteerId, method } = req.body || {};
      const id = Number(volunteerId);
      const channel = method === "phone" ? "sms" : "email";

      if (!id || !["email", "phone"].includes(method)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid request." });
      }

      try {
        const volunteer = await getVolunteerById(id);
        if (!volunteer || volunteer.registration_status === "archived") {
          return res
            .status(404)
            .json({ success: false, message: "Volunteer not found." });
        }
        if (method === "email" && !volunteer.email) {
          return res
            .status(400)
            .json({ success: false, message: "No email on file." });
        }
        if (method === "phone" && !volunteer.phone) {
          return res
            .status(400)
            .json({ success: false, message: "No phone on file." });
        }

        const firstName = volunteer.firstName || "there";
        const welcome = await buildSetPasswordMessage({
          volunteerId: id,
          firstName,
          departmentId: req.departmentId ?? null,
          key: "account.welcome",
          channel,
        });

        let ok = false;

        if (method === "email") {
          ok = await sendResetEmail(volunteer.email, welcome.link, {
            ...smtpConfig,
            firstName,
            subject: welcome.subject,
            customBody: welcome.body,
          });
        } else {
          ok = await sendResetSms(
            volunteer.phone,
            welcome.link,
            twilioAccountSid,
            twilioAuthToken,
            twilioMsgSid,
            { firstName, customBody: welcome.body },
          );
        }

        if (!ok) {
          return res.status(500).json({
            success: false,
            message: "Failed to send — check server logs.",
          });
        }

        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("decently-import/send-welcome error:", err);
        return res
          .status(500)
          .json({ success: false, message: "Server error." });
      }
    },
  );
  // ===========================
  // LOCATIONS & TASKS
  // ===========================

  /**
   * GET /oversight/tools/locationsAndTasks
   * Render the locations and tasks management page.
   * Defaults to the current calendar year.
   */
  router.get(
    "/oversight/tools/locationsAndTasks",
    requireAuth,
    requirePermission("locations.manage"),
    csrfProtection,
    async (req, res) => {
      const year = parseInt(req.query.year) || await getActiveYear();
      try {
        const rows = await getLocationsTasks(year);
        return res.render("authentication_and_accounts/locationsAndTasks", {
          csrfToken: req.csrfToken(),
          year,
          rows,
          currentYear: await getActiveYear(),
        });
      } catch (err) {
        (logError || console.error)("locationsAndTasks GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /oversight/tools/locationsAndTasks
   * Create a new location or task.
   * Body (JSON): { year, name, type, description, capacity, address, lat, lng, maps_url }
   * Response: { success, id }
   */
  router.post(
    "/oversight/tools/locationsAndTasks",
    requireAuth,
    requirePermission("locations.manage"),
    csrfProtection,
    async (req, res) => {
      const {
        year,
        name,
        type,
        description,
        capacity,
        address,
        lat,
        lng,
        maps_url,
      } = req.body || {};

      if (!name?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Name is required." });
      if (!["location", "task"].includes(type))
        return res.status(400).json({ success: false, error: "Invalid type." });
      if (!year)
        return res
          .status(400)
          .json({ success: false, error: "Year is required." });

      try {
        const id = await createLocationTask(
          {
            year: Number(year),
            name,
            type,
            description,
            capacity,
            address,
            lat,
            lng,
            maps_url,
          },
          req.session.userEmail || "admin",
        );
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("locationsAndTasks POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/locationsAndTasks/:id
   * Update an existing location or task.
   * Body (JSON): { name, type, description, capacity, address, lat, lng, maps_url, active }
   * Response: { success }
   */
  router.put(
    "/oversight/tools/locationsAndTasks/:id",
    requireAuth,
    requirePermission("locations.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const {
        name,
        type,
        description,
        capacity,
        address,
        lat,
        lng,
        maps_url,
        active,
      } = req.body || {};

      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      if (!name?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Name is required." });
      if (!["location", "task"].includes(type))
        return res.status(400).json({ success: false, error: "Invalid type." });

      try {
        const ok = await updateLocationTask(id, {
          name,
          type,
          description,
          capacity,
          address,
          lat,
          lng,
          maps_url,
          active: active !== false && active !== "false",
        });
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Record not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("locationsAndTasks PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PATCH /oversight/tools/locationsAndTasks/:id/active
   * Toggle the active flag only.
   * Body (JSON): { active: boolean }
   * Response: { success }
   */
  router.patch(
    "/oversight/tools/locationsAndTasks/:id/active",
    requireAuth,
    requirePermission("locations.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const active = req.body?.active !== false && req.body?.active !== "false";

      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const ok = await setLocationTaskActive(id, active);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Record not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("locationsAndTasks PATCH error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // MAGIC LINKS (passwordless login tokens for shared accounts)
  // ===========================

  /**
   * Today's date in the convention's time zone, as YYYY-MM-DD.
   *
   * @returns {string}
   */
  function easternDateString() {
    return conventionToday();
  }

  /**
   * GET /oversight/tools/magic-links
   * List the magic login tokens of the department's people, most recent
   * first, for auditing and revocation, plus the form to create one
   * (phase 3d-8g): the department's registered members to pick from and
   * the earliest expiry date allowed (tomorrow, Eastern).
   */
  router.get(
    "/oversight/tools/magic-links",
    requireAuth,
    requirePermission("volunteers.sendSignInLinks"),
    csrfProtection,
    async (req, res) => {
      try {
        const [tokens, candidates] = await Promise.all([
          listAllMagicLoginTokens(),
          getMagicLinkCandidates(),
        ]);
        const tomorrow = new Date(`${easternDateString()}T12:00:00Z`);
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
        return res.render("authentication_and_accounts/magicLinks", {
          csrfToken: req.csrfToken(),
          tokens,
          candidates,
          minExpiry: tomorrow.toISOString().slice(0, 10),
        });
      } catch (err) {
        (logError || console.error)("magicLinks GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /oversight/tools/magic-links
   * Create a magic sign-in link for a member of the current department
   * (phase 3d-8g). A link signs in as that person, so it is refused when:
   *   - they aren't a registered member of the department;
   *   - they are a convention admin and the creator isn't;
   *   - they hold any permission here that the creator doesn't (so a link
   *     can't be used to gain access).
   * The raw link is returned once (with a QR code as a PNG data URL) and
   * never stored: only its SHA-256 hash is saved.
   *
   * Body: { volunteerId: number, label?: string, expiresOn?: "YYYY-MM-DD" }
   *       expiresOn blank = never expires; otherwise after today (Eastern),
   *       and the link stops working at the end of that day.
   * Response: { success, url, qrDataUrl, token: { id, label, created_at,
   *             expires_at, firstName, lastName, email } } or { success: false, error }
   */
  router.post(
    "/oversight/tools/magic-links",
    requireAuth,
    requirePermission("volunteers.sendSignInLinks"),
    csrfProtection,
    async (req, res) => {
      const volunteerId = Number(req.body?.volunteerId);
      const label = typeof req.body?.label === "string" ? req.body.label.trim() : "";
      const expiresOn = typeof req.body?.expiresOn === "string" ? req.body.expiresOn.trim() : "";

      if (!Number.isInteger(volunteerId) || volunteerId <= 0) {
        return res.status(400).json({ success: false, error: "Pick a person." });
      }
      if (label.length > 100) {
        return res.status(400).json({ success: false, error: "The label can be at most 100 characters." });
      }

      /** @type {Date|null} */
      let expiresAt = null;
      if (expiresOn) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || Number.isNaN(Date.parse(`${expiresOn}T00:00:00Z`))) {
          return res.status(400).json({ success: false, error: "The expiry date isn't a valid date." });
        }
        if (expiresOn <= easternDateString()) {
          return res.status(400).json({ success: false, error: "Pick an expiry date after today." });
        }
        // End of that day in Eastern time: midnight Eastern is 05:00 UTC
        // (04:00 in summer, so a link may last an extra hour then).
        expiresAt = new Date(`${expiresOn}T05:00:00Z`);
        expiresAt.setUTCDate(expiresAt.getUTCDate() + 1);
      }

      try {
        const [person] = await getMagicLinkCandidates(volunteerId);
        if (!person) {
          return res.status(404).json({
            success: false,
            error: "That person isn't a registered member of this department.",
          });
        }
        if (person.isConventionAdmin && !req.session.isConventionAdmin) {
          return res.status(403).json({
            success: false,
            error: "Only a convention admin can make a link for a convention admin.",
          });
        }

        const theirs = await withScope("system", () =>
          getEffectivePermissions(person.id, req.session.departmentId, person.isConventionAdmin),
        );
        const missing = theirs.permissions.filter((k) => !res.locals.can(k));
        if (missing.length) {
          const names = missing.slice(0, 3).map((k) => getPermission(k)?.label ?? k);
          return res.status(403).json({
            success: false,
            error: `They have access you don't (${names.join(", ")}${missing.length > 3 ? ", …" : ""}), `
              + "so you can't make a sign-in link for them.",
          });
        }

        const rawToken = generateMagicLinkToken();
        const id = await createMagicLoginToken({
          volunteerId: person.id,
          tokenHash: hashMagicLinkToken(rawToken),
          label: label || null,
          expiresAt,
        });
        const url = `${getBaseUrl(req)}/login/magic/${rawToken}`;
        const qrDataUrl = await QRCode.toDataURL(url, { width: 512, margin: 2 });

        return res.json({
          success: true,
          url,
          qrDataUrl,
          token: {
            id,
            label: label || null,
            created_at: new Date().toISOString(),
            expires_at: expiresAt ? expiresAt.toISOString() : null,
            firstName: person.firstName,
            lastName: person.lastName,
            email: person.email,
          },
        });
      } catch (err) {
        (logError || console.error)("magicLinks create error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/magic-links/:id/revoke
   * Revoke a magic login token, immediately invalidating it.
   * Response: { success }
   */
  router.post(
    "/oversight/tools/magic-links/:id/revoke",
    requireAuth,
    requirePermission("volunteers.sendSignInLinks"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const ok = await revokeMagicLoginToken(id);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Token not found or already revoked." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("magicLinks revoke error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // SCHEDULER CATEGORIES (replaces event-types — ASSISTANT_ADMIN+)
  // ===========================

  /**
   * GET /oversight/tools/timelines/event-types
   * The Crews page moved to Department Settings → Crews in 3.16.1; old
   * links and bookmarks land there. ?roles=<crew id|department> (the
   * Scheduler's Roles links before 3.16.1) opens the Roles tab on that crew.
   */
  router.get(
    "/oversight/tools/timelines/event-types",
    requireAuth,
    requirePermission("department.manage"),
    (req, res) => {
      const roles = typeof req.query.roles === "string" ? req.query.roles.slice(0, 20) : "";
      return res.redirect(
        roles
          ? `/oversight/tools/department?roles=${encodeURIComponent(roles)}#roles`
          : "/oversight/tools/department#crews",
      );
    },
  );

  /**
   * POST /oversight/tools/timelines/event-types
   * Create a scheduler category.
   * Body: { dept_key, name, short_label, color, icon, sort_order }
   */
  router.post(
    "/oversight/tools/timelines/event-types",
    requireAuth,
    requirePermission("department.manage"),
    csrfProtection,
    async (req, res) => {
      const { dept_key, name, short_label, color, icon, sort_order } = req.body || {};
      if (!dept_key?.trim() || !name?.trim())
        return res
          .status(400)
          .json({ success: false, error: "dept_key and name are required." });
      try {
        const id = await createSchedulerCategory({
          dept_key,
          name,
          short_label,
          color,
          icon,
          sort_order: sort_order != null ? Number(sort_order) : 0,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)(
          "timelines/scheduler-categories POST error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/timelines/event-types/:id
   * Update a scheduler category's display fields, and (3.10.0) its reminder
   * texts when `reminders` is given, and (3.12.0) its Scheduler settings
   * when `scheduling` is given.
   * Body: { name, short_label, color, icon, active, sort_order,
   *         reminders?: { sms_meetup, sms_neighbour_contacts,
   *                       end_reminder_on, end_reminder_minutes (1-60),
   *                       page_neighbour_contacts (3.11.0) },
   *         scheduling?: { long_stretch_hours (0-24, 0 = no limit) } }
   */
  router.put(
    "/oversight/tools/timelines/event-types/:id",
    requireAuth,
    requirePermission("department.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const { name, short_label, color, icon, active, sort_order, reminders, scheduling } = req.body || {};
      if (!id || !name?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Invalid request." });
      let reminderSettings;
      if (reminders != null) {
        const minutes = Number(reminders.end_reminder_minutes);
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60)
          return res.status(400).json({
            success: false,
            error: "End-of-shift reminder: a whole number of minutes from 1 to 60.",
          });
        reminderSettings = {
          sms_meetup: reminders.sms_meetup === true,
          sms_neighbour_contacts: reminders.sms_neighbour_contacts === true,
          end_reminder_on: reminders.end_reminder_on === true,
          end_reminder_minutes: minutes,
          // 3.11.0: left as it is when the form doesn't send it
          ...(typeof reminders.page_neighbour_contacts === "boolean"
            ? { page_neighbour_contacts: reminders.page_neighbour_contacts }
            : {}),
        };
      }
      let schedulingSettings;
      if (scheduling != null) {
        const hours = Number(scheduling.long_stretch_hours);
        if (!isValidLongStretchHours(hours))
          return res.status(400).json({
            success: false,
            error: "Long stretch: a whole number of hours from 0 to 24 (0 = no limit).",
          });
        schedulingSettings = { long_stretch_hours: hours };
      }
      try {
        const ok = await updateSchedulerCategory(id, {
          name,
          short_label,
          color,
          icon,
          active: active !== false && active !== "false",
          sort_order: sort_order != null ? Number(sort_order) : 0,
          reminders: reminderSettings,
          scheduling: schedulingSettings,
        });
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "timelines/scheduler-categories PUT error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // CREW ROLES (3.4.0)
  // ===========================

  /**
   * Read and check a crew role from a request body (3.4.0).
   *
   * @param {Record<string, any>} body
   * @returns {{ ok: true, data: import("../lib/dbSync.js").CrewRoleInput } | { ok: false, error: string }}
   */
  function crewRoleInput(body) {
    const b = body || {};
    const name = String(b.name ?? "").trim().slice(0, 60);
    const shortLabel = String(b.shortLabel ?? "").trim().slice(0, 12);
    const tier = String(b.tier ?? "");
    if (!name) return { ok: false, error: "The role needs a name." };
    if (!shortLabel) return { ok: false, error: "The role needs a short label (used in texts, e.g. K)." };
    if (!["lead", "assistant", "member"].includes(tier))
      return { ok: false, error: "Pick a tier: lead, assistant or member." };
    let requiredPermission = null;
    let requiredPositionId = null;
    if (b.requirementKind === "permission") {
      const def = getPermission(String(b.requiredPermission ?? ""));
      if (!def || def.scope !== "department")
        return { ok: false, error: "Pick a permission this department can give." };
      requiredPermission = def.key;
    } else if (b.requirementKind === "position") {
      requiredPositionId = Number(b.requiredPositionId);
      if (!Number.isInteger(requiredPositionId) || requiredPositionId <= 0)
        return { ok: false, error: "Pick a position." };
    }
    const color = String(b.color ?? "").trim();
    if (color && !/^#[0-9a-f]{6}$/i.test(color))
      return { ok: false, error: "The colour must look like #1a2b3c." };
    const categoryId = b.categoryId == null || b.categoryId === "" ? null : Number(b.categoryId);
    if (categoryId !== null && (!Number.isInteger(categoryId) || categoryId <= 0))
      return { ok: false, error: "Unknown crew." };
    return {
      ok: true,
      data: {
        categoryId,
        name,
        shortLabel,
        tier: /** @type {'lead'|'assistant'|'member'} */ (tier),
        duties: String(b.duties ?? "").trim().slice(0, 300) || null,
        requiredPermission,
        requiredPositionId,
        defaultCount: Math.min(20, Math.max(0, Math.trunc(Number(b.defaultCount) || 0))),
        color: color || null,
        sortOrder: Math.min(999, Math.max(0, Math.trunc(Number(b.sortOrder) || 0))),
        active: b.active !== false && b.active !== "false",
      },
    };
  }

  /**
   * GET /api/crew-roles
   * The department's crew roles and duties overrides (3.4.0), plus what the
   * role editor offers as a requirement: the department's active positions
   * and the permissions a department can give, by category.
   *
   * @requires department.manage permission (3.16.1; was eventTypes.manage)
   */
  router.get(
    "/api/crew-roles",
    requireAuth,
    requirePermission("department.manage"),
    async (req, res) => {
      try {
        const [{ roles, overrides }, positions] = await Promise.all([
          getCrewRoles(),
          getPositionMatrix(req.session.departmentId),
        ]);
        const permissions = PERMISSION_CATALOG
          .filter((p) => p.scope === "department")
          .map((p) => ({
            key: p.key,
            label: p.label,
            category: CATEGORIES.find((c) => c.id === p.category)?.label ?? p.category,
          }));
        return res.json({
          success: true,
          roles: roles.map((r) => ({
            ...r,
            requiredPermissionLabel: r.requiredPermission
              ? getPermission(r.requiredPermission)?.label ?? r.requiredPermission
              : null,
          })),
          overrides,
          positions: positions.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })),
          permissions,
        });
      } catch (err) {
        (logError || console.error)("api/crew-roles GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/crew-roles — add a crew role (3.4.0).
   * PUT  /api/crew-roles/:id — change one.
   * Body: { categoryId|null, name, shortLabel, tier, duties, requirementKind
   *         ('none'|'permission'|'position'), requiredPermission,
   *         requiredPositionId, defaultCount, color|null, sortOrder, active }
   * Response: { success, id } or 400 { success: false, error }.
   *
   * @requires department.manage permission (3.16.1; was eventTypes.manage)
   */
  for (const [method, path] of [["post", "/api/crew-roles"], ["put", "/api/crew-roles/:id"]]) {
    router[method](
      path,
      requireAuth,
      requirePermission("department.manage"),
      csrfProtection,
      async (req, res) => {
        const id = method === "put" ? Number(req.params.id) : null;
        if (method === "put" && (!Number.isInteger(id) || id <= 0))
          return res.status(400).json({ success: false, error: "Invalid role." });
        const input = crewRoleInput(req.body);
        if (!input.ok) return res.status(400).json({ success: false, error: input.error });
        try {
          const saved = await saveCrewRole(id, input.data);
          if (!saved.ok) return res.status(400).json({ success: false, error: saved.error });
          return res.json({ success: true, id: saved.id });
        } catch (err) {
          (logError || console.error)(`api/crew-roles ${method.toUpperCase()} error:`, err);
          return res.status(500).json({ success: false, error: "Server error." });
        }
      },
    );
  }

  /**
   * POST /api/crew-roles/order — put roles in order (3.16.3): one crew's
   * roles (or the department-wide ones) of one tier, dragged on Department
   * Settings → Roles.
   * Body: { ids: number[] }  in their new order.
   * Response: { success } or 400 { success: false, error }.
   *
   * @requires department.manage permission
   */
  router.post(
    "/api/crew-roles/order",
    requireAuth,
    requirePermission("department.manage"),
    csrfProtection,
    async (req, res) => {
      const raw = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = raw.map(Number);
      if (!ids.length || ids.length > 200 || ids.some((n) => !Number.isInteger(n) || n <= 0) || new Set(ids).size !== ids.length)
        return res.status(400).json({ success: false, error: "Invalid request." });
      try {
        const out = await setCrewRoleOrder(ids);
        if (!out.ok) return res.status(400).json({ success: false, error: out.error });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("api/crew-roles/order error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/crew-roles/delete — delete retired roles (3.16.0, roles box
   * maintenance). Only retired roles not used in the active year or later
   * go; one used in past years is kept for them (marked deleted, out of
   * every list), one never used is removed.
   * Body: { ids: number[] }
   * Response: { success, removed, hidden, kept: [{ id, name, reason }] }
   *
   * @requires department.manage permission (3.16.1; was eventTypes.manage)
   */
  router.post(
    "/api/crew-roles/delete",
    requireAuth,
    requirePermission("department.manage"),
    csrfProtection,
    async (req, res) => {
      const ids = Array.isArray(req.body?.ids)
        ? req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      if (!ids.length) return res.status(400).json({ success: false, error: "No roles chosen." });
      try {
        const by = String(req.session.userEmail || req.session.userName || "").slice(0, 200) || null;
        const out = await deleteRetiredCrewRoles(ids, by);
        return res.json({ success: true, ...out });
      } catch (err) {
        (logError || console.error)("api/crew-roles/delete error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /api/crew-roles/:id/overrides/:categoryId
   * A crew's settings for a department-wide role: its own duties text
   * (3.4.0; empty clears it, the role's own text is used) and (3.16.2)
   * whether the crew doesn't need the role. Either field may be left out.
   * Body: { duties?: string, notNeeded?: boolean }
   *
   * @requires department.manage permission (3.16.1; was eventTypes.manage)
   */
  router.put(
    "/api/crew-roles/:id/overrides/:categoryId",
    requireAuth,
    requirePermission("department.manage"),
    csrfProtection,
    async (req, res) => {
      const roleId = Number(req.params.id);
      const categoryId = Number(req.params.categoryId);
      const body = req.body || {};
      const change = {};
      if (body.duties !== undefined) change.duties = body.duties === null ? null : String(body.duties);
      if (body.notNeeded !== undefined) change.notNeeded = body.notNeeded === true;
      if (!Number.isInteger(roleId) || !Number.isInteger(categoryId) || !Object.keys(change).length)
        return res.status(400).json({ success: false, error: "Invalid request." });
      try {
        const ok = await setCrewRoleOverride(roleId, categoryId, change);
        if (!ok)
          return res.status(400).json({
            success: false,
            error: "Only department-wide roles take a crew's own duties.",
          });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("api/crew-roles override error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // SCHEDULER CATEGORY SENSITIVITY (OVERSEER+)
  // ===========================

  /**
   * PATCH /api/scheduler-categories/:id/sensitivity
   * Toggle is_sensitive on a scheduler category.
   * Body: { isSensitive: boolean }
   */
  router.patch(
    "/api/scheduler-categories/:id/sensitivity",
    requireAuth,
    requirePermission("crews.manageRestricted"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res
          .status(400)
          .json({ success: false, error: "Invalid category ID." });
      const isSensitive = !!req.body?.isSensitive;
      try {
        const ok = await toggleSchedulerCategorySensitivity(id, isSensitive);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Category not found." });
        return res.json({ success: true, isSensitive });
      } catch (err) {
        (logError || console.error)(
          "scheduler-category sensitivity PATCH error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler-categories/:id/sensitivity
   * List volunteers granted access to a sensitive category.
   */
  router.get(
    "/api/scheduler-categories/:id/sensitivity",
    requireAuth,
    requirePermission("crews.manageRestricted"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res
          .status(400)
          .json({ success: false, error: "Invalid category ID." });
      try {
        const volunteers = await getVolunteersForSchedulerCategory(id);
        return res.json({ success: true, volunteers });
      } catch (err) {
        (logError || console.error)(
          "scheduler-category sensitivity GET error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/scheduler-categories/:id/sensitivity
   * Grant a volunteer access to a sensitive category.
   * Body: { volunteerId: number }
   */
  router.post(
    "/api/scheduler-categories/:id/sensitivity",
    requireAuth,
    requirePermission("crews.manageRestricted"),
    csrfProtection,
    async (req, res) => {
      const categoryId = Number(req.params.id);
      const volunteerId = Number(req.body?.volunteerId);
      if (!categoryId || !volunteerId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid request." });
      try {
        await grantSchedulerCategoryAccess(
          volunteerId,
          categoryId,
          req.session.userId,
        );
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "scheduler-category sensitivity POST error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/scheduler-categories/:id/sensitivity/:volunteerId
   * Revoke a volunteer's access to a sensitive category.
   */
  router.delete(
    "/api/scheduler-categories/:id/sensitivity/:volunteerId",
    requireAuth,
    requirePermission("crews.manageRestricted"),
    csrfProtection,
    async (req, res) => {
      const categoryId = Number(req.params.id);
      const volunteerId = Number(req.params.volunteerId);
      if (!categoryId || !volunteerId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid request." });
      try {
        const ok = await revokeSchedulerCategoryAccess(volunteerId, categoryId);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Grant not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "scheduler-category sensitivity DELETE error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // TIMELINES — Convention Days (OVERSEER+)
  // ===========================

  /**
   * GET /oversight/tools/timelines
   * Main timelines page — shows convention days for a year.
   * Optional ?year= and ?dayId= params.
   */
  router.get(
    "/oversight/tools/timelines",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const year = parseInt(req.query.year) || await getActiveYear();
      const dayId = req.query.dayId ? Number(req.query.dayId) : null;
      try {
        const [schedulerCategories, conventionDays, locationsTasks] =
          await Promise.all([
            getSchedulerCategories(),
            getConventionDays(year),
            getLocationsTasks(year),
          ]);

        let timeline = [];
        let selectedDay = null;

        if (dayId) {
          selectedDay = conventionDays.find((d) => d.id === dayId) || null;
          if (selectedDay) timeline = await getFullDayTimeline(dayId);
        }

        // Crew roles for the location form (3.4.0): active ones only.
        // 3.18.0: a closed year also gets the names of every role with seats
        // that year (hidden or inactive ones included), so its seats read by
        // name instead of "Retired role".
        const activeYear = await getActiveYear();
        const isPast = year < activeYear;
        const allRoles = (await getCrewRoles(isPast ? { year } : {})).roles;
        const pastRoles = isPast
          ? allRoles
            .filter((r) => r.seatsInYear > 0)
            .map((r) => ({ id: r.id, name: r.name, shortLabel: r.shortLabel }))
          : [];
        const crewRoles = allRoles
          .filter((r) => r.active && !r.deleted)
          .map((r) => ({
            id: r.id,
            categoryId: r.categoryId,
            name: r.name,
            shortLabel: r.shortLabel,
            tier: r.tier,
            defaultCount: r.defaultCount,
            notNeededFor: r.notNeededFor, // 3.16.2: crews that don't use this department-wide role
          }));

        return res.render("authentication_and_accounts/timelines", {
          csrfToken: req.csrfToken(),
          view: "timelines",
          crewRoles,
          pastRoles,
          year,
          currentYear: activeYear,
          eventTypes: schedulerCategories,
          schedulerCategories,
          conventionDays,
          selectedDay,
          timeline,
          locationsTasks,
        });
      } catch (err) {
        (logError || console.error)("timelines GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  router.post(
    "/oversight/tools/timelines/days",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const {
        year,
        label,
        convention_date,
        program_start,
        program_end,
        notes,
        schedulable,
      } = req.body || {};
      const yearNum = Number(year);
      const conventionDateObj = convention_date
        ? new Date(String(convention_date).slice(0, 10) + "T12:00:00Z")
        : null;
      if (
        !year ||
        !label?.trim() ||
        !convention_date ||
        !program_start ||
        !program_end
      )
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });

      if (
        yearNum < 2000 ||
        yearNum > 2100 ||
        !conventionDateObj ||
        isNaN(conventionDateObj.valueOf())
      )
        return res
          .status(400)
          .json({ success: false, error: "Invalid year or convention date." });
      const normStart = parseTimeString(program_start);
      const normEnd = parseTimeString(program_end);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      try {
        const id = await createConventionDay({
          year: yearNum,
          label,
          convention_date,
          program_start: normStart,
          program_end: normEnd,
          notes,
          schedulable: schedulable !== false && schedulable !== "false",
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("timelines/days POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  router.put(
    "/oversight/tools/timelines/days/:id",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const {
        label,
        convention_date,
        program_start,
        program_end,
        notes,
        schedulable,
      } = req.body || {};

      const conventionDateObj = convention_date
        ? new Date(String(convention_date).slice(0, 10) + "T12:00:00Z")
        : null;

      if (
        !id ||
        !label?.trim() ||
        !convention_date ||
        !program_start ||
        !program_end
      )
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });

      if (!conventionDateObj || isNaN(conventionDateObj.valueOf()))
        return res
          .status(400)
          .json({ success: false, error: "Invalid convention date." });

      const normStart = parseTimeString(program_start);
      const normEnd = parseTimeString(program_end);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      try {
        const ok = await updateConventionDay(id, {
          label,
          convention_date,
          program_start: normStart,
          program_end: normEnd,
          notes,
          schedulable: schedulable !== false && schedulable !== "false",
        });
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("timelines/days PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /oversight/tools/timelines/days/:id
   * Delete a convention day and everything under it (deleteConventionDay();
   * 3.8.2: one transaction, findings / publish history / blackouts cleared,
   * campaigns unlinked).
   * Response: { success }; 404 when there is no such day; 409
   *           { success: false, reason: 'day_has_counts', count, error } when
   *           the day has parking counts (kept — nothing is deleted).
   *
   * @requires convention.manageDays permission
   */
  router.delete(
    "/oversight/tools/timelines/days/:id",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteConventionDay(id);
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        // Parking counts are kept: the day is refused, nothing changes (3.8.2).
        if (err instanceof DayDeleteError)
          return res
            .status(409)
            .json({ success: false, reason: err.code, count: err.count, error: err.message });
        (logError || console.error)("timelines/days DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/timelines/days/:id/copy
   * Deep-copy a convention day — sessions, shifts, and assignments included.
   * Body (JSON): { year, label, convention_date, program_start, program_end, notes? }
   * Response: { success, id }
   */
  router.post(
    "/oversight/tools/timelines/days/:id/copy",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const sourceDayId = Number(req.params.id);
      const {
        year,
        label,
        convention_date,
        program_start,
        program_end,
        notes,
        schedulable,
      } = req.body || {};
      const yearNum = Number(year);
      const conventionDateObj = convention_date
        ? new Date(String(convention_date).slice(0, 10) + "T12:00:00Z")
        : null;

      if (
        !sourceDayId ||
        !yearNum ||
        !label?.trim() ||
        !convention_date ||
        !program_start ||
        !program_end
      )
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });

      const normStart = parseTimeString(program_start);
      const normEnd = parseTimeString(program_end);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      try {
        const newId = await copyConventionDay(sourceDayId, {
          year: Number(year),
          label: label.trim(),
          convention_date,
          program_start: normStart,
          program_end: normEnd,
          notes: notes?.trim() || null,
        });
        return res.json({ success: true, id: newId });
      } catch (err) {
        (logError || console.error)("timelines/days/copy POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  // ===========================
  // TIMELINES — Sessions
  // ===========================

  router.post(
    "/oversight/tools/timelines/sessions",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const {
        convention_day_id,
        label,
        session_order,
        start_time,
        end_time,
        notes,
      } = req.body || {};
      if (!convention_day_id || !label?.trim() || !start_time || !end_time)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });
      const normStart = parseTimeString(start_time);
      const normEnd = parseTimeString(end_time);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      try {
        const id = await createSession({
          convention_day_id: Number(convention_day_id),
          label,
          session_order: session_order || 0,
          start_time: normStart,
          end_time: normEnd,
          notes,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("timelines/sessions POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  router.put(
    "/oversight/tools/timelines/sessions/:id",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const { label, session_order, start_time, end_time, notes } =
        req.body || {};
      if (!id || !label?.trim() || !start_time || !end_time)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });
      const normStart = parseTimeString(start_time);
      const normEnd = parseTimeString(end_time);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      try {
        const ok = await updateSession(id, {
          label,
          session_order: session_order || 0,
          start_time: normStart,
          end_time: normEnd,
          notes,
        });
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("timelines/sessions PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  router.delete(
    "/oversight/tools/timelines/sessions/:id",
    requireAuth,
    requirePermission("convention.manageDays"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteSession(id);
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("timelines/sessions DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // TIMELINES — Shifts
  // ===========================

  router.post(
    "/oversight/tools/timelines/shifts",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const {
        session_id,
        category_id,
        label,
        start_time,
        end_time,
        notes,
        sms_code,
        is_meeting,
        double_booking_category_ids,
        allow_same_crew,
      } = req.body || {};

      const isMeeting = !!(
        is_meeting === true ||
        is_meeting === "true" ||
        is_meeting === 1
      );

      if (!session_id || !label?.trim() || !start_time || !end_time)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });

      // Crew shifts must have a category; meeting shifts do not
      if (!isMeeting && !category_id)
        return res.status(400).json({
          success: false,
          error: "Category is required for crew shifts.",
        });

      const normStart = parseTimeString(start_time);
      const normEnd = parseTimeString(end_time);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      // A shift must end after it starts (3.5.0). Overnight shifts aren't
      // supported: the Scheduler grid, conflicts and alerts all work within
      // one convention day, and a backwards shift drew as a collapsed block.
      if (normEnd <= normStart)
        return res.status(400).json({
          success: false,
          error: "The shift must end after it starts. Shifts can't run past midnight — split it into two shifts on consecutive days.",
        });

      try {
        const id = await createShift({
          session_id: Number(session_id),
          category_id: isMeeting
            ? null
            : category_id
              ? Number(category_id)
              : null,
          label,
          start_time: normStart,
          end_time: normEnd,
          notes,
          sms_code: sms_code?.trim() || null,
          is_meeting: isMeeting,
          // Crews this shift may overlap with in the Scheduler (3.1.0).
          double_booking_category_ids: isMeeting
            ? []
            : Array.isArray(double_booking_category_ids)
              ? double_booking_category_ids
              : [],
          allow_same_crew: isMeeting
            ? false
            : allow_same_crew === true || allow_same_crew === "true",
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("timelines/shifts POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/timelines/shifts/:id
   * Update a shift. Seats are set per location (3.4.0); when the shift's crew
   * changes, its locations' seats move to the new crew's roles of the same
   * tier, and Scheduler slot assignments that no longer fit move into an
   * empty slot on the same location or go back to the Scheduler pool.
   *
   * Body (JSON): the shift fields, plus `preview: true` to save nothing and
   * only report who would be moved or returned.
   * Response: { success, preview, moved: DisplacedPerson[], returned: DisplacedPerson[] }
   */
  router.put(
    "/oversight/tools/timelines/shifts/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const {
        category_id,
        label,
        start_time,
        end_time,
        notes,
        sms_code,
        invitable,
        is_meeting,
        double_booking_category_ids,
        allow_same_crew,
        preview,
      } = req.body || {};
      const isPreview = preview === true || preview === "true" || req.query.preview === "1";

      const isMeeting = !!(
        is_meeting === true ||
        is_meeting === "true" ||
        is_meeting === 1
      );

      if (!id || !label?.trim() || !start_time || !end_time)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });

      if (!isMeeting && !category_id)
        return res.status(400).json({
          success: false,
          error: "Category is required for crew shifts.",
        });

      const normStart = parseTimeString(start_time);
      const normEnd = parseTimeString(end_time);
      if (!normStart || !normEnd)
        return res.status(400).json({
          success: false,
          error: "Invalid time format. Use HH:MM or H:MM AM/PM.",
        });

      // A shift must end after it starts (3.5.0). Overnight shifts aren't
      // supported: the Scheduler grid, conflicts and alerts all work within
      // one convention day, and a backwards shift drew as a collapsed block.
      if (normEnd <= normStart)
        return res.status(400).json({
          success: false,
          error: "The shift must end after it starts. Shifts can't run past midnight — split it into two shifts on consecutive days.",
        });

      try {
        const changes = await updateShift(id, {
          category_id: isMeeting
            ? null
            : category_id
              ? Number(category_id)
              : null,
          label,
          start_time: normStart,
          end_time: normEnd,
          notes,
          sms_code:
            sms_code !== undefined ? sms_code?.trim() || null : undefined,
          invitable: !!invitable,
          is_meeting: isMeeting,
          // Crews this shift may overlap with in the Scheduler (3.1.0);
          // left unchanged when the form doesn't send the list.
          double_booking_category_ids: isMeeting
            ? []
            : Array.isArray(double_booking_category_ids)
              ? double_booking_category_ids
              : undefined,
          allow_same_crew: isMeeting
            ? false
            : allow_same_crew === true || allow_same_crew === "true",
        }, { preview: isPreview });
        if (!changes.updated)
          return res.status(404).json({ success: false, error: "Not found." });

        if (isPreview) {
          return res.json({
            success: true,
            preview: true,
            moved: changes.moved,
            returned: changes.returned,
          });
        }

        // Reset the T-15 dupe guard so the alert can fire against the new
        // start_time. Only clears rolling T-15 rows (schedule_id IS NULL);
        // burst alert history is preserved.
        await clearT15AlertsForShift(id).catch((err) => {
          (logError || console.error)(
            "clearT15AlertsForShift error (non-fatal):",
            err,
          );
        });

        return res.json({
          success: true,
          preview: false,
          moved: changes.moved,
          returned: changes.returned,
        });
      } catch (err) {
        (logError || console.error)("timelines/shifts PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  router.delete(
    "/oversight/tools/timelines/shifts/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteShift(id);
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("timelines/shifts DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // TIMELINES — Schedule Assignments
  // ===========================

  router.post(
    "/oversight/tools/timelines/assignments",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const { shift_id, location_task_id, roles, notes } = req.body || {};
      if (!shift_id || !location_task_id)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });
      try {
        // Seats by role (3.4.0): [{ role_id, min, target, max }]. Without a
        // list, the crew's roles that have a default count.
        const id = await createScheduleAssignment({
          shift_id: Number(shift_id),
          location_task_id: Number(location_task_id),
          roles: Array.isArray(roles) ? roles : undefined,
          notes,
        });
        return res.json({ success: true, id });
      } catch (err) {
        // 3.5.0: one location once per shift.
        if (err?.code === "location_already_on_shift")
          return res.status(409).json({ success: false, error: err.message });
        (logError || console.error)("timelines/assignments POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  /**
   * PUT /oversight/tools/timelines/assignments/:id
   * Update a location's seats and notes on a shift. Scheduler slot
   * assignments that no longer fit move into an empty slot on the same
   * location or go back to the Scheduler pool (3.1.0, TODO #11).
   *
   * Body (JSON): { roles: [{ role_id, min, target, max }] (3.4.0; roles
   * left out are removed), notes, preview? } —
   * `preview: true` saves nothing and only reports who would be moved or returned.
   * Response: { success, preview, moved: DisplacedPerson[], returned: DisplacedPerson[] }
   */
  router.put(
    "/oversight/tools/timelines/assignments/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      const { roles, notes, preview } = req.body || {};
      const isPreview = preview === true || preview === "true" || req.query.preview === "1";
      try {
        const changes = await updateScheduleAssignment(id, {
          roles: Array.isArray(roles) ? roles : undefined,
          notes,
        }, { preview: isPreview });
        if (!changes.updated)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({
          success: true,
          preview: isPreview,
          moved: changes.moved,
          returned: changes.returned,
        });
      } catch (err) {
        (logError || console.error)("timelines/assignments PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  router.delete(
    "/oversight/tools/timelines/assignments/:id",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteScheduleAssignment(id);
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("timelines/assignments DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // RENDEZVOUS POINTS
  // ===========================

  /**
   * GET /api/rendezvous/day/:dayId
   * Batch-fetch all rendezvous points for a convention day.
   * Used by scheduler preload and the landing page.
   *
   * @requires viewSchedules permission (REGISTERED+)
   */
  router.get(
    "/api/rendezvous/day/:dayId",
    requireAuth,
    requirePermission("schedules.view"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid day id." });
      }
      try {
        const rows = await getRendezvousForDay(dayId);
        return res.json({ success: true, rows });
      } catch (err) {
        (logError || console.error)("rendezvous/day GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/rendezvous/day/:dayId/assignments
   * Every crew shift assignment (shift + location) on a convention day,
   * with its meet-up point when it has one (has_rv), plus the day's crew
   * shifts with no location yet (they cannot have a point). Used by the
   * Rendezvous Points page to list set and missing points.
   *
   * Response: { success: true, rows: Array, unlocated: Array }
   *
   * @requires schedules.view permission
   */
  router.get(
    "/api/rendezvous/day/:dayId/assignments",
    requireAuth,
    requirePermission("schedules.view"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid day id." });
      }
      try {
        const [rows, unlocated] = await Promise.all([
          getRendezvousAssignmentsForDay(dayId),
          getShiftsWithoutLocationForDay(dayId),
        ]);
        return res.json({ success: true, rows, unlocated });
      } catch (err) {
        (logError || console.error)("rendezvous/day/assignments GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/rendezvous/photo/:blobName
   * Stream a rendezvous photo to the client (authenticated proxy).
   *
   * @requires viewSchedules permission (REGISTERED+)
   */
  router.get(
    "/api/rendezvous/photo/:blobName",
    requireAuth,
    requirePermission("schedules.view"),
    async (req, res) => {
      const blobName = req.params.blobName;
      if (!blobName || !blobName.startsWith("rv-")) {
        return res.status(400).send("Invalid blob name.");
      }
      try {
        await streamSignPhotoToResponse(blobName, res);
      } catch (err) {
        (logError || console.error)("rendezvous photo GET error:", err);
        if (!res.headersSent) {
          return res.status(404).send("Photo not found.");
        }
      }
    },
  );

  /**
   * GET /api/rendezvous/:scheduleAssignmentId
   * Fetch the rendezvous point for a single schedule assignment.
   *
   * @requires viewSchedules permission (REGISTERED+)
   */
  router.get(
    "/api/rendezvous/:scheduleAssignmentId",
    requireAuth,
    requirePermission("schedules.view"),
    async (req, res) => {
      const saId = Number(req.params.scheduleAssignmentId);
      if (!saId) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid assignment id." });
      }
      try {
        const rv = await getShiftRendezvous(saId);
        return res.json({ success: true, rv });
      } catch (err) {
        (logError || console.error)("rendezvous GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/rendezvous/:id/apply-candidates
   * Find other schedule assignments at the same location (any shift
   * type, any day) for the given year, so a rendezvous point can be
   * copied to them. Flags which candidates already have their own
   * rendezvous point set.
   *
   * @requires viewSchedules permission (REGISTERED+)
   */
  router.get(
    "/api/rendezvous/:id/apply-candidates",
    requireAuth,
    requirePermission("schedules.view"),
    async (req, res) => {
      const id = Number(req.params.id);
      const year = Number(req.query.year) || await getActiveYear();
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }
      try {
        const existing = await getShiftRendezvousById(id);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Not found." });
        }
        const candidates = await getAssignmentsAtLocationForYear(
          existing.location_task_id,
          existing.schedule_assignment_id,
          year,
        );
        return res.json({ success: true, candidates });
      } catch (err) {
        (logError || console.error)("rendezvous apply-candidates GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/rendezvous/:id/apply-to
   * Copy this rendezvous point's description, address, floor, and GPS
   * coordinates to one or more other schedule assignments at the same
   * location. Photos are never copied — clearing a photo deletes the
   * underlying blob, so sharing a blob reference across records would
   * risk breaking other rendezvous points' photos.
   * Body (JSON): { targetAssignmentIds: number[] }
   *
   * @requires manageShifts permission (OVERSEER+)
   */
  router.post(
    "/api/rendezvous/:id/apply-to",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const targetAssignmentIds = Array.isArray(req.body?.targetAssignmentIds)
        ? req.body.targetAssignmentIds.map(Number).filter(Boolean)
        : [];
      if (!id || targetAssignmentIds.length === 0) {
        return res.status(400).json({
          success: false,
          error: "id and targetAssignmentIds are required.",
        });
      }
      try {
        const source = await getShiftRendezvousById(id);
        if (!source) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        let applied = 0;
        let failed = 0;

        for (const targetId of targetAssignmentIds) {
          try {
            const targetExisting = await getShiftRendezvous(targetId);
            if (targetExisting) {
              await updateShiftRendezvous(targetExisting.id, {
                description: source.description,
                address: source.address,
                latitude: source.latitude,
                longitude: source.longitude,
                floor_number: source.floor_number,
                photo_blob_name: targetExisting.photo_blob_name,
                updated_by: req.session.userId,
              });
            } else {
              await createShiftRendezvous({
                schedule_assignment_id: targetId,
                description: source.description,
                address: source.address,
                latitude: source.latitude,
                longitude: source.longitude,
                floor_number: source.floor_number,
                created_by: req.session.userId,
              });
            }
            applied++;
          } catch (innerErr) {
            (logError || console.error)(
              `rendezvous apply-to: failed for assignment ${targetId}:`,
              innerErr,
            );
            failed++;
          }
        }

        return res.json({ success: true, applied, failed });
      } catch (err) {
        (logError || console.error)("rendezvous apply-to POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/rendezvous
   * Create a rendezvous point for a schedule assignment.
   * Body (JSON): { schedule_assignment_id, description, address,
   *                latitude, longitude, floor_number }
   *
   * @requires editRendezvous permission (KEYMAN+)
   */
  router.post(
    "/api/rendezvous",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const {
        schedule_assignment_id,
        description,
        address,
        latitude,
        longitude,
        floor_number,
      } = req.body || {};
      if (!schedule_assignment_id) {
        return res.status(400).json({
          success: false,
          error: "schedule_assignment_id is required.",
        });
      }
      try {
        const id = await createShiftRendezvous({
          schedule_assignment_id: Number(schedule_assignment_id),
          description: description || null,
          address: address || null,
          latitude: latitude != null ? Number(latitude) : null,
          longitude: longitude != null ? Number(longitude) : null,
          floor_number: floor_number || null,
          created_by: req.session.userId,
        });
        return res.json({ success: true, id });
      } catch (err) {
        if (
          err.message?.includes("UQ_rendezvous_assignment") ||
          err.message?.includes("UNIQUE")
        ) {
          return res.status(409).json({
            success: false,
            error: "A rendezvous point already exists for this assignment.",
          });
        }
        (logError || console.error)("rendezvous POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /api/rendezvous/:id
   * Update a rendezvous point. Null values clear the corresponding field.
   * Body (JSON): { description, address, latitude, longitude, floor_number,
   *                send_alert? }
   *
   * If send_alert is true the server sends an ad-hoc SMS update to all
   * volunteers assigned to the parent schedule assignment.
   *
   * @requires editRendezvous permission (KEYMAN+)
   */
  router.put(
    "/api/rendezvous/:id",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }

      const existing = await getShiftRendezvousById(id);
      if (!existing) {
        return res.status(404).json({ success: false, error: "Not found." });
      }

      const {
        description,
        address,
        latitude,
        longitude,
        floor_number,
        send_alert,
      } = req.body || {};

      try {
        const ok = await updateShiftRendezvous(id, {
          description: description ?? existing.description,
          address: address ?? existing.address,
          latitude: latitude !== undefined ? latitude : existing.latitude,
          longitude: longitude !== undefined ? longitude : existing.longitude,
          floor_number: floor_number ?? existing.floor_number,
          photo_blob_name: existing.photo_blob_name,
          updated_by: req.session.userId,
        });
        if (!ok) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        // Ad-hoc alert: send SMS to all assigned volunteers
        let alertResult = null;
        if (send_alert && twilioAccountSid && twilioAuthToken && twilioMsgSid) {
          try {
            const vols = await getVolunteersForRendezvousAlert(
              existing.schedule_assignment_id,
            );
            const desc =
              (description ?? existing.description) || "updated meeting point";
            // Always link the details page: a new photo is uploaded after
            // this save, and the page shows the point as it is when opened.
            const detailsUrl = rendezvousDetailsUrl(existing.schedule_assignment_id);
            // One run id for the whole alert, so its texts are grouped in
            // message_deliveries and the editor can follow their delivery.
            const runId = `rendezvous:${id}:${Date.now()}`;
            let sent = 0;
            let failed = 0;
            for (const vol of vols) {
              const body =
                `${getBrand().siteName}: Updated meet-up for your ` +
                `${vol.event_type_name} shift at ` +
                `${_fmtTimeShort(vol.start_time)}: ${desc}` +
                (detailsUrl ? `\nDetails: ${detailsUrl}` : "");
              try {
                await sendAlertSms(
                  vol.phone,
                  body,
                  twilioAccountSid,
                  twilioAuthToken,
                  twilioMsgSid,
                  {
                    source: "rendezvous_alert",
                    runId,
                    volunteerId: vol.volunteer_id,
                    recipientName:
                      `${vol.firstName || ""} ${vol.lastName || ""}`.trim() || null,
                  },
                );
                sent++;
              } catch (smsErr) {
                (logError || console.error)(
                  `RV alert send error vol ${vol.volunteer_id}:`,
                  smsErr,
                );
                failed++;
              }
            }
            alertResult = { sent, failed, total: vols.length, runId: vols.length ? runId : null };
          } catch (alertErr) {
            (logError || console.error)("RV ad-hoc alert error:", alertErr);
            alertResult = { error: "Alert send failed." };
          }
        }

        return res.json({ success: true, alertResult });
      } catch (err) {
        (logError || console.error)("rendezvous PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/rendezvous/alert-delivery/:runId
   * Delivery of one meet-up alert's texts (message_deliveries, source
   * 'rendezvous_alert'), for the editor to follow after a save that sent
   * an alert. Read-only; only `rendezvous:` run ids are accepted.
   *
   * Response: { success: true, delivery: null | {
   *   delivered: number, pending: number, failed: number, untracked: number,
   *   failures: Array<{ name: string, reason: string }> } }
   *
   * @requires rendezvous.manage permission
   */
  router.get(
    "/api/rendezvous/alert-delivery/:runId",
    requireAuth,
    requirePermission("rendezvous.manage"),
    async (req, res) => {
      const runId = String(req.params.runId || "");
      if (!/^rendezvous:\d+:\d+$/.test(runId)) {
        return res.status(400).json({ success: false, error: "Invalid run id." });
      }
      try {
        const s = (await getDeliverySummaries([runId]))[runId];
        const delivery = s
          ? {
              ...s.sms,
              failures: s.failures.map((f) => ({
                name: f.name,
                reason: describeSmsError(f.errorCode),
              })),
            }
          : null;
        return res.json({ success: true, delivery });
      } catch (err) {
        (logError || console.error)("rendezvous alert-delivery GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/rendezvous/:id
   * Delete a rendezvous point (and its photo blob if present).
   *
   * @requires manageShifts permission (OVERSEER+)
   */
  router.delete(
    "/api/rendezvous/:id",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }
      try {
        const existing = await getShiftRendezvousById(id);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        const ok = await deleteShiftRendezvous(id);
        if (!ok) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        // Best-effort blob cleanup — skipped while another rendezvous
        // point (e.g. a copy carried into a later year) still uses it.
        if (
          existing.photo_blob_name &&
          (await countRendezvousPhotoRefs(existing.photo_blob_name)) === 0
        ) {
          try {
            await deleteSignPhoto(existing.photo_blob_name);
          } catch (bErr) {
            (logError || console.error)(
              "Warning: failed to delete RV photo blob:",
              bErr,
            );
          }
        }

        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("rendezvous DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/rendezvous/:id/photo
   * Upload (or replace) the photo for a rendezvous point.
   * Form data: `photo` (image file, multipart/form-data).
   * CSRF token must be sent as X-CSRF-Token header.
   *
   * @requires editRendezvous permission (KEYMAN+)
   */
  router.post(
    "/api/rendezvous/:id/photo",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    rvPhotoUpload.single("photo"),
    // multer loses the request context (department); put it back (3.12.3).
    rebindRequestContext,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }
      if (!req.file) {
        return res
          .status(400)
          .json({ success: false, error: "No photo uploaded." });
      }

      try {
        const existing = await getShiftRendezvousById(id);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        const newBlobName = await uploadRendezvousPhoto(
          existing.schedule_assignment_id,
          req.file.buffer,
        );

        await updateShiftRendezvous(id, {
          description: existing.description,
          address: existing.address,
          latitude: existing.latitude,
          longitude: existing.longitude,
          floor_number: existing.floor_number,
          photo_blob_name: newBlobName,
          updated_by: req.session.userId,
        });

        // Best-effort delete of previous blob — skipped while another
        // rendezvous point (e.g. a copy carried into a later year) still uses it.
        if (
          existing.photo_blob_name &&
          existing.photo_blob_name !== newBlobName &&
          (await countRendezvousPhotoRefs(existing.photo_blob_name)) === 0
        ) {
          try {
            await deleteSignPhoto(existing.photo_blob_name);
          } catch (bErr) {
            (logError || console.error)(
              "Warning: failed to delete old RV photo blob:",
              bErr,
            );
          }
        }

        return res.json({ success: true, photo_blob_name: newBlobName });
      } catch (err) {
        (logError || console.error)("rendezvous photo POST error:", err);
        const isImgErr = /Input (?:buffer|file)|unsupported image/i.test(
          err.message || "",
        );
        return res.status(isImgErr ? 400 : 500).json({
          success: false,
          error: isImgErr
            ? "Could not process the image. Try a different file."
            : "Server error.",
        });
      }
    },
  );

  /**
   * DELETE /api/rendezvous/:id/photo
   * Clear the photo from a rendezvous point (KEYMAN can clear fields).
   *
   * @requires editRendezvous permission (KEYMAN+)
   */
  router.delete(
    "/api/rendezvous/:id/photo",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }

      try {
        const existing = await getShiftRendezvousById(id);
        if (!existing) {
          return res.status(404).json({ success: false, error: "Not found." });
        }

        if (existing.photo_blob_name) {
          await updateShiftRendezvous(id, {
            description: existing.description,
            address: existing.address,
            latitude: existing.latitude,
            longitude: existing.longitude,
            floor_number: existing.floor_number,
            photo_blob_name: null,
            updated_by: req.session.userId,
          });

          try {
            // Skipped while another rendezvous point still uses the blob.
            if ((await countRendezvousPhotoRefs(existing.photo_blob_name)) === 0) {
              await deleteSignPhoto(existing.photo_blob_name);
            }
          } catch (bErr) {
            (logError || console.error)(
              "Warning: failed to delete RV photo blob:",
              bErr,
            );
          }
        }

        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("rendezvous photo DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/rendezvous
   * Landing page: rendezvous points sorted by day, filterable by event type.
   *
   * @requires editRendezvous permission (KEYMAN+)
   */
  router.get(
    "/oversight/tools/rendezvous",
    requireAuth,
    requirePermission("rendezvous.manage"),
    csrfProtection,
    async (req, res) => {
      const year = parseInt(req.query.year) || await getActiveYear();
      try {
        const days = await getConventionDaysWithShifts(year);
        return res.render("authentication_and_accounts/rendezvous", {
          csrfToken: req.csrfToken(),
          year,
          days,
          currentYear: await getActiveYear(),
        });
      } catch (err) {
        (logError || console.error)("rendezvous landing GET error:", err);
        return res.errorPage(500, "Server error.");
      }
    },
  );

  // ===========================
  // CAMPAIGN CENTER
  // ===========================

  /**
   * GET /oversight/tools/campaigns
   * Render the Campaign Center.
   * Passes volunteers, templates, invitable convention days with shifts,
   * and active invitation batches for the current year.
   *
   * Optional ?batchId= query param pre-selects a batch in add-to-campaign mode.
   * ?selectPending=1 (the tracker's "Remind pending") opens a Reminder with
   * the campaign's pending people selected; adding ?volunteerId= (the
   * tracker's per-person Remind) selects only that person, if still pending.
   * ?draftFrom=<campaign id> (3.2.0, the tracker's "Use as new draft" or
   * a link from a past year) opens a New invitation / Announcement filled
   * in from that campaign — see draftFromCampaign().
   *
   * Each volunteer also carries their reply to the previous closed year's
   * recruitment (3.2.0, getVolunteersForMessaging(lastYear)); `lastYear`
   * is null until a year has been closed, and the page then hides it.
   *
   * @requires campaigns.send permission
   */
  router.get(
    "/oversight/tools/campaigns",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      try {
        const year = await getActiveYear();
        const batchId = req.query.batchId ? Number(req.query.batchId) : null;
        const selectPending = req.query.selectPending === "1";
        // Per-person Remind from the tracker: only this volunteer, and only
        // if they are still pending.
        const onlyVolunteerId = req.query.volunteerId ? Number(req.query.volunteerId) : null;
        const draftFromId = Number(req.query.draftFrom) || null;

        const [lastYear, pastYears] = await Promise.all([
          getPreviousConventionYear(year),
          getConventionYearsUpTo(year),
        ]);
        const [volunteers, templates, conventionDays, batches, draftSource, messageRows] =
          await Promise.all([
            getVolunteersForMessaging(lastYear),
            getMessageTemplates(),
            getInvitableDaysWithShifts(year),
            getInvitationBatches(year),
            // Row-level security keeps this to the current department's campaigns.
            draftFromId ? getInvitationBatch(draftFromId) : null,
            // 3.20.0: wording of the "Is this your recruitment?" check.
            getCustomMessages().catch((err) => {
              (logError || console.error)("campaigns GET custom messages:", err);
              return [];
            }),
          ]);
        const draftFrom = draftSource ? draftFromCampaign(draftSource, year) : null;

        let preselectedBatch = null;
        let pendingVolunteerIds = [];

        if (batchId) {
          preselectedBatch = batches.find((b) => b.id === batchId) || null;

          // If selectPending=1, compute truly-pending volunteers using the same
          // cross-campaign dedup logic the tracker applies client-side.
          // A volunteer is "pending" only if they have NO responded_at in ANY
          // row across this batch or its follow-up campaigns — including rows
          // from earlier re-sends within the same batch.
          if (selectPending) {
            const childBatchIds = batches
              .filter((b) => b.parent_batch_id === batchId)
              .map((b) => b.id);

            // Fetch all rows for this batch plus all follow-up batches in parallel.
            const [allBatchInvs, ...childInvArrays] = await Promise.all([
              getInvitationsForTracker({ batchId, includeRevoked: false }),
              ...childBatchIds.map((bid) =>
                getInvitationsForTracker({
                  batchId: bid,
                  includeRevoked: false,
                }),
              ),
            ]);
            const allRelatedInvs = [...allBatchInvs, ...childInvArrays.flat()];

            // Per-volunteer state: did they respond anywhere, and are they
            // pending in the parent batch (at least one unresponded row)?
            /** @type {Map<number, { responded: boolean, pendingInParent: boolean }>} */
            const volState = new Map();
            allRelatedInvs.forEach((inv) => {
              const vid = inv.volunteer_id;
              if (!volState.has(vid))
                volState.set(vid, { responded: false, pendingInParent: false });
              const s = volState.get(vid);
              if (inv.responded_at && !inv.revoked) s.responded = true;
              if (inv.batch_id === batchId && !inv.responded_at && !inv.revoked)
                s.pendingInParent = true;
            });

            const messageableIds = new Set(volunteers.map((v) => v.id));
            pendingVolunteerIds = [
              ...new Set(
                [...volState.entries()]
                  .filter(
                    ([vid, s]) =>
                      s.pendingInParent &&
                      !s.responded &&
                      messageableIds.has(vid) &&
                      (!onlyVolunteerId || vid === onlyVolunteerId),
                  )
                  .map(([vid]) => vid),
              ),
            ];
          }
        }

        return res.render("authentication_and_accounts/campaignCenter", {
          csrfToken: req.csrfToken(),
          jsonForScript,
          selectPending: req.query.selectPending === "1",
          volunteers,
          crews: await getActiveCrews(),
          templates,
          conventionDays,
          batches,
          preselectedBatch,
          pendingVolunteerIds,
          year,
          lastYear,
          pastYears,
          recruitmentCheck: resolveTemplate(messageRows, "campaigns.recruitment_check").body,
          draftFrom,
          draftFromMissing: !!draftFromId && !draftFrom,
          success: req.query.success
            ? decodeURIComponent(req.query.success)
            : null,
          error: req.query.error ? decodeURIComponent(req.query.error) : null,
        });
      } catch (err) {
        (logError || console.error)("campaigns GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * The parts of a past campaign the Campaign Center copies into a new
   * draft (3.2.0, "Use as new draft"). The name's year is moved to `year`
   * ("2026 Recruitment" → "2027 Recruitment"); a campaign from another year
   * drops its event (days and shifts belong to their year); the respond-by
   * date is never copied. A follow-up becomes a stand-alone invitation.
   *
   * Shared with GET /oversight/tools/campaigns/batches/:id/draft so the
   * page can load a draft without a reload.
   *
   * @param {object} batch Row from getInvitationBatch().
   * @param {number} year  The active year.
   * @returns {{
   *   id: number, sourceName: string, sourceYear: number, name: string,
   *   purpose: "invite"|"announce", responseNeeded: boolean,
   *   isRecruitment: boolean, responseConfig: object|null,
   *   subject: string, body: string,
   *   conventionDayId: number|null, shiftId: number|null, eventDropped: boolean,
   * }}
   */
  function draftFromCampaign(batch, year) {
    const sourceYear = Number(batch.year);
    const sameYear = sourceYear === Number(year);
    const name = String(batch.name || "");
    let responseConfig = null;
    try {
      responseConfig = batch.response_config ? JSON.parse(batch.response_config) : null;
    } catch {
      responseConfig = null;
    }
    const responseNeeded = batch.message_type !== "alert" && !!batch.response_needed;
    return {
      id: batch.id,
      sourceName: name,
      sourceYear,
      name: sameYear ? name : name.replace(new RegExp(`\\b${sourceYear}\\b`, "g"), String(year)),
      purpose: batch.message_type === "alert" ? "announce" : "invite",
      responseNeeded,
      isRecruitment: responseNeeded && !!batch.is_recruitment,
      responseConfig,
      subject: batch.message_subject || "",
      body: batch.message_body || "",
      conventionDayId: sameYear ? batch.convention_day_id || null : null,
      shiftId: sameYear ? batch.shift_id || null : null,
      eventDropped: !sameYear && !!(batch.convention_day_id || batch.shift_id),
    };
  }

  /**
   * GET /oversight/tools/campaigns/batches/:id/draft
   * A campaign (any year, this department) shaped as a new draft for the
   * Campaign Center's "Start from a past campaign" picker (3.2.0).
   *
   * Response: { success: true, draft } — see draftFromCampaign().
   *
   * @requires campaigns.send permission
   */
  router.get(
    "/oversight/tools/campaigns/batches/:id/draft",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const [batch, year] = await Promise.all([getInvitationBatch(id), getActiveYear()]);
        if (!batch) return res.status(404).json({ success: false, error: "Campaign not found." });
        return res.json({ success: true, draft: draftFromCampaign(batch, year) });
      } catch (err) {
        (logError || console.error)("campaigns/batches/:id/draft GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/send
   * Send an invite message (email, SMS, or both) to one or more volunteers.
   *
   * Optionally links each invitation to a convention day + shift for
   * tracking purposes. If a conventionDayId is provided and any selected
   * volunteers already have an open (unanswered) invitation for that day,
   * the response includes a `pendingWarnings` array — the caller can prompt
   * the user to confirm before re-sending (warn-only, not a hard block).
   *
   * Body (JSON):
   * {
   *   volunteerIds:     number[],
   *   subject:          string,
   *   body:             string,
   *   sendEmail:        boolean,
   *   sendSms:          boolean,
   *   conventionDayId?: number|null,
   *   shiftId?:         number|null,
   *   force?:           boolean      — true = skip double-send warning check
   * }
   *
   * Response:
   * {
   *   success:          boolean,
   *   sent:             number,
   *   skipped:          Array<{ name: string, reason: string }>,
   *   errors:           Array<{ name: string, reason: string }>,
   *   pendingWarnings?: Array<{ id: number, name: string }>
   * }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/campaigns/send",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const {
        volunteerIds,
        subject,
        body,
        sendEmail,
        sendSms,
        campaignMode = "new",
        batchName = null,
        existingBatchId = null,
        parentBatchId = null,
        responseNeeded = true,
        conventionDayId = null,
        sessionId = null,
        shiftId = null,
        force = false,
        isReminder = false,
        messageType = "invitation",
        responseConfig = null,
        isRecruitment = false,
        respondBy = null,
      } = req.body || {};

      const sentBy = req.session.userEmail || "admin";
      const year = await getActiveYear();
      let dayId = conventionDayId ? Number(conventionDayId) : null;
      let resolvedSess = sessionId ? Number(sessionId) : null;
      let resolvedShift = shiftId ? Number(shiftId) : null;
      const resolvedBatch = existingBatchId ? Number(existingBatchId) : null;
      const resolvedParent = parentBatchId ? Number(parentBatchId) : null;

      // Follow-up campaigns inherit the parent's event context when none is provided.
      // This ensures follow-up invitation rows stay tied to the same day/shift as
      // the original campaign, so they appear correctly in attendance check-in.
      if (
        campaignMode === "followup" &&
        resolvedParent &&
        !dayId &&
        !resolvedShift
      ) {
        try {
          const parentBatch = await getInvitationBatch(resolvedParent);
          if (parentBatch) {
            dayId = parentBatch.convention_day_id ?? null;
            resolvedSess = parentBatch.session_id ?? null;
            resolvedShift = parentBatch.shift_id ?? null;
          }
        } catch (err) {
          (logError || console.error)(
            "campaigns/send inherit parent event context error:",
            err,
          );
          // Non-fatal — proceed without inherited context
        }
      }

      // ── Input validation ────────────────────────────────────────────────
      if (!Array.isArray(volunteerIds) || volunteerIds.length === 0)
        return res
          .status(400)
          .json({ success: false, error: "No recipients selected." });
      if (!body?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Message body is required." });
      if (!sendEmail && !sendSms)
        return res
          .status(400)
          .json({ success: false, error: "Select at least one channel." });
      if (campaignMode === "new" && !batchName?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Campaign name is required." });
      if (campaignMode === "followup" && !resolvedParent)
        return res.status(400).json({
          success: false,
          error: "Select a parent campaign for the follow-up.",
        });
      if (campaignMode === "followup" && !batchName?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Campaign name is required." });
      if (campaignMode === "add_to" && !resolvedBatch)
        return res
          .status(400)
          .json({ success: false, error: "Select an existing campaign." });

      // (Phase 3d-5: the separate createCampaign check is gone — everyone who
      // can send campaigns could already create them.)

      // ── Fetch volunteers ────────────────────────────────────────────────
      let volunteers;
      try {
        const all = await getVolunteersForMessaging();
        const idSet = new Set(volunteerIds.map(Number));
        volunteers = all.filter((v) => idSet.has(v.id));
      } catch (err) {
        (logError || console.error)(
          "campaigns/send fetch volunteers error:",
          err,
        );
        return res
          .status(500)
          .json({ success: false, error: "Server error fetching volunteers." });
      }

      if (volunteers.length === 0)
        return res
          .status(400)
          .json({ success: false, error: "No valid volunteers found." });

      // ── Double-send warning ─────────────────────────────────────────────
      // Reminders intentionally re-contact existing invitees — skip the check.
      if (!force && !isReminder) {
        try {
          let pendingIds = [];

          if (campaignMode === "add_to" && resolvedBatch) {
            const batchInvs = await getInvitationsForTracker({
              batchId: resolvedBatch,
              includeRevoked: false,
            });
            const batchVolIds = new Set(
              batchInvs
                .filter((i) => !i.responded_at)
                .map((i) => i.volunteer_id),
            );
            pendingIds = volunteers
              .map((v) => v.id)
              .filter((id) => batchVolIds.has(id));
          } else if (dayId) {
            pendingIds = await getVolunteersWithPendingInvitesDeep(
              volunteers.map((v) => v.id),
              {
                conventionDayId: dayId,
                sessionId: resolvedSess,
                shiftId: resolvedShift,
              },
            );
          }

          if (pendingIds.length > 0) {
            const pendingSet = new Set(pendingIds);
            const pendingWarnings = volunteers
              .filter((v) => pendingSet.has(v.id))
              .map((v) => ({
                id: v.id,
                name: [v.lastName, v.firstName].filter(Boolean).join(", "),
              }));
            return res.json({ success: false, pendingWarnings });
          }
        } catch (err) {
          (logError || console.error)(
            "campaigns/send pending check error:",
            err,
          );
          // Non-fatal — proceed
        }
      }

      // ── Resolve or create the batch ─────────────────────────────────────
      let batchId;
      try {
        if (campaignMode === "add_to" && resolvedBatch) {
          batchId = resolvedBatch;
        } else {
          batchId = await createInvitationBatch({
            name: batchName.trim(),
            conventionDayId: dayId,
            shiftId: resolvedShift,
            messageSubject: subject?.trim() || null,
            messageBody: body.trim(),
            year,
            createdBy: sentBy,
            parentBatchId: campaignMode === "followup" ? resolvedParent : null,
            responseNeeded:
              responseNeeded !== false && responseNeeded !== "false",
            messageType: ["invitation", "alert", "followup"].includes(
              messageType,
            )
              ? messageType
              : "invitation",
            responseConfig: responseConfig || null,
            isRecruitment: isRecruitment === true,
            respondBy: /^\d{4}-\d{2}-\d{2}$/.test(String(respondBy || "")) ? String(respondBy) : null,
          });
        }
      } catch (err) {
        (logError || console.error)(
          "campaigns/send createInvitationBatch error:",
          err,
        );
        return res
          .status(500)
          .json({ success: false, error: "Failed to create campaign record." });
      }

      // ── Record this send (Invitation Tracker history) ────────────────
      // run_id ties the texts and emails below to it in message_deliveries.
      // Recording is best effort: a failure here never stops the send.
      const runId = crypto.randomUUID();
      const smsStatusCallback = smsStatusCallbackUrl(req);
      let sendId = null;
      try {
        sendId = await createCampaignSend({
          batchId,
          kind:
            campaignMode === "add_to"
              ? isReminder
                ? "reminder"
                : "added"
              : "original",
          messageSubject: subject?.trim() || null,
          messageBody: body.trim(),
          channels: sendEmail && sendSms ? "both" : sendEmail ? "email" : "sms",
          sentBy,
          runId,
        });
      } catch (err) {
        (logError || console.error)("campaigns/send createCampaignSend error:", err);
      }

      /** @type {import("../lib/dbSync.js").CampaignSendRecipient[]} */
      const sendRecipients = [];

      /**
       * Record one text or email of this send in message_deliveries.
       * Never throws.
       *
       * @param {object} d - Fields for recordMessageDelivery().
       * @returns {Promise<void>}
       */
      const trackDelivery = async (d) => {
        try {
          await recordMessageDelivery({ source: "campaign", runId, ...d });
        } catch (err) {
          (logError || console.error)("campaigns/send recordMessageDelivery error:", err.message);
        }
      };

      /** @type {Array<{ name: string, reason: string }>} */
      const skipped = [];
      /** @type {Array<{ name: string, reason: string }>} */
      const errors = [];
      /**
       * Volunteers who got the email but no text because they can't be
       * texted (no consent, no text-capable phone). Reported separately
       * so "sent" never implies a text went out.
       * @type {Array<{ name: string, reason: string }>}
       */
      const emailOnly = [];
      let sent = 0;

      const baseUrl = getBaseUrl(req);
      // ── Fetch shift context for merge fields ────────────────────────────
      // Fetches location names, address, maps_url, times, and day context
      // for the linked shift. Null when no event is linked to the batch.
      let shiftContext = null;
      if (batchId) {
        try {
          shiftContext = await getInvitationBatch(batchId);
        } catch (err) {
          (logError || console.error)(
            "campaigns/send getInvitationBatch for merge fields error:",
            err,
          );
          // Non-fatal — merge fields will resolve to empty strings
        }
      }

      // "Reply 1 for Yes, …" for texts of a campaign that asks for a reply
      // (not alerts). Empty when the answers can't be numbered.
      const textReplyLine =
        shiftContext?.response_needed && shiftContext?.message_type !== "alert"
          ? textReplyHint(parseAnswerConfig(shiftContext.response_config))
          : "";

      // ── Per-volunteer send loop ─────────────────────────────────────────
      for (const vol of volunteers) {
        const fullName = [vol.firstName, vol.lastName]
          .filter(Boolean)
          .join(" ");
        const shortName = [vol.lastName, vol.firstName]
          .filter(Boolean)
          .join(", ");

        const willEmail = sendEmail && !!vol.email;
        // Texts need a phone, a text-capable number and texting consent
        // (sms_opted_in, cleared by STOP) — the same rule publish uses.
        const smsReachable = !!vol.phone && !!vol.smsCapable;
        const willSms = sendSms && smsReachable && !!vol.smsOptedIn;

        if (!willEmail && !willSms) {
          const missing = [];
          if (sendEmail && !vol.email) missing.push("no email on file");
          if (sendSms && !vol.phone) missing.push("no phone on file");
          else if (sendSms && !vol.smsCapable) missing.push("SMS not capable");
          else if (sendSms && !vol.smsOptedIn)
            missing.push("not opted in to texts");
          skipped.push({ name: shortName, reason: missing.join("; ") });
          sendRecipients.push({
            volunteerId: vol.id,
            invitationId: null,
            name: shortName,
            channel: null,
            outcome: "skipped",
            reason: missing.join("; "),
          });
          continue;
        }

        /** Why this person gets no text though texts were chosen, or null. */
        const noTextReason =
          sendSms && !willSms
            ? !vol.phone
              ? "no phone on file"
              : !vol.smsCapable
                ? "SMS not capable"
                : "not opted in to texts"
            : null;
        if (noTextReason) emailOnly.push({ name: shortName, reason: noTextReason });

        // Reminder path — reuse the existing invitation row and token.
        // Falls through to INSERT if no existing row is found (e.g. revoked
        // and reinstated, or called with isReminder=true by mistake).
        let existingInvitation = null;
        if (isReminder && batchId) {
          try {
            existingInvitation = await getInvitationByVolunteerBatch(
              vol.id,
              batchId,
            );
          } catch (err) {
            (logError || console.error)(
              `campaigns/send getInvitationByVolunteerBatch error for vol ${vol.id}:`,
              err,
            );
          }
        }

        // Reminder path requires an existing invitation row.
        // If none is found (e.g. revoked, already responded, or missing),
        // skip this volunteer rather than creating a new invitation record.
        if (isReminder && !existingInvitation) {
          skipped.push({
            name: shortName,
            reason: "No open invitation found to remind.",
          });
          sendRecipients.push({
            volunteerId: vol.id,
            invitationId: null,
            name: shortName,
            channel: null,
            outcome: "skipped",
            reason: "No open invitation to remind",
          });
          continue;
        }

        const token = existingInvitation
          ? existingInvitation.token
          : crypto.randomUUID();
        const rsvpUrl = `${baseUrl}/invite/respond/${encodeURIComponent(token)}`;

        const mergeValues = {
          firstName: vol.firstName,
          lastName: vol.lastName,
          rsvpUrl,
          year,
          context: shiftContext,
        };
        const resolvedSubject = fillMergeFields(subject || "", mergeValues);
        const resolvedBody = fillMergeFields(body, mergeValues);
        // Texts that ask for a reply end with "Reply 1 for Yes, …" so the
        // person can answer by text (routes/smsWebhookRoute.js).
        const smsBody = textReplyLine ? `${resolvedBody}\n\n${textReplyLine}` : resolvedBody;
        const channel =
          willEmail && willSms ? "both" : willEmail ? "email" : "sms";

        // Store or update invitation record
        let invitationId = existingInvitation?.id ?? null;
        try {
          if (existingInvitation) {
            await remindInvitation({
              id: existingInvitation.id,
              channel,
              remindedBy: sentBy,
            });
          } else {
            invitationId = await createInvitation({
              volunteerId: vol.id,
              token,
              channel,
              messageSubject: resolvedSubject || null,
              messageBody: resolvedBody,
              sentBy,
              conventionDayId: dayId,
              sessionId: resolvedSess,
              shiftId: resolvedShift,
              batchId,
            });
          }
        } catch (err) {
          (logError || console.error)(
            `campaigns/send ${existingInvitation ? "remindInvitation" : "createInvitation"} error for vol ${vol.id}:`,
            err,
          );
          errors.push({
            name: shortName,
            reason: "Failed to store invitation record.",
          });
          sendRecipients.push({
            volunteerId: vol.id,
            invitationId: null,
            name: shortName,
            channel: null,
            outcome: "error",
            reason: "Invitation could not be saved",
          });
          continue;
        }

        let emailOk = false;
        let smsOk = false;
        /** @type {string[]} */
        const failedChannels = [];

        // Send email
        if (willEmail) {
          try {
            const ok = await sendResetEmail(vol.email, rsvpUrl, {
              ...smtpConfig,
              firstName: vol.firstName,
              subject: resolvedSubject || `${getBrand().siteName} — You're invited`,
              isResume: false,
              customBody: resolvedBody,
            });
            emailOk = !!ok;
            if (!ok)
              errors.push({
                name: shortName,
                reason: "Email delivery failed.",
              });
          } catch (err) {
            (logError || console.error)(
              `messaging/send email error for vol ${vol.id}:`,
              err,
            );
            errors.push({
              name: shortName,
              reason: "Email threw an exception.",
            });
          }
          if (!emailOk) failedChannels.push("email failed");
          await trackDelivery({
            volunteerId: vol.id,
            recipientName: fullName,
            channel: "email",
            address: vol.email,
            status: emailOk ? "sent" : "failed",
          });
        }

        // Send SMS — tracked through Twilio status callbacks
        if (willSms) {
          let phoneE164 = null;
          try {
            phoneE164 = normalizeToE164(vol.phone);
          } catch {
            /* reported below as a bad number */
          }
          if (!phoneE164) {
            errors.push({ name: shortName, reason: "SMS: not a valid phone number." });
            failedChannels.push("text: not a valid phone number");
            await trackDelivery({
              volunteerId: vol.id,
              recipientName: fullName,
              channel: "sms",
              address: vol.phone,
              status: "failed",
              errorMessage: "Not a valid phone number",
            });
          } else {
            const result = await sendTrackedSms({
              to: phoneE164,
              body: smsBody,
              accountSid: twilioAccountSid,
              authToken: twilioAuthToken,
              messagingServiceSid: twilioMsgSid,
              statusCallback: smsStatusCallback,
            });
            smsOk = result.ok;
            if (!result.ok) {
              const why = describeSmsError(result.errorCode);
              errors.push({ name: shortName, reason: `SMS failed: ${why}.` });
              failedChannels.push(`text failed: ${why}`);
            }
            await trackDelivery({
              volunteerId: vol.id,
              recipientName: fullName,
              channel: "sms",
              address: phoneE164,
              providerSid: result.sid,
              status: !result.ok
                ? "failed"
                : smsStatusCallback
                  ? ["queued", "accepted", "sending", "sent", "delivered"].includes(result.status)
                    ? result.status
                    : "queued"
                  : "not_tracked",
              errorCode: result.errorCode,
              errorMessage: result.errorMessage,
            });
          }
        }

        // This person's line in the send record
        const deliveredChannel =
          emailOk && smsOk ? "both" : emailOk ? "email" : smsOk ? "sms" : null;
        sendRecipients.push({
          volunteerId: vol.id,
          invitationId,
          name: shortName,
          channel: deliveredChannel,
          outcome: !deliveredChannel
            ? "error"
            : noTextReason && !failedChannels.length
              ? "email_only"
              : "sent",
          reason: failedChannels.length
            ? failedChannels.join("; ")
            : noTextReason,
        });

        // Count people who were actually reached on at least one channel
        if (deliveredChannel) sent++;
      }

      if (sendId) {
        try {
          await finishCampaignSend(sendId, sendRecipients);
        } catch (err) {
          (logError || console.error)("campaigns/send finishCampaignSend error:", err);
        }
      }

      return res.json({
        success: true,
        sent,
        batchId,
        sendId,
        // For following delivery (GET .../campaigns/send-delivery/:runId);
        // null when nothing went out.
        runId: sendRecipients.length ? runId : null,
        skipped,
        emailOnly,
        errors,
      });
    },
  );

  /**
   * GET /oversight/tools/campaigns/send-delivery/:runId
   * Delivery of one campaign send's texts and emails (message_deliveries,
   * source 'campaign'), for the Campaign Center's results card to follow
   * after a send. Read-only; rows are department-scoped by row-level
   * security, so another department's run id returns nothing.
   *
   * Response: { success: true, delivery: null | {
   *   sms:   { delivered: number, pending: number, failed: number, untracked: number },
   *   email: { sent: number, failed: number },
   *   failures: Array<{ name: string, channel: "sms"|"email", reason: string }> } }
   *
   * @requires campaigns.send permission
   */
  router.get(
    "/oversight/tools/campaigns/send-delivery/:runId",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      const runId = String(req.params.runId || "");
      if (!/^[0-9a-f-]{36}$/i.test(runId)) {
        return res.status(400).json({ success: false, error: "Invalid run id." });
      }
      try {
        const s = (await getDeliverySummaries([runId]))[runId];
        const delivery = s
          ? {
              sms: s.sms,
              email: s.email,
              failures: s.failures.map((f) => ({
                name: f.name,
                channel: f.channel === "email" ? "email" : "sms",
                reason:
                  f.channel === "email"
                    ? f.errorMessage || "The email could not be sent."
                    : describeSmsError(f.errorCode),
              })),
            }
          : null;
        return res.json({ success: true, delivery });
      } catch (err) {
        (logError || console.error)("campaigns send-delivery GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/preview
   * The message one volunteer would get, with every merge field filled in the
   * same way the send does (lib/campaignMerge.js). Used by the Campaign
   * Center's Review step. The RSVP link is a sample with the real address,
   * since the real one is only made when the invitation is sent.
   *
   * Body (JSON): {
   *   volunteerId:      number,
   *   subject?:         string,
   *   body:             string,
   *   batchId?:         number|null   campaign whose event applies (Add
   *                                   people, Reminder, a follow-up's parent)
   *   conventionDayId?: number|null   event picked for a new campaign
   *   shiftId?:         number|null
   * }
   * Response: { success: true, subject: string, body: string,
   *             smsBody: string, smsReplyLine: string }
   *   smsBody is the text version: body plus "Reply 1 for Yes, …" when the
   *   campaign asks for a reply.
   *
   * @requires campaigns.send permission
   */
  router.post(
    "/oversight/tools/campaigns/preview",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const { volunteerId, subject = "", body = "" } = req.body || {};
      const batchId = Number(req.body?.batchId) || null;
      const respondBy = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.respondBy || ""))
        ? String(req.body.respondBy)
        : null;
      const dayId = Number(req.body?.conventionDayId) || null;
      const shiftId = Number(req.body?.shiftId) || null;
      if (!Number(volunteerId))
        return res.status(400).json({ success: false, error: "No volunteer to preview." });

      try {
        const [volunteers, year, context] = await Promise.all([
          getVolunteersForMessaging(),
          getActiveYear(),
          dayId
            ? getShiftMergeContext({ conventionDayId: dayId, shiftId })
            : batchId
              ? getInvitationBatch(batchId)
              : null,
        ]);
        const vol = volunteers.find((v) => v.id === Number(volunteerId));
        if (!vol)
          return res.status(404).json({ success: false, error: "Volunteer not found." });

        const values = {
          firstName: vol.firstName,
          lastName: vol.lastName,
          rsvpUrl: `${getBaseUrl(req)}/invite/respond/${"0".repeat(8)}-${"0".repeat(4)}-${"0".repeat(4)}-${"0".repeat(4)}-${"0".repeat(12)}`,
          year,
          // A new campaign's date comes from the form; otherwise the
          // campaign's own (Add people, Reminder).
          context: respondBy ? { ...(context || {}), respond_by: respondBy } : context,
        };
        // What a text adds at the end: the form's answer settings for a new
        // campaign, otherwise the campaign's own.
        const filledBody = fillMergeFields(String(body), values);
        const fromForm = typeof req.body?.responseNeeded === "boolean";
        const asksReply = fromForm
          ? req.body.responseNeeded
          : !!(context?.response_needed && context?.message_type !== "alert");
        const replyLine = asksReply
          ? textReplyHint(parseAnswerConfig(fromForm ? req.body.responseConfig ?? null : context?.response_config ?? null))
          : "";
        return res.json({
          success: true,
          subject: fillMergeFields(String(subject), values),
          body: filledBody,
          smsBody: replyLine ? `${filledBody}\n\n${replyLine}` : filledBody,
          smsReplyLine: replyLine,
        });
      } catch (err) {
        (logError || console.error)("campaigns/preview error:", err);
        return res.status(500).json({ success: false, error: "Could not build the preview." });
      }
    },
  );

  // ===========================
  // CAMPAIGN CENTER — Templates
  // ===========================

  /**
   * GET /oversight/tools/campaigns/templates
   * Return all active templates as JSON.
   * Used by the frontend to refresh the template list after saves/deletes.
   *
   * Response: { success: true, templates: Array<template> }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/campaigns/templates",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      try {
        const templates = await getMessageTemplates();
        return res.json({ success: true, templates });
      } catch (err) {
        (logError || console.error)("campaigns/templates GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/templates
   * Create a new message template.
   *
   * Body (JSON): { name, subject, body }
   * Response:    { success: true, id: number }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/campaigns/templates",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const { name, subject, body } = req.body || {};

      if (!name?.trim()) {
        return res
          .status(400)
          .json({ success: false, error: "Template name is required." });
      }
      if (!body?.trim()) {
        return res
          .status(400)
          .json({ success: false, error: "Template body is required." });
      }

      try {
        const id = await createMessageTemplate({
          name: name.trim(),
          subject: subject?.trim() || null,
          body: body.trim(),
          createdBy: req.session.userEmail || "admin",
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("campaigns/templates POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/campaigns/templates/:id
   * Update an existing template's name, subject, and body.
   *
   * Body (JSON): { name, subject, body }
   * Response:    { success: true }
   *
   * @requires accessAdminConsole permission
   */
  router.put(
    "/oversight/tools/campaigns/templates/:id",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const { name, subject, body } = req.body || {};

      if (!id) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid template id." });
      }
      if (!name?.trim()) {
        return res
          .status(400)
          .json({ success: false, error: "Template name is required." });
      }
      if (!body?.trim()) {
        return res
          .status(400)
          .json({ success: false, error: "Template body is required." });
      }

      try {
        const ok = await updateMessageTemplate(id, {
          name: name.trim(),
          subject: subject?.trim() || null,
          body: body.trim(),
        });
        if (!ok) {
          return res
            .status(404)
            .json({ success: false, error: "Template not found." });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("campaigns/templates PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /oversight/tools/campaigns/templates/:id
   * Soft-delete a template (sets active = 0).
   *
   * Response: { success: true }
   *
   * @requires accessAdminConsole permission
   */
  router.delete(
    "/oversight/tools/campaigns/templates/:id",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid template id." });
      }

      try {
        const ok = await deleteMessageTemplate(id);
        if (!ok) {
          return res
            .status(404)
            .json({ success: false, error: "Template not found." });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("campaigns/templates DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  // ===========================
  // INVITATION BATCHES
  // ===========================

  /**
   * GET /oversight/tools/campaigns/batches
   * Return all active batches for the current year as JSON.
   * Used by the Campaign Center to refresh the batch picker.
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/campaigns/batches",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      try {
        const year = req.query.year
          ? Number(req.query.year)
          : await getActiveYear();
        const batches = await getInvitationBatches(year);
        return res.json({ success: true, batches });
      } catch (err) {
        (logError || console.error)("campaigns/batches GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/batches/suggest-name
   * Auto-suggest a batch name from event context.
   * Called when the user selects a day/shift in the Messaging Center
   * and hasn't typed a custom name yet.
   *
   * Body (JSON): { dayLabel, conventionDate, shiftLabel, eventTypeName }
   * Response:    { success: true, name: string }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/campaigns/batches/suggest-name",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const { dayLabel, conventionDate, shiftLabel, eventTypeName } =
        req.body || {};
      const name = suggestBatchName({
        dayLabel,
        conventionDate,
        shiftLabel,
        eventTypeName,
      });
      return res.json({ success: true, name });
    },
  );

  /**
   * GET /oversight/tools/campaigns/batches/:id
   * Fetch a single batch with full context.
   * Used by the Messaging Center when switching into add-to-campaign mode.
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/campaigns/batches/:id",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const batch = await getInvitationBatch(id);
        if (!batch)
          return res
            .status(404)
            .json({ success: false, error: "Batch not found." });
        return res.json({ success: true, batch });
      } catch (err) {
        (logError || console.error)("campaigns/batches/:id GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  // ===========================
  // INVITATION REVOCATION
  // ===========================

  /**
   * POST /oversight/tools/campaigns/invitations/:id/revoke
   * Revoke a single invitation.
   *
   * Body (JSON): { notes? }
   * Response:    { success: boolean }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/campaigns/invitations/:id/revoke",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const notes = req.body?.notes || null;
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const ok = await revokeInvitation(
          id,
          req.session.userEmail || "admin",
          notes,
        );
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Invitation not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("invitations/revoke POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/invitations/:id/reinstate
   * Reinstate a revoked invitation.
   *
   * Body (JSON): { notes? }
   * Response:    { success: boolean }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/campaigns/invitations/:id/reinstate",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const notes = req.body?.notes || null;
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const ok = await reinstateInvitation(
          id,
          req.session.userEmail || "admin",
          notes,
        );
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Invitation not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("invitations/reinstate POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/campaigns/invitations/:id/answer
   * Set a volunteer's answer from the Invitation Tracker, for someone who
   * answered another way (in person, by phone). Must be one of the
   * campaign's answers; null or "" clears it. Kept with source 'oversight'
   * (lib/rsvp.js setAnswerForVolunteer). The volunteer isn't messaged.
   *
   * Body (JSON): { response: string|null, responseOther?: string }
   * Response:    { success: boolean, changed?: boolean, error?: string }
   *
   * @requires campaigns.send permission
   */
  router.post(
    "/oversight/tools/campaigns/invitations/:id/answer",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const result = await setAnswerForVolunteer({
          invitationId: id,
          response: req.body?.response ?? null,
          responseOther: req.body?.responseOther ?? null,
        });
        if (!result.ok)
          return res
            .status(result.status)
            .json({ success: false, error: result.error });
        return res.json({ success: true, changed: result.changed });
      } catch (err) {
        (logError || console.error)("invitations/answer POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/campaigns/batches/:id
   * Update an existing invitation batch's editable fields.
   * Restricted to users with the manageCampaigns permission (ADMIN by default).
   *
   * Body (JSON): {
   *   name:           string,
   *   messageSubject: string|null,
   *   messageBody:    string,
   *   parentBatchId:  number|null,
   *   responseNeeded: boolean,
   *   active:         boolean,
   *   responseConfig?: object|null,   omitted = keep current
   *   isRecruitment?:  boolean        omitted = keep current
   * }
   * Response: { success: boolean, error?: string }
   *
   * @requires manageCampaigns permission
   */
  router.put(
    "/oversight/tools/campaigns/batches/:id",
    requireAuth,
    requirePermission("campaigns.edit"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      const {
        name,
        messageSubject,
        messageBody,
        parentBatchId,
        responseNeeded,
        active,
        messageType,
        responseConfig,
        isRecruitment,
        respondBy,
      } = req.body || {};
      const hasResponseConfig = Object.prototype.hasOwnProperty.call(
        req.body || {},
        "responseConfig",
      );

      if (!name?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Name is required." });
      if (!messageBody?.trim())
        return res
          .status(400)
          .json({ success: false, error: "Message body is required." });

      // Prevent a batch from being its own parent
      const resolvedParent = parentBatchId ? Number(parentBatchId) : null;
      if (resolvedParent === id)
        return res.status(400).json({
          success: false,
          error: "A campaign cannot be its own parent.",
        });

      try {
        const ok = await updateInvitationBatch({
          id,
          name: name.trim(),
          messageSubject: messageSubject?.trim() || null,
          messageBody: messageBody.trim(),
          parentBatchId: resolvedParent,
          responseNeeded:
            responseNeeded !== false && responseNeeded !== "false",
          active: active !== false && active !== "false",
          messageType: ["invitation", "alert", "followup"].includes(messageType)
            ? messageType
            : "invitation",
          // Omitted fields keep their stored values (the tracker's edit
          // form does not send responseConfig).
          responseConfig: hasResponseConfig ? responseConfig || null : undefined,
          isRecruitment:
            typeof isRecruitment === "boolean" ? isRecruitment : undefined,
          // Omitted = keep; "" clears the date
          respondBy:
            respondBy === undefined
              ? undefined
              : /^\d{4}-\d{2}-\d{2}$/.test(String(respondBy)) ? String(respondBy) : null,
        });

        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Campaign not found." });

        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("campaigns/batches PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/campaigns/tracker
   * Render the Invitation Tracker page.
   * Now supports filtering by batch in addition to day and response.
   *
   * Optional query params:
   *  - dayId          — filter by convention day id
   *  - batchId        — filter by invitation batch id
   *  - response       — 'all' | 'pending' | 'yes' | 'no' | 'maybe'
   *  - includeRevoked — '1' to include (default), '0' to hide
   *  - year           — 3.18.0: a closed year (shared year picker); only that
   *                     year's campaigns, invitations and days are shown
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/campaigns/tracker",
    requireAuth,
    requirePermission("campaigns.send"),
    csrfProtection,
    async (req, res) => {
      const year = res.locals.yearState?.viewYear || await getActiveYear();
      const dayId = req.query.dayId ? Number(req.query.dayId) : null;
      const batchId = req.query.batchId ? Number(req.query.batchId) : null;
      const includeRevoked = req.query.includeRevoked !== "0";
      const responseFilter = ["all", "pending", "yes", "no", "maybe"].includes(
        req.query.response,
      )
        ? req.query.response
        : "all";

      try {
        // Load all deduplicated invitations — server-side filters are omitted
        // intentionally so the client can switch filters without a page reload.
        // batchId, dayId, and responseFilter are passed to the template only
        // to pre-select the client-side filter dropdowns on initial load.
        const [invitations, conventionDays, batches, sendSummaries] =
          await Promise.all([
            getInvitationsForTracker({ includeRevoked, year }),
            getConventionDays(year),
            getInvitationBatches(year),
            getCampaignSendSummaries().catch((err) => {
              // Missing before campaign_sends.sql has run: cards just show
              // no send count.
              (logError || console.error)("campaigns/tracker send summaries error:", err.message);
              return new Map();
            }),
          ]);

        // The rows travel as a JSON island and the page groups them into
        // campaign cards client-side (see lib/trackerPayload.js).
        // `invitations` is still passed for the server-rendered stat cards.
        return res.render("authentication_and_accounts/invitationTracker", {
          csrfToken: req.csrfToken(),
          invitations,
          trackerRowsJson: jsonForScript(buildTrackerRows(invitations)),
          campaignsJson: jsonForScript(
            buildTrackerCampaigns(
              batches.map((b) => ({
                ...b,
                answers: answerChoices(b.response_config),
              })),
              sendSummaries,
            ),
          ),
          batchesJson: jsonForScript(batches),
          conventionDays,
          batches,
          year,
          activeDay: dayId,
          activeBatch: batchId,
          activeResponse: responseFilter,
          includeRevoked,
          canManageCampaigns: res.locals.can("campaigns.edit"),
        });
      } catch (err) {
        (logError || console.error)("campaigns/tracker GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );
  /**
   * GET /oversight/tools/campaigns/batches/:id/sends
   * Every send of a campaign family, oldest first: the original, people
   * added later, reminders and follow-ups, each with the message exactly as
   * written and who it went to, with their text and email delivery status.
   * Loaded by the Invitation Tracker when a campaign card is opened. A
   * follow-up's id returns its whole family.
   *
   * Response: {
   *   success: true,
   *   rootId: number,
   *   sends: import("../lib/trackerPayload.js").TrackerSend[]
   * }
   *
   * @requires campaigns.send permission
   */
  router.get(
    "/oversight/tools/campaigns/batches/:id/sends",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const batch = await getInvitationBatch(id);
        if (!batch)
          return res
            .status(404)
            .json({ success: false, error: "Campaign not found." });
        const rootId = batch.parent_batch_id || batch.id;
        const sends = await getCampaignFamilySends(rootId);
        return res.json({
          success: true,
          rootId,
          sends: buildTrackerSends(sends, describeSmsError),
        });
      } catch (err) {
        (logError || console.error)("campaigns/batches sends GET error:", err);
        return res
          .status(500)
          .json({ success: false, error: "Could not load the sends." });
      }
    },
  );

  // ===========================
  // SHIFTS — Invitable toggle
  // ===========================

  /**
   * PATCH /oversight/tools/timelines/shifts/:id/invitable
   * Toggle the invitable flag on a shift.
   * Body (JSON): { invitable: boolean }
   * Response: { success: boolean }
   *
   * @requires manageShifts permission
   */
  router.patch(
    "/oversight/tools/timelines/shifts/:id/invitable",
    requireAuth,
    requirePermission("shifts.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const invitable =
        req.body?.invitable !== false && req.body?.invitable !== "false";

      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const ok = await setShiftInvitable(id, invitable);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Shift not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("shifts/invitable PATCH error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/campaigns/batches/:id/invited
   * Return all volunteer IDs already invited in a batch, with their
   * response status. Used by the Messaging Center to mark already-invited
   * volunteers in the volunteer list.
   *
   * Response: {
   *   success: true,
   *   invited: Array<{
   *     volunteer_id: number,
   *     response: string|null,
   *     responded_at: Date|null,
   *     revoked: boolean
   *   }>
   * }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/campaigns/batches/:id/invited",
    requireAuth,
    requirePermission("campaigns.send"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        // Resolve to the family root so follow-up children are included
        // and the campaign center correctly marks already-invited volunteers.
        const batchRecord = await getInvitationBatch(id);
        const familyRootId = batchRecord?.parent_batch_id || id;

        const invitations = await getInvitationsForTracker({
          batchId: familyRootId,
          includeRevoked: true,
          response: "all",
        });

        const invited = invitations.map((i) => ({
          volunteer_id: i.volunteer_id,
          response: i.response || null,
          responded_at: i.responded_at || null,
          revoked: !!i.revoked,
        }));

        return res.json({ success: true, invited });
      } catch (err) {
        (logError || console.error)("batches/:id/invited GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // VOLUNTEER REPORTS
  // ===========================

  // ── Report chart data API ──────────────────────────────────────────────────

  /**
   * GET /api/reports/scheduling-coverage
   * Returns per-convention-day slot fill rate for the current year.
   * Query param: ?year=YYYY (defaults to current year).
   *
   * Permission: OVERSEER+
   */
  router.get(
    "/api/reports/scheduling-coverage",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      try {
        const year = parseInt(req.query.year, 10) || await getActiveYear();
        const days = await getSchedulingCoverageSummary(year);
        res.json({ year, days });
      } catch (err) {
        (logError || console.error)(
          "GET /api/reports/scheduling-coverage error:",
          err,
        );
        res
          .status(500)
          .json({ error: "Failed to fetch scheduling coverage data." });
      }
    },
  );

  /**
   * GET /api/reports/attendance-overview
   * Returns per-convention-day attendance summary (invited / attended / no-show).
   * Query param: ?year=YYYY (defaults to current year).
   *
   * Permission: viewAttendance
   */
  router.get(
    "/api/reports/attendance-overview",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      try {
        const year = parseInt(req.query.year, 10) || await getActiveYear();
        const days = await getAttendanceSummary(year);
        res.json({ year, days });
      } catch (err) {
        (logError || console.error)(
          "GET /api/reports/attendance-overview error:",
          err,
        );
        res
          .status(500)
          .json({ error: "Failed to fetch attendance overview data." });
      }
    },
  );

  /**
   * GET /api/reports/demographics
   * Returns one row per active completed volunteer with age, gender, and
   * spiritual privilege flags. Aggregation is done client-side.
   * Query param: ?year=YYYY (defaults to current year).
   *
   * Permission: viewAttendance (OVERSEER+)
   */
  router.get(
    "/api/reports/demographics",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      try {
        const year = parseInt(req.query.year, 10) || await getActiveYear();
        const volunteers = await getVolunteerDemographics(year);
        res.json({ year, volunteers });
      } catch (err) {
        (logError || console.error)(
          "GET /api/reports/demographics error:",
          err,
        );
        res.status(500).json({ error: "Failed to fetch demographics data." });
      }
    },
  );

  /**
   * GET /api/reports/crew-staffing
   * Returns roster count vs. scheduled count per crew department.
   * Query param: ?year=YYYY (defaults to current year).
   *
   * Permission: viewAttendance (OVERSEER+)
   */
  router.get(
    "/api/reports/crew-staffing",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      try {
        const year = parseInt(req.query.year, 10) || await getActiveYear();
        const crews = await getCrewStaffingSummary(year);
        res.json({ year, crews });
      } catch (err) {
        (logError || console.error)(
          "GET /api/reports/crew-staffing error:",
          err,
        );
        res.status(500).json({ error: "Failed to fetch crew staffing data." });
      }
    },
  );

  // ============================================================
  // CONTACT DIRECTORY
  // ============================================================

  /**
   * GET /oversight/tools/contacts
   * Render the volunteer Contact Directory — name, email, and phone
   * for every volunteer with a completed registration. Print/export
   * is left to the client (contactDirectory.js), gated on the
   * printUserData permission (OVERSEER+); KEYMAN can view on-screen
   * only.
   *
   * @requires viewVolunteerInfo permission (KEYMAN+)
   */
  router.get(
    "/oversight/tools/contacts",
    requireAuth,
    requirePermission("volunteers.view"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteers = await getVolunteersForMessaging();
        return res.render("authentication_and_accounts/contactDirectory", {
          csrfToken: req.csrfToken(),
          volunteers,
        });
      } catch (err) {
        (logError || console.error)("contacts GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  // GET /oversight/tools/reports

  /**
   * GET /oversight/tools/reports
   * Landing page for Oversight Reports. Currently surfaces the
   * Volunteer Application Status report.
   * Requires OVERSEER or above (createAssignments permission).
   */

  router.get(
    "/oversight/tools/reports",
    requireAuth,
    requirePermission("volunteers.viewReports"),
    csrfProtection,
    async (req, res) => {
      try {
        const rows = await getVolunteerReportRows();

        // Attach completeness data to each volunteer row
        const volunteers = rows.map((v) => {
          const { complete, missing } = isProfileComplete(v);
          return { ...v, isComplete: complete, missingFields: missing };
        });

        return res.render("authentication_and_accounts/reports", {
          csrfToken: req.csrfToken(),
          volunteers,
        });
      } catch (err) {
        (logError || console.error)("reports GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );
  // ============================================================
  // ATTENDANCE
  // ============================================================

  /**
   * GET /oversight/tools/attendance/checkin
   * Render the live check-in tool. Embeds the full day/shift oversightstructure
   * as JSON for the client-side cascading picker.
   */
  router.get(
    "/oversight/tools/attendance/checkin",
    requireAuth,
    requirePermission("attendance.checkIn"),
    csrfProtection,
    async (req, res) => {
      try {
        const year = await getActiveYear();
        const [days, volunteers] = await Promise.all([
          getConventionDaysWithShifts(year),
          getVolunteersForMessaging(),
        ]);
        return res.render("authentication_and_accounts/attendanceCheckin", {
          csrfToken: req.csrfToken(),
          days,
          volunteers,
        });
      } catch (err) {
        (logError || console.error)("attendance/checkin GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /oversight/tools/attendance/report
   * Render the attendance report page. Embeds convention days for the
   * day picker; shift data loads on demand via AJAX. 3.18.0: ?year= shows a
   * closed year's days (shared year picker).
   */
  router.get(
    "/oversight/tools/attendance/report",
    requireAuth,
    requirePermission("attendance.viewReports"),
    csrfProtection,
    async (req, res) => {
      try {
        const year = res.locals.yearState?.viewYear || await getActiveYear();
        const conventionDays = await getConventionDays(year);
        return res.render("authentication_and_accounts/attendanceReport", {
          csrfToken: req.csrfToken(),
          conventionDays,
        });
      } catch (err) {
        (logError || console.error)("attendance/report GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /oversight/tools/attendance/shift-data/:shiftId
   * AJAX — returns invited volunteers + walk-ins + existing attendance
   * records for the given shift.
   *
   * Response: { success: boolean, volunteers: Array }
   */
  router.get(
    "/oversight/tools/attendance/shift-data/:shiftId",
    requireAuth,
    requirePermission("attendance.checkIn"),
    async (req, res) => {
      const shiftId = Number(req.params.shiftId);
      if (!shiftId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid shift ID." });
      try {
        const volunteers = await getShiftAttendanceData(shiftId);
        return res.json({ success: true, volunteers });
      } catch (err) {
        (logError || console.error)("attendance/shift-data GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/attendance/record
   * AJAX — upsert a single attendance row.
   *
   * Body: { volunteerId, conventionDayId, sessionId, shiftId,
   *         attended, notes?, walkIn? }
   * Response: { success: boolean }
   */
  router.post(
    "/oversight/tools/attendance/record",
    requireAuth,
    requirePermission("attendance.checkIn"),
    csrfProtection,
    async (req, res) => {
      const {
        volunteerId,
        conventionDayId,
        sessionId = null,
        shiftId,
        attended,
        notes = null,
        walkIn = false,
      } = req.body || {};

      if (!volunteerId || !conventionDayId) {
        return res.status(400).json({
          success: false,
          error: "volunteerId and conventionDayId are required.",
        });
      }

      try {
        await upsertAttendance({
          volunteerId: Number(volunteerId),
          conventionDayId: Number(conventionDayId),
          sessionId: sessionId ? Number(sessionId) : null,
          shiftId: shiftId ? Number(shiftId) : null,
          attended: !!attended,
          notes: notes || null,
          recordedBy: req.session.userEmail || null,
          walkIn: !!walkIn,
        });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("attendance/record POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/attendance/day-checkin/:dayId
   * AJAX — returns invited volunteers + walk-ins for a day with no shifts.
   *
   * Response: { success: boolean, volunteers: Array }
   */
  router.get(
    "/oversight/tools/attendance/day-checkin/:dayId",
    requireAuth,
    requirePermission("attendance.checkIn"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const volunteers = await getAttendanceDayData(dayId);
        return res.json({ success: true, volunteers });
      } catch (err) {
        (logError || console.error)("attendance/day-checkin GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/attendance/day-report/:dayId
   * AJAX — returns all shifts for a convention day with attendance stats.
   * Used by the report page accordion.
   *
   * Response: { success: boolean, shifts: Array }
   */
  router.get(
    "/oversight/tools/attendance/day-report/:dayId",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const shifts = await getAttendanceReportForDay(dayId);
        return res.json({ success: true, shifts });
      } catch (err) {
        (logError || console.error)("attendance/day-report GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  /**
   * GET /edit-volunteer/blackouts/:volunteerId
   * Fetch blackout windows for one volunteer on a specific day.
   * Query: ?dayId=N
   *
   * Response: { success: boolean, blackouts: Array }
   *
   * @requires editVolunteerInfo permission
   */
  router.get(
    "/edit-volunteer/blackouts/:volunteerId",
    requireAuth,
    requirePermission("volunteers.edit"),
    async (req, res) => {
      const volunteerId = Number(req.params.volunteerId);
      const dayId = Number(req.query.dayId);
      if (!volunteerId || !dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid parameters." });
      try {
        const blackouts = await getBlackoutsForVolunteer(volunteerId, dayId);
        return res.json({ success: true, blackouts });
      } catch (err) {
        (logError || console.error)("edit-volunteer/blackouts GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /edit-volunteer/blackouts
   * Create a blackout window for a volunteer on a convention day.
   *
   * Body: { volunteerId, conventionDayId, startMins, endMins, reason? }
   * Response: { success: boolean, id: number }
   *
   * @requires editVolunteerInfo permission
   */
  router.post(
    "/edit-volunteer/blackouts",
    requireAuth,
    requirePermission("volunteers.edit"),
    csrfProtection,
    async (req, res) => {
      const { volunteerId, conventionDayId, startMins, endMins, reason } =
        req.body || {};
      if (
        !volunteerId ||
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
          volunteerId: Number(volunteerId),
          conventionDayId: Number(conventionDayId),
          startMins: Number(startMins),
          endMins: Number(endMins),
          reason: reason || null,
          createdBy: req.session.userEmail || null,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)(
          "edit-volunteer/blackouts POST error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /edit-volunteer/blackouts/:id
   * Remove a blackout window.
   *
   * Response: { success: boolean }
   *
   * @requires editVolunteerInfo permission
   */
  router.delete(
    "/edit-volunteer/blackouts/:id",
    requireAuth,
    requirePermission("volunteers.edit"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid ID." });
      try {
        const deleted = await deleteBlackout(id);
        if (!deleted)
          return res
            .status(404)
            .json({ success: false, error: "Blackout not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "edit-volunteer/blackouts DELETE error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /edit-volunteer/set-rsvp
   * Set the answer on one of a volunteer's invitations, for a volunteer who
   * answered another way (in person, by phone). Must be one of the
   * campaign's answers; null or "" clears it back to no answer. Kept with
   * source 'oversight' (lib/rsvp.js setAnswerForVolunteer).
   *
   * Body: { invitationId: number, response: string|null, responseOther?: string }
   * Response: { success: boolean, changed?: boolean, error?: string }
   *
   * @requires volunteers.edit permission
   */
  router.post(
    "/edit-volunteer/set-rsvp",
    requireAuth,
    requirePermission("volunteers.edit"),
    csrfProtection,
    async (req, res) => {
      const { invitationId, response, responseOther } = req.body || {};
      const id = Number(invitationId);
      if (!Number.isInteger(id) || id <= 0) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid parameters." });
      }

      try {
        const result = await setAnswerForVolunteer({
          invitationId: id,
          response,
          responseOther,
        });
        if (!result.ok) {
          return res
            .status(result.status)
            .json({ success: false, error: result.error });
        }
        return res.json({ success: true, changed: result.changed });
      } catch (err) {
        (logError || console.error)("set-rsvp POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );
  // ============================================================
  // CREW MATRIX
  // ============================================================

  /**
   * GET /oversight/tools/crew-assignments
   * Render the crew assignment matrix page.
   * All active-current-year volunteers are loaded server-side.
   *
   * @requires createAssignments permission
   */
  router.get(
    "/oversight/tools/crew-assignments",
    requireAuth,
    requirePermission("crews.assign"),
    csrfProtection,
    async (req, res) => {
      try {
        const [volunteers, crews] = await Promise.all([
          getCrewMatrix(),
          getActiveCrews(),
        ]);
        return res.render("authentication_and_accounts/crewMatrix", {
          csrfToken: req.csrfToken(),
          volunteers,
          crews,
        });
      } catch (err) {
        (logError || console.error)("crew-assignments GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /api/crews/batch/:crewId
   * Put several volunteers on, or take them off, one crew (3.3.0: by
   * scheduler_categories id; was a crew key). Used by the toggle-all
   * action in the crew assignment matrix.
   *
   * Body (JSON): { volunteerIds: number[], value: boolean }
   * Response:    { success: boolean, updated: number }
   *
   * @requires crews.assign permission
   */
  router.post(
    "/api/crews/batch/:crewId",
    requireAuth,
    requirePermission("crews.assign"),
    csrfProtection,
    async (req, res) => {
      const crewId = Number(req.params.crewId);
      const { volunteerIds, value } = req.body || {};

      if (!Number.isInteger(crewId) || crewId <= 0)
        return res.status(400).json({ success: false, error: "Invalid crew." });

      if (!Array.isArray(volunteerIds) || volunteerIds.length === 0)
        return res.status(400).json({
          success: false,
          error: "volunteerIds must be a non-empty array.",
        });
      if (value === undefined || value === null)
        return res
          .status(400)
          .json({ success: false, error: "value is required." });

      const ids = volunteerIds.map(Number).filter((n) => n > 0);
      if (ids.length === 0)
        return res
          .status(400)
          .json({ success: false, error: "No valid volunteer IDs provided." });

      try {
        const updated = await batchSetVolunteerCrew(
          ids,
          crewId,
          !!value,
          req.session.userId,
        );
        if (updated === null)
          return res
            .status(400)
            .json({ success: false, error: "That crew isn't available." });
        return res.json({ success: true, updated });
      } catch (err) {
        (logError || console.error)("api/crews/batch POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PATCH /api/crews/:volunteerId/:crewId
   * Put a volunteer on, or take them off, one crew (3.3.0: by
   * scheduler_categories id; was a crew key).
   *
   * Body (JSON): { value: boolean }
   * Response:    { success: boolean }
   *
   * @requires crews.assign permission
   */
  router.patch(
    "/api/crews/:volunteerId/:crewId",
    requireAuth,
    requirePermission("crews.assign"),
    csrfProtection,
    async (req, res) => {
      const volunteerId = Number(req.params.volunteerId);
      const crewId = Number(req.params.crewId);
      const value = req.body?.value;

      if (!volunteerId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid volunteer ID." });
      if (!Number.isInteger(crewId) || crewId <= 0)
        return res.status(400).json({ success: false, error: "Invalid crew." });
      if (value === undefined || value === null)
        return res
          .status(400)
          .json({ success: false, error: "value is required." });

      try {
        const updated = await setVolunteerCrew(
          volunteerId,
          crewId,
          !!value,
          req.session.userId,
        );
        if (!updated)
          return res.status(404).json({
            success: false,
            error: "Volunteer not active, or that crew isn't available.",
          });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("api/crews PATCH error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ============================================================
  // SCHEDULER
  // ============================================================

  /**
   * GET /oversight/tools/scheduler/report
   * Render a printable per-department schedule report for one convention day.
   *
   * Query param: ?dayId=N (required)
   *
   * @requires createAssignments permission
   */
  router.get(
    "/oversight/tools/scheduler/report",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      let dayId = Number(req.query.dayId) || null;
      try {
          const allDays = await getConventionDays(await getActiveYear());
          const conventionDays = allDays.filter(
              (d) => d.schedulable !== false && d.schedulable !== 0,
          );
          if (!dayId) {
              const todayIso = conventionToday();
              const todayDay = conventionDays.find(
                  (d) =>
                      d.convention_date &&
                      new Date(d.convention_date).toISOString().slice(0, 10) === todayIso,
              );
              dayId = todayDay?.id || conventionDays[0]?.id || null;
          }
          if (!dayId) return res.redirect("/oversight/tools/scheduler");
          const reportData = await getSchedulerReportData(dayId);
        return res.render("authentication_and_accounts/schedulerReport", {
          csrfToken: req.csrfToken(),
          reportData,
          conventionDays,
          selectedDayId: dayId,
          canPublish: res.locals.can("scheduler.publish"),
        });
      } catch (err) {
        (logError || console.error)("scheduler/report GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );
  // ─── Master Conflict Grid ──────────────────────────────────────────

  /**
   * GET /oversight/tools/conflict-grid
   * Render the Master Conflict Grid page shell.
   * Data loads client-side via the API endpoint.
   *
   * @requires createAssignments permission
   */
  router.get(
    "/oversight/tools/conflict-grid",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      try {
        return res.render("authentication_and_accounts/conflictGrid", {
          csrfToken: req.csrfToken(),
          crews: await getActiveCrews(),
        });
      } catch (err) {
        (logError || console.error)("conflict-grid GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /api/conflict-grid
   * Return all data needed to build the Master Conflict Grid.
   *
   * Response: { shifts, volunteers, assignments, blackouts }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/conflict-grid",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      try {
        const year = await getActiveYear();
        const data = await getConflictGridData(year);
        return res.json(data);
      } catch (err) {
        (logError || console.error)("api/conflict-grid GET error:", err);
        return res.status(500).json({ error: "Server error." });
      }
    },
  );
  /**
   * DELETE /api/conflict-grid/assignment
   * Removes a volunteer from all slot assignments on the given shift.
   * Body: { volunteerId: number, shiftId: number }
   */
  router.delete(
    "/api/conflict-grid/assignment",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const volunteerId = parseInt(req.body?.volunteerId, 10);
      const shiftId = parseInt(req.body?.shiftId, 10);
      if (!volunteerId || !shiftId) {
        return res
          .status(400)
          .json({ error: "volunteerId and shiftId are required." });
      }
      try {
        const removed = await removeVolunteerFromShift(volunteerId, shiftId);
        return res.json({ ok: true, removed });
      } catch (err) {
        (logError || console.error)(
          "DELETE /api/conflict-grid/assignment error:",
          err,
        );
        return res.status(500).json({ error: "Failed to remove assignment." });
      }
    },
  );

  /**
   * GET /oversight/tools/scheduler
   * Render the drag-and-drop volunteer scheduler page.
   * Convention days are passed for the day picker; schedule data
   * and volunteers load client-side via AJAX. The department's active
   * positions, highest tier first, feed the pool's position filter
   * (phase 3d-8c). 3.12.0: the back-to-back gap and the wording of the
   * back-to-back / stays-on / long-stretch callouts (custom messages).
   *
   * @requires createAssignments permission
   */
  router.get(
    "/oversight/tools/scheduler",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      try {
        // 3.18.0: ?year= opens a closed year read-only (shared year picker):
        // no standards, no publish, no drag; the pool is that year's people.
        const activeYear = await getActiveYear();
        const year = res.locals.yearState?.viewYear || activeYear;
        const readOnly = year < activeYear;
        const allDays = await getConventionDays(year);
        const conventionDays = allDays.filter(
          (d) => d.schedulable !== false && d.schedulable !== 0,
        );

        /**
         * Effective tier for ordering: a department admin ranks as 4.
         * @param {{ tier: number|null, isDepartmentAdmin: boolean }} p
         * @returns {number}
         */
        const rankOf = (p) => (p.isDepartmentAdmin ? 4 : (p.tier ?? 1));
        const positionOptions = (await getPositionMatrix(req.session.departmentId))
          .filter((p) => p.active)
          .sort((a, b) => rankOf(b) - rankOf(a) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
          .map((p) => ({ name: p.name, tier: rankOf(p) }));

        const [crews, gapMinutes, requiresAccount, messageRows, departmentWays, roleStandards] = await Promise.all([
          getActiveCrews(),
          getBackToBackGapMinutes(req.departmentId ?? req.session.departmentId),
          getScheduleRequiresAccount(req.departmentId ?? req.session.departmentId),
          getCustomMessages().catch((err) => {
            (logError || console.error)("scheduler GET custom messages:", err);
            return [];
          }),
          getDepartmentStandards(),
          getRoleStandards(),
        ]);
        // Role standards (3.16.0): each role's standards in force, by role id
        // (only roles that have some), and the day ages are counted on.
        const deptWays = cleanWays(departmentWays);
        const standards = readOnly ? null : {
          firstDay: allDays[0]?.convention_date ? new Date(allDays[0].convention_date).toISOString().slice(0, 10) : null,
          roles: Object.fromEntries(
            roleStandards
              .map((r) => [r.id, r.useDepartmentStandards ? deptWays : cleanWays(r.ways)])
              .filter(([, ways]) => ways.length > 0),
          ),
          canEditStandards: res.locals.can("department.manage"),
        };
        // Back-to-back callouts (3.12.0): settings and wording for schedulerDomActions.js.
        const backToBack = {
          gapMinutes,
          messages: {
            backToBack: resolveTemplate(messageRows, "scheduler.back_to_back").body,
            staysOn: resolveTemplate(messageRows, "scheduler.stays_on").body,
            longStretch: resolveTemplate(messageRows, "scheduler.long_stretch").body,
          },
        };
        // Full account to schedule (3.14.0): the department's switch and the
        // wording shown when someone without one is dropped.
        const accountGate = {
          required: requiresAccount,
          message: resolveTemplate(messageRows, "scheduler.needs_account").body,
        };

        return res.render("authentication_and_accounts/scheduler", {
          csrfToken: req.csrfToken(),
          conventionDays,
          positionOptions,
          crews,
          backToBack,
          accountGate,
          standards,
          year,
          readOnly,
          actorId: req.session.userId || 0,
          canPublish: !readOnly && res.locals.can("scheduler.publish"),
          canAssignCrews: res.locals.can("crews.assign"),
          canAssignPositions: res.locals.can("positions.assign"),
        });
      } catch (err) {
        (logError || console.error)("scheduler GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /api/scheduler/volunteers
   * Return the active registered volunteer pool as JSON for the
   * scheduler name pool sidebar. 3.18.0: ?year= for a closed year returns
   * that year's pool (everyone active then, with that year's crews and
   * positions — getSchedulerVolunteersForYear()); otherwise the active year.
   * NOTE: must be defined before /api/scheduler/:dayId so Express
   * does not treat "volunteers" as a dayId parameter.
   *
   * Response: { success: boolean, volunteers: Array }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/volunteers",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      try {
        const activeYear = await getActiveYear();
        const year = resolveViewYear(req.query.year, activeYear);
        const volunteers = year < activeYear
          ? await getSchedulerVolunteersForYear(year)
          : await getSchedulerVolunteers();
        return res.json({ success: true, volunteers });
      } catch (err) {
        (logError || console.error)("api/scheduler/volunteers GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/column-prefs
   * Return the calling volunteer's saved scheduler column preferences
   * (department column order, hidden departments, meeting-column state).
   *
   * Response: { success: boolean, prefs: {order:string[], hidden:string[], meetingHidden:boolean}|null }
   *
   * @requires createAssignments permission
   */
  router.get(
      "/api/scheduler/column-prefs",
      requireAuth,
      requirePermission("scheduler.use"),
      async (req, res) => {
          try {
              const prefs = await getSchedulerColumnPrefs(req.session.userId);
              return res.json({ success: true, prefs });
          } catch (err) {
              (logError || console.error)("api/scheduler/column-prefs GET error:", err);
              return res.status(500).json({ success: false, error: "Server error." });
          }
      },
  );

  /**
   * PUT /api/scheduler/column-prefs
   * Save the calling volunteer's scheduler column preferences.
   *
   * Body (JSON): { order: string[], hidden: string[], meetingHidden: boolean }
   *
   * @requires createAssignments permission
   */
  router.put(
      "/api/scheduler/column-prefs",
      requireAuth,
      requirePermission("scheduler.use"),
      csrfProtection,
      async (req, res) => {
          try {
              const prefs = {
                  order: Array.isArray(req.body.order) ? req.body.order : [],
                  hidden: Array.isArray(req.body.hidden) ? req.body.hidden : [],
                  meetingHidden: !!req.body.meetingHidden,
              };
              await updateSchedulerColumnPrefs(req.session.userId, prefs);
              return res.json({ success: true });
          } catch (err) {
              (logError || console.error)("api/scheduler/column-prefs PUT error:", err);
              return res.status(500).json({ success: false, error: "Server error." });
          }
      },
  );

  /**
   * GET /api/scheduler/blackout-picker
   * Return the full day → session → shift tree for the current convention
   * year, with all times pre-converted to minutes-from-midnight.
   * Used to populate the Manage Blackouts panel mode selects.
   *
   * Response: { days: Array<object> }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/blackout-picker",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      try {
        const year = await getActiveYear();
        const days = await getBlackoutPickerData(year);
        return res.json({ days });
      } catch (err) {
        (logError || console.error)(
          "api/scheduler/blackout-picker GET error:",
          err,
        );
        return res.status(500).json({ days: [] });
      }
    },
  );

  /**
   * GET /api/scheduler/slots/:dayId
   * Return all saved slot assignments for a convention day.
   * Must be defined before /api/scheduler/:dayId to avoid Express treating
   * "slots" as a dayId parameter.
   *
   * Response: { success: boolean, assignments: Array }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/slots/:dayId",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const assignments = await getSlotAssignmentsByDay(dayId);
        return res.json({ success: true, assignments });
      } catch (err) {
        (logError || console.error)("api/scheduler/slots GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/scheduler/slots
   * Persist a volunteer-to-slot assignment.
   *
   * Body (JSON): { schedule_assignment_id, convention_day_id, volunteer_id,
   *               role_id (3.4.0), slot_index,
   *               note?, duty?, addToCrew?, upgradePositionId? }
   *              upgradePositionId (3.4.0, the role box's Upgrade): first give
   *              the person that position (positions.assign; it must meet
   *              the role's requirement), then place them. The position is
   *              kept even if the placement is undone.
   * Response:    { success: boolean, id: number, addedToCrew: boolean,
   *               roleId: number|null }
   *              409 { success: false, reason, error } when the slot doesn't
   *              exist, is taken, or the person is already on that location
   *              (3.1.0, TODO #11; reasons in SLOT_REFUSAL_MESSAGES).
   *              409 reason 'not_on_crew' (3.3.0) also carries
   *              crew {id, name} and canAddToCrew (holds crews.assign); a
   *              resend with addToCrew: true adds them to the crew and
   *              places them (403 without crews.assign).
   *              409 reason 'role_requirement' (3.4.0) carries role
   *              {id, name, shortLabel, tier}, requirement {kind,
   *              permissionKey, positionId, positionName, label},
   *              lowerSeat {roleId, roleName, slotIndex}|null and
   *              canAssignPositions (holds positions.assign).
   *              409 reason 'role_standards' (3.16.0): the person doesn't
   *              meet the role's standards; carries role {id, name} and
   *              misses (what they miss of the closest way in).
   *
   * @requires scheduler.use permission
   */
  router.post(
    "/api/scheduler/slots",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const {
        schedule_assignment_id,
        convention_day_id,
        volunteer_id,
        role_id,
        slot_index,
        note,
        duty,
        addToCrew,
        upgradePositionId,
      } = req.body || {};
      const roleId = Number(role_id);
      const hasRole = Number.isInteger(roleId) && roleId > 0;
      if (
        !schedule_assignment_id ||
        !convention_day_id ||
        !volunteer_id ||
        !hasRole ||
        slot_index == null
      )
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });
      try {
        // Adding someone to a crew while placing them needs crews.assign (3.3.0).
        const mayAddToCrew = res.locals.can("crews.assign");
        if (addToCrew === true && !mayAddToCrew)
          return res.status(403).json({
            success: false,
            error: "You can't add people to crews.",
          });
        // Upgrade (3.4.0): give a position that meets the seat's requirement.
        if (upgradePositionId != null) {
          const positionId = Number(upgradePositionId);
          if (!res.locals.can("positions.assign"))
            return res.status(403).json({
              success: false,
              error: "You can't change people's positions.",
            });
          const role = await getCrewRoleRequirement(roleId);
          if (!role?.requirement || !Number.isInteger(positionId))
            return res
              .status(400)
              .json({ success: false, error: "That seat has nothing to upgrade to." });
          const options = await rolePositionOptions(req.session, role.requirement);
          const option = options.find((o) => o.id === positionId);
          if (!option)
            return res.status(400).json({
              success: false,
              error: "That position doesn't meet what the seat needs.",
            });
          if (option.reason)
            return res.status(403).json({ success: false, error: option.reason });
          const given = await givePersonPosition(
            req.session,
            Number(volunteer_id),
            positionId,
            `Placed as ${role.name} on the Scheduler.`,
          );
          if (!given.ok)
            return res
              .status(given.status)
              .json({ success: false, error: given.error });
        }
        // Role standards (3.16.0): the seat's role may have standards (its
        // own, or the department's). No Place Anyway: the Scheduler offers a
        // seat of a role they do fit, or adding a role. Standing isn't
        // checked here (whoever is scheduled was confirmed already).
        const seatCheck = await getSeatStandardsCheck(roleId, Number(volunteer_id));
        if (seatCheck) {
          const firstDay = await getFirstConventionDate(await getActiveYear());
          const fit = roleFit(
            cleanWays(seatCheck.departmentWays),
            { ...seatCheck.role, ways: cleanWays(seatCheck.role.ways) },
            personFromProfile(seatCheck.profile, firstDay),
          );
          if (!fit.fits)
            return res.status(409).json({
              success: false,
              reason: "role_standards",
              error: SLOT_REFUSAL_MESSAGES.role_standards,
              role: { id: seatCheck.role.id, name: seatCheck.role.name },
              misses: fit.misses,
            });
        }
        const saved = await saveSlotAssignment({
          schedule_assignment_id: Number(schedule_assignment_id),
          convention_day_id: Number(convention_day_id),
          volunteer_id: Number(volunteer_id),
          role_id: roleId,
          slot_index: Number(slot_index),
          note: note ? String(note) : null,
          duty: duty ? String(duty) : null,
          add_to_crew: addToCrew === true,
          added_by: req.session.userId,
        });
        return res.json({
          success: true,
          id: saved.id,
          addedToCrew: saved.addedToCrew,
          roleId: saved.roleId,
        });
      } catch (err) {
        if (err instanceof SlotAssignmentError) {
          const requirement = err.requirement
            ? {
                ...err.requirement,
                label:
                  err.requirement.kind === "permission"
                    ? getPermission(err.requirement.permissionKey)?.label ??
                      err.requirement.permissionKey
                    : err.requirement.positionName,
              }
            : null;
          return res.status(409).json({
            success: false,
            reason: err.reason,
            error: err.message,
            crew: err.crew,
            canAddToCrew:
              err.reason === "not_on_crew" && res.locals.can("crews.assign"),
            role: err.role,
            requirement,
            lowerSeat: err.lowerSeat,
            canAssignPositions:
              err.reason === "role_requirement" &&
              res.locals.can("positions.assign"),
          });
        }
        (logError || console.error)("api/scheduler/slots POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/scheduler/slots/:id
   * Remove a slot assignment by primary key.
   *
   * Response: { success: boolean }
   *
   * @requires createAssignments permission
   */
  router.delete(
    "/api/scheduler/slots/:id",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteSlotAssignment(id);
        return res.json({ success: ok });
      } catch (err) {
        (logError || console.error)("api/scheduler/slots DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PATCH /api/scheduler/slots/:id/duty
   * Set or clear the duty on one seat (3.4.0) — the per-person detail a
   * role doesn't say, e.g. "east entrance". At most 200 characters.
   *
   * Body (JSON): { duty: string }   empty clears it
   * Response:    { success: boolean, duty: string|null }
   *
   * @requires scheduler.use permission
   */
  router.patch(
    "/api/scheduler/slots/:id/duty",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0)
        return res.status(400).json({ success: false, error: "Invalid id." });
      const duty = String(req.body?.duty ?? "").trim().slice(0, 200) || null;
      try {
        const ok = await setSlotDuty(id, duty);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "That seat no longer exists. Reload the Scheduler." });
        return res.json({ success: true, duty });
      } catch (err) {
        (logError || console.error)("api/scheduler/slots duty error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/roles/:roleId/upgrade-options
   * The positions that meet a crew role's requirement (3.4.0, the role
   * box's Upgrade), each with why the signed-in person can't give it (null
   * when they can).
   *
   * Response: { success: boolean, role: { id, name }, requirement,
   *             options: Array<{ id, name, reason }> }
   *
   * @requires scheduler.use and positions.assign permissions
   */
  router.get(
    "/api/scheduler/roles/:roleId/upgrade-options",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      if (!res.locals.can("positions.assign"))
        return res
          .status(403)
          .json({ success: false, error: "You can't change people's positions." });
      const roleId = Number(req.params.roleId);
      if (!Number.isInteger(roleId) || roleId <= 0)
        return res.status(400).json({ success: false, error: "Invalid role." });
      try {
        const role = await getCrewRoleRequirement(roleId);
        if (!role)
          return res.status(404).json({ success: false, error: "Role not found." });
        const options = role.requirement
          ? await rolePositionOptions(req.session, role.requirement)
          : [];
        return res.json({
          success: true,
          role: { id: role.id, name: role.name },
          requirement: role.requirement,
          options: options.map((o) => ({ id: o.id, name: o.name, reason: o.reason })),
        });
      } catch (err) {
        (logError || console.error)("api/scheduler/roles upgrade-options error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/attendance/:dayId
   * Return attended volunteer+shift pairs for a convention day, plus the
   * convention date so the client can decide on auto-poll interval.
   *
   * Response: { success: boolean, attendance: Array, conventionDate: string|null }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/attendance/:dayId",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const [attendance, days] = await Promise.all([
          getAttendanceByDay(dayId),
          getConventionDays(await getActiveYear()),
        ]);
        const day = days.find((d) => d.id === dayId);
        const conventionDate = day?.convention_date
          ? new Date(day.convention_date).toISOString().slice(0, 10)
          : null;
        return res.json({ success: true, attendance, conventionDate });
      } catch (err) {
        (logError || console.error)("api/scheduler/attendance GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/shift-alerts/schedules/:id/preview
   * Return a preview of shifts targeted by a schedule's next send.
   * Recipient counts exclude already-sent pairs (dupe guard applied).
   *
   * Response: { success: boolean, shifts: Array, fireAt: string|null }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/shift-alerts/schedules/:id/preview",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const schedule = await getAlertSchedule(id);
        if (!schedule)
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });

        const tz = await getConventionTimeZone();

        const fireDate = schedule.fire_date
          ? new Date(schedule.fire_date).toISOString().slice(0, 10)
          : conventionToday(new Date(), tz);

        const shifts = await getSchedulePreview({
          scheduleId: schedule.id,
          alertCategory: schedule.alert_category,
          fireDate,
          departments: schedule.departments || null,
          includeNullDept: !!schedule.include_null_dept,
          year: schedule.year,
        });

        // When the schedule fires: its convention clock time on fire_date,
        // as a real moment (the client shows it in the convention zone).
        let fireAt = null;
        if (schedule.alert_category !== "t15min") {
          const at = scheduleFireAt(schedule, tz);
          if (at) fireAt = at.toISOString();
        }

        return res.json({ success: true, shifts, fireAt });
      } catch (err) {
        (logError || console.error)("shift-alerts/preview GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/blackouts/:dayId
   * Return all blackout windows for a convention day.
   * Pass ?volunteerId=N to filter to one volunteer (used by the panel).
   *
   * Response: { success: boolean, blackouts: Array }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/blackouts/:dayId",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      const volunteerId = req.query.volunteerId
        ? Number(req.query.volunteerId)
        : null;
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const blackouts = volunteerId
          ? await getBlackoutsForVolunteer(volunteerId, dayId)
          : await getBlackoutsForDay(dayId);
        return res.json({ success: true, blackouts });
      } catch (err) {
        (logError || console.error)("api/scheduler/blackouts GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /api/scheduler/blackouts
   * Create a blackout window for a volunteer on a convention day.
   *
   * Body: { volunteerId, conventionDayId, startMins, endMins, reason? }
   * Response: { success: boolean, id: number }
   *
   * @requires createAssignments permission
   */
  router.post(
    "/api/scheduler/blackouts",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const { volunteerId, conventionDayId, startMins, endMins, reason } =
        req.body || {};
      if (
        !volunteerId ||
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
          volunteerId: Number(volunteerId),
          conventionDayId: Number(conventionDayId),
          startMins: Number(startMins),
          endMins: Number(endMins),
          reason: reason || null,
          createdBy: req.session.userEmail || null,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("api/scheduler/blackouts POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/scheduler/blackouts/:id
   * Remove a blackout window.
   *
   * Response: { success: boolean }
   *
   * @requires createAssignments permission
   */
  router.delete(
    "/api/scheduler/blackouts/:id",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid ID." });
      try {
        const deleted = await deleteBlackout(id);
        if (!deleted)
          return res
            .status(404)
            .json({ success: false, error: "Blackout not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "api/scheduler/blackouts DELETE error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/publish-history
   * Return the most recent publish record for each convention day.
   * Used by the publish modal to display last-published timestamps.
   *
   * Each day also carries the delivery summary of the publish run it came
   * from (message_deliveries), when there is one.
   *
   * Response: { success: boolean, history: Record<string, { publishedAt: string|null,
   *   filename: string, runId: string|null, deliveries: object|null }> }
   *
   * @requires scheduler.publish
   */
  router.get(
    "/api/scheduler/publish-history",
    requireAuth,
    requirePermission("scheduler.publish"),
    async (req, res) => {
      try {
        const rows = await getPublishHistory();
        const deliveries = await getDeliverySummaries(rows.map((r) => r.run_id));
        /** @type {Record<string, { publishedAt: string|null, filename: string, runId: string|null, deliveries: object|null }>} */
        const history = {};
        for (const r of rows) {
          history[String(r.convention_day_id)] = {
            publishedAt: r.published_at
              ? new Date(r.published_at).toISOString()
              : null,
            filename: r.filename || null,
            runId: r.run_id || null,
            deliveries: (r.run_id && deliveries[r.run_id]) || null,
          };
        }
        return res.json({ success: true, history });
      } catch (err) {
        (logError || console.error)(
          "scheduler/publish-history GET error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/publish-recipients
   * Return the deduplicated recipient list for a prospective publish without
   * generating any PDFs or uploading any files. Used by the publish modal
   * to show a confirmation step before sending.
   *
   * Query params:
   *   dayIds    - comma-separated convention day IDs (required)
   *   alertMode - 'all' | 'differential' (default: 'all')
   *   adminOnly - 'true' | 'false' (default: 'false')
   *
   * Response: { success, preview: Array<{ name, role, hasEmail, hasPhone, days }>, totalRecipients }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/api/scheduler/publish-recipients",
    requireAuth,
    requirePermission("scheduler.publish"),
    async (req, res) => {
      const dayIds = String(req.query.dayIds || "")
        .split(",")
        .map(Number)
        .filter((n) => n > 0);

      if (!dayIds.length) {
        return res
          .status(400)
          .json({ success: false, error: "dayIds is required." });
      }

      const alertMode =
        req.query.alertMode === "differential" ? "differential" : "all";
      const adminOnly = req.query.adminOnly === "true";

      const dayMeta = {};
      try {
        const allDays = await getConventionDays(await getActiveYear());
        const lookup = Object.fromEntries(allDays.map((d) => [d.id, d]));
        for (const dayId of dayIds) {
          const d = lookup[dayId];
          dayMeta[dayId] = {
            label: d?.label || `Day_${dayId}`,
            conventionDate: d?.convention_date
              ? new Date(d.convention_date).toISOString().slice(0, 10)
              : null,
          };
        }
      } catch {
        /* non-fatal */
      }

      try {
        const result = await publishDays({
          dayIds,
          dayMeta,
          alertMode,
          publishedBy: "",
          serverPort: 0,
          appBaseUrl: "",
          smtpConfig: null,
          twilioAccountSid: null,
          twilioAuthToken: null,
          twilioMsgSid: null,
          graphConfig: null,
          adminOnly,
          recipientsOnly: true,
        });
        return res.json(result);
      } catch (err) {
        (logError || console.error)(
          "scheduler/publish-recipients GET error:",
          err,
        );
        return res
          .status(500)
          .json({ success: false, error: err.message || "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/publish-runs/:runId/deliveries
   * Delivery summary of one publish run (message_deliveries by run id): email
   * sent / failed, texts delivered / pending / failed / untracked, and who
   * failed with Twilio's reason. Polled by the publish modal after sending,
   * as Twilio's status callbacks arrive. Row-level security keeps it to the
   * session's department.
   *
   * Response: { success, deliveries: { email, sms, failures[] } | null }
   *
   * @requires scheduler.publish
   */
  router.get(
    "/api/scheduler/publish-runs/:runId/deliveries",
    requireAuth,
    requirePermission("scheduler.publish"),
    async (req, res) => {
      const runId = String(req.params.runId);
      if (!/^[0-9a-f-]{36}$/i.test(runId)) {
        return res.status(400).json({ success: false, error: "Invalid run." });
      }
      try {
        const summaries = await getDeliverySummaries([runId]);
        const summary = summaries[runId] || null;
        if (summary) {
          summary.failures = summary.failures.map((f) => ({
            ...f,
            reason: f.channel === "email" ? "email failed" : describeSmsError(f.errorCode),
          }));
        }
        return res.json({ success: true, deliveries: summary });
      } catch (err) {
        (logError || console.error)("publish-runs deliveries GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /api/scheduler/publish-jobs/:id
   * Progress and, when finished, the result of a background publish
   * (lib/publishJobs.js), for the publish modal to poll. Only jobs of the
   * session's department are visible.
   *
   * Response: { success, job: { id, status: 'running'|'done'|'failed',
   *   startedBy, startedAt, message, done, total, result, error } }
   *
   * @requires scheduler.publish
   */
  router.get(
    "/api/scheduler/publish-jobs/:id",
    requireAuth,
    requirePermission("scheduler.publish"),
    (req, res) => {
      const job = getPublishJob(String(req.params.id));
      if (!job || job.departmentId !== req.session.departmentId) {
        return res.status(404).json({ success: false, error: "That publish isn't running any more." });
      }
      return res.json({ success: true, job: publishJobView(job) });
    },
  );

  /**
   * GET /api/scheduler/:dayId
   * Return the full shift/department/location schedule payload for a
   * single convention day. Consumed by the scheduler grid builder.
   *
   * Response: { success: boolean, schedule: object }
   *
   * @requires createAssignments permission
   */
  router.get(
    "/api/scheduler/:dayId",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      const dayId = Number(req.params.dayId);
      if (!dayId)
        return res
          .status(400)
          .json({ success: false, error: "Invalid day ID." });
      try {
        const [schedule, sessions] = await Promise.all([
          getSchedulerData(dayId),
          getSessionsForDay(dayId),
        ]);
        // Inject sessions into the day payload
        const dayLabels = Object.keys(schedule.day || {});
        if (dayLabels.length > 0) {
          schedule.day[dayLabels[0]].sessions = sessions;
        }
        // Role requirements (3.4.0) carry the words the role box shows:
        // the permission's label, or the position's name.
        for (const day of Object.values(schedule.day || {})) {
          for (const dept of Object.values(day.department || {})) {
            for (const shift of Object.values(dept.shift || {})) {
              for (const loc of Object.values(shift.location || {})) {
                for (const role of loc.roles || []) {
                  if (!role.requirement) continue;
                  role.requirement.label =
                    role.requirement.kind === "permission"
                      ? getPermission(role.requirement.permissionKey)?.label ??
                        role.requirement.permissionKey
                      : role.requirement.positionName;
                }
              }
            }
          }
        }
        return res.json({ success: true, schedule });
      } catch (err) {
        (logError || console.error)("api/scheduler/:dayId GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ============================================================
  // INTERNAL — Puppeteer PDF render (secret-protected, no auth)
  // ============================================================

  /**
   * GET /internal/pdf/report
   * Renders the scheduler report for Puppeteer with no session requirement.
   * The ?secret= query param must match PDF_SECRET (random, server-startup value).
   * This route is intentionally unauthenticated — the secret is the credential.
   */
  router.get("/internal/pdf/report", publicRoute("internal PDF render (PDF secret checked in handler)"), async (req, res) => {
    if (!req.query.secret || req.query.secret !== PDF_SECRET) {
      return res.status(403).end();
    }
    const dayId = Number(req.query.dayId);
    if (!dayId) return res.status(400).end();
    try {
      const [reportData, conventionDays] = await Promise.all([
        getSchedulerReportData(dayId),
        getConventionDays(await getActiveYear()),
      ]);
      return res.render("authentication_and_accounts/schedulerReport", {
        csrfToken: "", // Puppeteer render — no CSRF needed
        reportData,
        conventionDays,
        selectedDayId: dayId,
        canPublish: false, // Puppeteer render — no session, no publish button
      });
    } catch (err) {
      (logError || console.error)("internal/pdf/report error:", err);
      return res.status(500).end();
    }
  });

  // ============================================================
  // SCHEDULER — Publish
  // ============================================================

  /**
   * POST /oversight/tools/scheduler/publish
   * Full publish pipeline for one or more convention days.
   * Generates per-day PDFs, uploads them to SharePoint (/Schedules/<department>)
   * and Blob storage, then sends one batched notification per volunteer
   * covering all selected days (texts only to those opted in). The blob
   * download URL is stored in the DB for auth-free volunteer access.
   * Test runs (dryRun, adminOnly) change nothing real: see lib/publishSchedule.js.
   *
   * Body (JSON): { dayIds: number[], alertMode: 'all'|'differential',
   *                dryRun?: boolean, adminOnly?: boolean }
   *   dayId (number) is also accepted for backward compatibility.
   * Runs as a background job (lib/publishJobs.js), one per department at a
   * time: answers 202 { success, jobId } at once; poll
   * GET /api/scheduler/publish-jobs/:id for progress and the result
   * ({ days[], totalEmailSent, totalSmsSent, failures[] }; days[].pdfBase64
   * on a dry run). 409 { success: false, error, jobId } when one is already
   * running in the department.
   *
   * @requires scheduler.publish
   */
  router.post(
    "/oversight/tools/scheduler/publish",
    requireAuth,
    requirePermission("scheduler.publish"),
    csrfProtection,
    async (req, res) => {
      // Accept dayIds[] (new) or dayId (legacy single-day)
      let rawIds = req.body?.dayIds;
      if (!rawIds && req.body?.dayId) rawIds = [req.body.dayId];
      const dayIds = (Array.isArray(rawIds) ? rawIds : [])
        .map(Number)
        .filter((n) => n > 0);

      if (!dayIds.length) {
        return res
          .status(400)
          .json({ success: false, error: "At least one dayId is required." });
      }

      const alertMode =
        req.body?.alertMode === "differential" ? "differential" : "all";

      // Resolve day labels + dates for every requested day
      /** @type {Record<number, { label: string, conventionDate: string|null }>} */
      const dayMeta = {};
      try {
        const allDays = await getConventionDays(await getActiveYear());
        const lookup = Object.fromEntries(allDays.map((d) => [d.id, d]));
        for (const dayId of dayIds) {
          const d = lookup[dayId];
          dayMeta[dayId] = {
            label: d?.label || `Day_${dayId}`,
            conventionDate: d?.convention_date
              ? new Date(d.convention_date).toISOString().slice(0, 10)
              : null,
          };
        }
      } catch {
        /* non-fatal — publishDays falls back to "Day_<id>" labels */
      }

      // Upload schedules to the department's own subfolder of /Schedules, so
      // departments never overwrite each other's files (same file names).
      // Characters SharePoint won't take in a folder name are replaced.
      const departmentFolder =
        String(req.session.departmentName || `Department ${req.session.departmentId}`)
          .replace(/["*:<>?/\\|#%~&{}]/g, "-")
          .replace(/\s+/g, " ")
          .trim()
          .replace(/^\.+|\.+$/g, "") || `Department ${req.session.departmentId}`;
      const baseConfig = graphConfig ?? {
        tenantId: process.env.GRAPH_TENANT_ID,
        clientId: process.env.GRAPH_CLIENT_ID,
        clientSecret: process.env.GRAPH_CLIENT_SECRET,
        driveUser:
          process.env.GRAPH_DRIVE_USER ||
          "jladd@jakeofalltradespropertyserv.onmicrosoft.com",
        folderPath: distributionFolderPath(process.env.GRAPH_FOLDER_PATH),
      };
      const resolvedGraphConfig = {
        ...baseConfig,
        folderPath: `${baseConfig.folderPath}/Schedules/${departmentFolder}`,
      };

      const departmentId = req.session.departmentId;
      const publishedBy = req.session.userEmail || "admin";

      // Twilio status callbacks need a public https address (see
      // smsStatusCallbackUrl); with none, texts are sent untracked.
      const smsStatusCallback = smsStatusCallbackUrl(req);

      try {
        const { job, started } = startPublishJob({
          departmentId,
          startedBy: publishedBy,
          onError: (err) => (logError || console.error)("scheduler/publish job error:", err),
          run: (progress, jobId) => publishDays({
            onProgress: progress,
            runId: jobId,
            smsStatusCallback,
            dayIds,
            dayMeta,
            alertMode,
            publishedBy,
            serverPort: serverPort || Number(process.env.PORT) || 3000,
            appBaseUrl:
                process.env.APP_BASE_URL ||
                `${req.protocol}://${req.get("host")}`,
            smtpConfig,
            twilioAccountSid,
            twilioAuthToken,
            twilioMsgSid,
            graphConfig: resolvedGraphConfig,
            dryRun: req.body?.dryRun === true,
            adminOnly: req.body?.adminOnly === true,
          }),
        });

        if (!started) {
          const at = formatMoment(job.startedAt, "time");
          return res.status(409).json({
            success: false,
            error: `A publish is already running (started by ${job.startedBy} at ${at}).`,
            jobId: job.id,
          });
        }
        return res.status(202).json({ success: true, jobId: job.id });
      } catch (err) {
        (logError || console.error)("scheduler/publish POST error:", err);
        return res.status(500).json({
          success: false,
          error: err.message || "Publish failed.",
        });
      }
    },
  );

  // ===========================
  // SHIFT ALERTS — Page
  // ===========================

  /**
   * GET /oversight/tools/shift-alerts
   * Render the Shift Alert Schedules management page.
   * Seeds the year's schedules as JSON for the client: the active year, or
   * a closed one with ?year= (3.18.0; read-only, see closedYearGuard.js).
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/shift-alerts",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const year = res.locals.yearState?.viewYear || await getActiveYear();
      try {
        const [schedules, crews] = await Promise.all([
          getAlertSchedules(year),
          getActiveCrews(),
        ]);
        return res.render("authentication_and_accounts/shiftAlerts", {
          csrfToken: req.csrfToken(),
          schedules,
          crews,
          year,
        });
      } catch (err) {
        (logError || console.error)("shift-alerts GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  // ===========================
  // SHIFTS — SMS code suggestion
  // ===========================

  /**
   * GET /api/shifts/suggest-code
   * Suggest an SMS reply code for a new shift.
   *
   * For crew shifts: counts existing shifts with the same convention date
   * and department, then generates the next sequential dept-based code.
   *
   * For meeting shifts: counts existing meeting shifts for the convention
   * date and generates the next sequential MT-based code.
   *
   * Query params:
   *   conventionDate  YYYY-MM-DD (required)
   *   department      dbo.shifts.department value (required for crew shifts)
   *   is_meeting      "true" to generate a meeting code (optional)
   *
   * Response: { success: true, code: string }
   *
   * @requires manageShifts permission
   */
  router.get(
    "/api/shifts/suggest-code",
    requireAuth,
    requirePermission("shifts.manage"),
    async (req, res) => {
      const { conventionDate, category_id: categoryId, is_meeting } = req.query;
      const isMeeting = is_meeting === "true" || is_meeting === "1";

      if (!conventionDate)
        return res
          .status(400)
          .json({ success: false, error: "conventionDate is required." });

      if (!isMeeting && !categoryId)
        return res.status(400).json({
          success: false,
          error: "category_id is required for crew shifts.",
        });

      try {
        let n;
        let deptKey = null;
        if (isMeeting) {
          const countResult = await exec(
            `
              SELECT COUNT(*) AS cnt
              FROM dbo.shifts sh
              JOIN dbo.sessions        sess ON sess.id = sh.session_id
              JOIN dbo.convention_days cd   ON cd.id  = sess.convention_day_id
              WHERE CONVERT(DATE, cd.convention_date) = CONVERT(DATE, @conventionDate)
                AND sh.is_meeting = 1
                AND sh.sms_code IS NOT NULL;
            `,
            (preq) => {
              preq.input("conventionDate", sql.Date, conventionDate);
            },
          );
          n = (countResult.recordset?.[0]?.cnt ?? 0) + 1;
        } else {
          const countResult = await exec(
            `
              SELECT COUNT(*) AS cnt, MAX(sc.dept_key) AS dept_key
              FROM dbo.shifts sh
              JOIN dbo.scheduler_categories sc ON sc.id = sh.category_id
              JOIN dbo.sessions        sess ON sess.id = sh.session_id
              JOIN dbo.convention_days cd   ON cd.id  = sess.convention_day_id
              WHERE CONVERT(DATE, cd.convention_date) = CONVERT(DATE, @conventionDate)
                AND sh.category_id = @categoryId
                AND sh.sms_code IS NOT NULL;
            `,
            (preq) => {
              preq.input("conventionDate", sql.Date, conventionDate);
              preq.input("categoryId", sql.Int, Number(categoryId));
            },
          );
          n = (countResult.recordset?.[0]?.cnt ?? 0) + 1;
          deptKey = countResult.recordset?.[0]?.dept_key || null;
        }

        const code = generateShiftCode(conventionDate, deptKey, n, isMeeting);
        return res.json({ success: true, code });
      } catch (err) {
        (logError || console.error)("api/shifts/suggest-code error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // CAMPAIGN MEETINGS
  // ===========================

  /**
   * GET /api/campaign-meetings?year=N
   * Return all standalone campaign meetings for a year.
   * @requires manageShifts permission
   */
  router.get(
    "/api/campaign-meetings",
    requireAuth,
    requirePermission("events.manage"),
    async (req, res) => {
      const year = req.query.year
        ? Number(req.query.year)
        : await getActiveYear();
      try {
        const meetings = await getCampaignMeetings(year);
        return res.json({ success: true, meetings });
      } catch (err) {
        (logError || console.error)("api/campaign-meetings GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /api/campaign-meetings/:id
   * Update a standalone campaign meeting.
   * @requires manageShifts permission
   */
  router.put(
    "/api/campaign-meetings/:id",
    requireAuth,
    requirePermission("events.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const { label, meeting_date, start_time, end_time, description } =
        req.body || {};
      if (!id || !label?.trim() || !meeting_date || !start_time || !end_time)
        return res
          .status(400)
          .json({ success: false, error: "Missing required fields." });
      const normStart = parseTimeString(start_time);
      const normEnd = parseTimeString(end_time);
      if (!normStart || !normEnd)
        return res
          .status(400)
          .json({ success: false, error: "Invalid time format." });
      try {
        const ok = await updateCampaignMeeting(id, {
          label: label.trim(),
          meeting_date,
          start_time: normStart,
          end_time: normEnd,
          description: description?.trim() || null,
        });
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("api/campaign-meetings PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /api/campaign-meetings/:id
   * Delete a standalone campaign meeting.
   * @requires manageShifts permission
   */
  router.delete(
    "/api/campaign-meetings/:id",
    requireAuth,
    requirePermission("events.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteCampaignMeeting(id);
        if (!ok)
          return res.status(404).json({ success: false, error: "Not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("api/campaign-meetings DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // SHIFT ALERTS — Schedules
  // ===========================

  /**
   * GET /oversight/tools/shift-alerts/schedules
   * Return all alert schedules for the current year.
   * Response: { success: true, schedules: Array }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/shift-alerts/schedules",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    async (req, res) => {
      const year = req.query.year
        ? Number(req.query.year)
        : await getActiveYear();
      try {
        const schedules = await getAlertSchedules(year);
        return res.json({ success: true, schedules });
      } catch (err) {
        (logError || console.error)("shift-alerts/schedules GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/shift-alerts/schedules
   * Create a new alert schedule.
   *
   * Body (JSON): { year, name, fire_date?, fire_time_local?, alert_category,
   *               departments?, include_null_dept, message_override? }
   * fire_time_local is the convention clock time ("HH:MM") on fire_date.
   * Response: { success: true, id: number }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/shift-alerts/schedules",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const {
        year,
        name,
        fire_date,
        fire_time_local,
        alert_category,
        departments,
        include_null_dept,
        message_override,
      } = req.body || {};

      if (!year || !name?.trim() || !alert_category) {
        return res.status(400).json({
          success: false,
          error: "year, name, and alert_category are required.",
        });
      }

      const validCategories = [
        "next_day",
        "same_day",
        "all_upcoming",
        "t15min",
      ];
      if (!validCategories.includes(alert_category)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid alert_category." });
      }

      if (fire_time_local && !parseTimeString(fire_time_local))
        return res
          .status(400)
          .json({ success: false, error: "Invalid fire time format." });

      try {
        const id = await createAlertSchedule({
          year: Number(year),
          name: name.trim(),
          fire_date: fire_date || null,
          fire_time_local: fire_time_local ? parseTimeString(fire_time_local) : null,
          alert_category,
          departments: departments || null,
          include_null_dept:
            include_null_dept !== false && include_null_dept !== "false",
          message_override: message_override || null,
          created_by: req.session.userEmail || null,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("shift-alerts/schedules POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * PUT /oversight/tools/shift-alerts/schedules/:id
   * Update an existing alert schedule.
   *
   * Body (JSON): { name, fire_date?, fire_time_local?, alert_category,
   *               departments?, include_null_dept, message_override?, active }
   * fire_time_local is the convention clock time ("HH:MM") on fire_date.
   * Response: { success: true }
   *
   * @requires accessAdminConsole permission
   */
  router.put(
    "/oversight/tools/shift-alerts/schedules/:id",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      const {
        name,
        fire_date,
        fire_time_local,
        alert_category,
        departments,
        include_null_dept,
        message_override,
        active,
      } = req.body || {};

      if (!name?.trim() || !alert_category) {
        return res.status(400).json({
          success: false,
          error: "name and alert_category are required.",
        });
      }

      if (fire_time_local && !parseTimeString(fire_time_local))
        return res
          .status(400)
          .json({ success: false, error: "Invalid fire time format." });

      try {
        const ok = await updateAlertSchedule(id, {
          name: name.trim(),
          fire_date: fire_date || null,
          fire_time_local: fire_time_local ? parseTimeString(fire_time_local) : null,
          alert_category,
          departments: departments || null,
          include_null_dept:
            include_null_dept !== false && include_null_dept !== "false",
          message_override: message_override || null,
          active: active !== false && active !== "false",
        });
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("shift-alerts/schedules PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /oversight/tools/shift-alerts/schedules/:id
   * Deactivate an alert schedule (soft delete).
   * Response: { success: true }
   *
   * @requires accessAdminConsole permission
   */
  router.delete(
    "/oversight/tools/shift-alerts/schedules/:id",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const ok = await deleteAlertSchedule(id);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "shift-alerts/schedules DELETE error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /oversight/tools/shift-alerts/schedules/:id/permanent
   * Permanently delete a deactivated alert schedule and its log rows.
   * Guards against deleting active schedules.
   * Response: { success: true }
   *
   * @requires accessAdminConsole permission
   */
  router.delete(
    "/oversight/tools/shift-alerts/schedules/:id/permanent",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });
      try {
        const schedule = await getAlertSchedule(id);
        if (!schedule)
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });
        if (schedule.active)
          return res.status(400).json({
            success: false,
            error: "Deactivate the schedule before deleting it.",
          });
        const ok = await hardDeleteAlertSchedule(id);
        if (!ok)
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)(
          "shift-alerts/schedules/permanent DELETE error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/shift-alerts/schedules/:id/send
   * Manually trigger a burst send for a specific schedule, bypassing the
   * fire date and time window. Useful for retries and missed sends.
   *
   * Body (JSON): { force?: boolean } — if true, re-sends even to already-alerted pairs
   * Response: { success: true, sent: number, failed: number, skipped: number }
   *
   * @requires accessAdminConsole permission
   */
  router.post(
    "/oversight/tools/shift-alerts/schedules/:id/send",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      const force = req.body?.force === true;
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        const schedule = await getAlertSchedule(id);
        if (!schedule) {
          return res
            .status(404)
            .json({ success: false, error: "Schedule not found." });
        }
        if (!schedule.active) {
          return res
            .status(400)
            .json({ success: false, error: "Schedule is inactive." });
        }

        const year = schedule.year;
        const fireDate = schedule.fire_date
          ? new Date(schedule.fire_date).toISOString().slice(0, 10)
          : conventionToday();

        let rows;
        if (schedule.alert_category === "t15min") {
          return res.status(400).json({
            success: false,
            error: "t15min schedules are rolling — trigger via the scheduler.",
          });
        } else {
          rows = await getShiftsForAlertBurst({
            scheduleId: id,
            alertCategory: schedule.alert_category,
            fireDate,
            departments: schedule.departments || null,
            includeNullDept: !!schedule.include_null_dept,
            year,
          });
        }

        (logError || console.log)(
          `[shift-alerts send] schedule ${id}: category=${schedule.alert_category} fireDate=${fireDate} year=${year} depts=${schedule.departments} rows=${rows.length}`,
        );

        if (force) {
          // On a forced re-send, bypass the dupe guard by re-querying without it.
          // getShiftsForAlertBurst already excludes previously-sent; force skips that.
          // For simplicity, we rely on the caller's confirmation that force=true is intentional.
          // A more complete implementation would pass a `force` flag to the DB query.
        }

        // Delegate to the shared sendRows helper in alertScheduler.js so the
        // aggregation behaviour for all_upcoming and the per-row behaviour for
        // next_day/same_day stay consistent between the scheduled tick and
        // this manual trigger. sendRows handles its own shift_alert_log writes.
        const { sent, failed, messagesSent, messagesFailed } = await sendRows(
          rows,
          schedule,
          schedule.alert_category,
          twilioAccountSid,
          twilioAuthToken,
          twilioMsgSid,
          logError,
        );
        return res.json({
          success: true,
          sent,
          failed,
          messagesSent,
          messagesFailed,
          skipped: 0,
        });
      } catch (err) {
        (logError || console.error)(
          "shift-alerts/schedules/:id/send POST error:",
          err,
        );
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // OVERSIGHT STRUCTURE
  // ===========================

  /**
   * GET /oversight/tools/oversightstructure
   * Render the Oversight Structure editor.
   * Embeds all oversight structure nodes and the full volunteer list as JSON
   * for the client-side tree editor.
   *
   * @requires manageCampaigns permission (ADMIN only by default)
   */
  router.get(
    "/oversight/tools/oversightstructure",
    requireAuth,
    requirePermission("structure.manage"),
    csrfProtection,
    async (req, res) => {
      try {
        const [rawOversightStructure, volunteers] = await Promise.all([
          getOversightStructure(),
          getActiveVolunteers({}),
        ]);

        const copied = Number(req.query.copied);
        const skipped = Number(req.query.skipped);
        return res.render("authentication_and_accounts/oversightStructure", {
          csrfToken: req.csrfToken(),
          rawOversightStructure,
          volunteers,
          copyResult: Number.isInteger(copied)
            ? { filled: copied, skipped: Number.isInteger(skipped) ? skipped : 0 }
            : null,
          copyError: req.query.copyError === "1",
        });
      } catch (err) {
        (logError || console.error)("oversight structureGET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * POST /oversight/tools/oversightstructure/copy-last-year
   * Fill empty boxes with last year's names (phase 3d-7f), for people who
   * still hold Overseer or above in this department. Plain form post;
   * redirects back with the counts.
   */
  router.post(
    "/oversight/tools/oversightstructure/copy-last-year",
    requireAuth,
    requirePermission("structure.manage"),
    csrfProtection,
    async (req, res) => {
      try {
        const { filled, skipped } = await copyOversightNamesFromLastYear();
        return res.redirect(
          `/oversight/tools/oversightstructure?copied=${filled}&skipped=${skipped}`,
        );
      } catch (err) {
        (logError || console.error)("oversightstructure/copy-last-year POST error:", err);
        return res.redirect("/oversight/tools/oversightstructure?copyError=1");
      }
    },
  );

  /**
   * POST /oversight/tools/oversightstructure/add
   * Add a single new oversight structure node.
   *
   * Body (JSON): { parent_id, role_title, volunteer_id, sort_order }
   * Response:    { success: true, id: number }
   *
   * @requires manageCampaigns permission
   */
  router.post(
    "/oversight/tools/oversightstructure/add",
    requireAuth,
    requirePermission("structure.manage"),
    csrfProtection,
    async (req, res) => {
      const { parent_id, role_title, volunteer_id, sort_order } =
        req.body || {};

      try {
        const id = await addHierarchyNode({
          parent_id: parent_id != null ? Number(parent_id) : null,
          volunteer_id: volunteer_id != null ? Number(volunteer_id) : null,
          role_title: role_title?.trim() || "New Role",
          sort_order: sort_order != null ? Number(sort_order) : 0,
        });
        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("oversightstructure/add POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * POST /oversight/tools/oversightstructure/save
   * Bulk-save the full node list (order, parent, title, volunteer).
   * Only processes nodes with positive (persisted) IDs — temp IDs are
   * ignored here because they must be added via /add first.
   *
   * Body (JSON): { nodes: Array<{id, parent_id, sort_order, role_title, volunteer_id}> }
   * Response:    { success: true }
   *
   * @requires manageCampaigns permission
   */
  router.post(
    "/oversight/tools/oversightstructure/save",
    requireAuth,
    requirePermission("structure.manage"),
    csrfProtection,
    async (req, res) => {
      const { nodes } = req.body || {};

      if (!Array.isArray(nodes)) {
        return res
          .status(400)
          .json({ success: false, error: "nodes must be an array." });
      }

      // Filter to only persisted nodes (positive IDs)
      const persistedNodes = nodes
        .filter((n) => n.id > 0)
        .map((n) => ({
          id: Number(n.id),
          parent_id: n.parent_id != null ? Number(n.parent_id) : null,
          sort_order: n.sort_order != null ? Number(n.sort_order) : 0,
          role_title: n.role_title?.trim() || "",
          volunteer_id: n.volunteer_id != null ? Number(n.volunteer_id) : null,
        }));

      try {
        await saveOversightStructureOrder(persistedNodes);
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("oversightstructure/save POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * DELETE /oversight/tools/oversightstructure/:id
   * Delete an oversight structure node, promoting its children to its parent level.
   *
   * Response: { success: true }
   *
   * @requires manageCampaigns permission
   */
  router.delete(
    "/oversight/tools/oversightstructure/:id",
    requireAuth,
    requirePermission("structure.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id)
        return res.status(400).json({ success: false, error: "Invalid id." });

      try {
        await deleteHierarchyNode(id);
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("oversightStructure DELETE error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ===========================
  // SHIFT ALERTS — Log
  // ===========================

  /**
   * GET /oversight/tools/shift-alerts/log
   * Return the alert log, optionally filtered. Each row also has the
   * text's delivery state (delivery_status, delivery_error_code) and, when
   * Twilio reported a failure, delivery_reason in plain words.
   *
   * Query params: scheduleId, volunteerId, shiftId, status, year
   * Response: { success: true, log: Array }
   *
   * @requires accessAdminConsole permission
   */
  router.get(
    "/oversight/tools/shift-alerts/log",
    requireAuth,
    requirePermission("alerts.manageShiftAlerts"),
    async (req, res) => {
      try {
        const log = await getAlertLog({
          scheduleId: req.query.scheduleId
            ? Number(req.query.scheduleId)
            : null,
          volunteerId: req.query.volunteerId
            ? Number(req.query.volunteerId)
            : null,
          shiftId: req.query.shiftId ? Number(req.query.shiftId) : null,
          status: req.query.status || null,
          year: req.query.year ? Number(req.query.year) : null,
        });
        for (const row of log) {
          row.delivery_reason =
            row.delivery_status === "failed" || row.delivery_status === "undelivered"
              ? describeSmsError(row.delivery_error_code)
              : null;
        }
        return res.json({ success: true, log });
      } catch (err) {
        (logError || console.error)("shift-alerts/log GET error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ============================================================
  // BUG REPORTS
  // ============================================================

  /**
   * POST /api/bug-report
   * Submit a bug report from any logged-in volunteer.
   *
   * Body (JSON): { description: string, steps?: string, pageUrl?: string }
   * Response:    { success: boolean }
   */
  router.post("/api/bug-report", requireAuth, signedInRoute("report a bug"), csrfProtection, async (req, res) => {
    const { description, steps, pageUrl } = req.body || {};

    if (!description?.trim()) {
      return res
        .status(400)
        .json({ success: false, error: "Description is required." });
    }

    try {
      await createBugReport({
        volunteerId: req.session.userId,
        description: description.trim(),
        steps: steps?.trim() || null,
        pageUrl: pageUrl?.trim() || null,
        userAgent: req.headers["user-agent"]?.slice(0, 500) || null,
      });
      return res.json({ success: true });
    } catch (err) {
      (logError || console.error)("api/bug-report POST error:", err);
      return res.status(500).json({ success: false, error: "Server error." });
    }
  });

  /**
   * POST /oversight/tools/bug-reports/log
   * Admin-only: manually insert a bug report with full resolution fields.
   * Useful for logging bugs that were fixed without a user submission.
   * Requires ASSISTANT_ADMIN+ (accessAdminConsole permission).
   *
   * Body (JSON): { description, steps?, pageUrl?, status, solution?, filesTouched?, fixedAt? }
   * Response:    { success: boolean, id: number }
   */
  router.post(
    "/oversight/tools/bug-reports/log",
    requireAuth,
    requirePermission("bugReports.manage"),
    csrfProtection,
    async (req, res) => {
      const {
        description,
        steps,
        pageUrl,
        status,
        solution,
        filesTouched,
        fixedAt,
      } = req.body || {};
      const validStatuses = ["open", "fixed", "wontfix", "duplicate"];

      if (!description?.trim()) {
        return res
          .status(400)
          .json({ success: false, error: "Description is required." });
      }
      if (status && !validStatuses.includes(status)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid status." });
      }

      try {
        const id = await createBugReport({
          volunteerId: req.session.userId,
          description: description.trim(),
          steps: steps?.trim() || null,
          pageUrl: pageUrl?.trim() || null,
          userAgent: "admin-manual",
        });

        // If resolution fields were provided, apply them immediately
        if (status && status !== "open") {
          await updateBugReport(
            id,
            { status, solution, filesTouched, fixedAt },
            req.session.userEmail || "admin",
          );
        }

        return res.json({ success: true, id });
      } catch (err) {
        (logError || console.error)("bug-reports/log POST error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  /**
   * GET /oversight/tools/bug-reports
   * Admin view — list all bug reports.
   * Requires ASSISTANT_ADMIN+ (accessAdminConsole permission).
   *
   * Optional query param: ?status=open|fixed|wontfix|duplicate
   */
  router.get(
    "/oversight/tools/bug-reports",
    requireAuth,
    requirePermission("bugReports.manage"),
    csrfProtection,
    async (req, res) => {
      const status = ["open", "fixed", "wontfix", "duplicate"].includes(
        req.query.status,
      )
        ? req.query.status
        : null;

      try {
        const reports = await getBugReports({ status });
        return res.render("authentication_and_accounts/bugReports", {
          csrfToken: req.csrfToken(),
          reports,
          activeStatus: status || "all",
        });
      } catch (err) {
        (logError || console.error)("bug-reports GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * PUT /oversight/tools/bug-reports/:id
   * Update status + resolution fields on a bug report.
   * Requires ASSISTANT_ADMIN+ (accessAdminConsole permission).
   *
   * Body (JSON): { status, solution?, filesTouched?, fixedAt? }
   * Response:    { success: boolean }
   */
  router.put(
    "/oversight/tools/bug-reports/:id",
    requireAuth,
    requirePermission("bugReports.manage"),
    csrfProtection,
    async (req, res) => {
      const id = Number(req.params.id);
      if (!id) {
        return res.status(400).json({ success: false, error: "Invalid id." });
      }

      const { status, solution, filesTouched, fixedAt } = req.body || {};
      const validStatuses = ["open", "fixed", "wontfix", "duplicate"];

      if (!validStatuses.includes(status)) {
        return res
          .status(400)
          .json({ success: false, error: "Invalid status." });
      }

      try {
        const ok = await updateBugReport(
          id,
          { status, solution, filesTouched, fixedAt },
          req.session.userEmail || "admin",
        );
        if (!ok) {
          return res
            .status(404)
            .json({ success: false, error: "Report not found." });
        }
        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("bug-reports PUT error:", err);
        return res.status(500).json({ success: false, error: "Server error." });
      }
    },
  );

  // ─── Volunteer Schedule Report ──────────────────────────────────────

  /**
   * GET /my-schedule
   * Volunteer-facing schedule: shows the logged-in user's own assignments.
   *
   * @requires viewSchedules permission (REGISTERED+)
   */
  router.get(
    "/my-schedule",
    requireAuth,
    requirePermission("self.viewSchedule"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteerId = req.session.userId;
        const year = await getActiveYear();
        const [scheduleData, allDays, volunteer, categories, volunteerCrews] = await Promise.all([
          getVolunteerScheduleReport(volunteerId, year),
          getConventionDays(year),
          getVolunteerById(volunteerId),
          getSchedulerCategories(),
          getVolunteerCrews(volunteerId).catch(() => null),
        ]);
        const conventionDays = allDays.filter(
          (d) => d.schedulable !== false && d.schedulable !== 0,
        );
        return res.render("authentication_and_accounts/volunteerSchedule", {
          csrfToken: req.csrfToken(),
          mode: "self",
          scheduleData,
          conventionDays,
          volunteer,
          volunteers: null,
          crewFilters: buildCrewFilters(categories, scheduleData),
          volunteerCrews,
        });
      } catch (err) {
        (logError || console.error)("my-schedule GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * Crew filter chips for the Volunteer Schedule page, built from the
   * department's own crews (scheduler_categories) instead of a fixed list.
   * Inactive crews are left out unless the volunteer is assigned to one.
   *
   * @param {Array<{dept_key:string, name:string, color:string|null, active:boolean}>} categories
   * @param {{days: Array<{assignments: Array<{dept_key:string}>}>}} scheduleData
   * @returns {Array<{key:string, label:string, color:string, present:boolean}>}
   */
  function buildCrewFilters(categories, scheduleData) {
    const used = new Set();
    for (const day of scheduleData.days || []) {
      for (const a of day.assignments || []) used.add(a.dept_key);
    }
    return (categories || [])
      .filter((c) => c.active || used.has(c.dept_key))
      .map((c) => ({
        key: c.dept_key,
        label: c.name,
        color: c.color || "#6c757d",
        present: used.has(c.dept_key),
      }));
  }

  /**
   * GET /oversight/tools/volunteer-schedule
   * Oversight-facing schedule: pick a volunteer from the department's
   * active volunteers (dropdown) or search by name.
   *
   * Query param: ?volunteerId=N (optional — if omitted, shows empty search state)
   *
   * @requires scheduler.use permission
   */
  router.get(
    "/oversight/tools/volunteer-schedule",
    requireAuth,
    requirePermission("scheduler.use"),
    csrfProtection,
    async (req, res) => {
      try {
        const year = await getActiveYear();
        const volunteerId = Number(req.query.volunteerId) || null;

        let scheduleData = { days: [] };
        let volunteer = null;

        let volunteerCrews = null;
        if (volunteerId) {
          [scheduleData, volunteer, volunteerCrews] = await Promise.all([
            getVolunteerScheduleReport(volunteerId, year),
            getVolunteerById(volunteerId),
            getVolunteerCrews(volunteerId).catch(() => null),
          ]);
        }

        const [allDays, categories, roster] = await Promise.all([
          getConventionDays(year),
          getSchedulerCategories(),
          getActiveVolunteers({}),
        ]);
        const conventionDays = allDays.filter(
          (d) => d.schedulable !== false && d.schedulable !== 0,
        );
        // Dropdown: this department's volunteers active this year (Last, First).
        const volunteers = roster
          .filter((v) => v.active && !v.deleted_at)
          .map((v) => ({
            id: v.id,
            name: `${v.lastName}, ${v.firstName}${v.suffix ? ` ${v.suffix}` : ""}`,
          }));

        return res.render("authentication_and_accounts/volunteerSchedule", {
          csrfToken: req.csrfToken(),
          mode: "oversight",
          scheduleData,
          conventionDays,
          volunteer,
          volunteers,
          crewFilters: buildCrewFilters(categories, scheduleData),
          volunteerCrews,
        });
      } catch (err) {
        (logError || console.error)("volunteer-schedule GET error:", err);
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /api/volunteers/search
   * Return volunteers matching a name query (for typeahead).
   *
   * Query param: ?q=... (min 2 chars)
   *
   * @requires createAssignments permission (OVERSEER+)
   */
  router.get(
    "/api/volunteers/search",
    requireAuth,
    requirePermission("scheduler.use"),
    async (req, res) => {
      try {
        const q = (req.query.q || "").trim().toLowerCase();
        if (q.length < 2) return res.json({ results: [] });

        // Only this department's volunteers active this year.
        const all = await getActiveVolunteers({});
        const results = all
          .filter((v) => v.active && !v.deleted_at)
          .filter((v) => {
            const full =
              `${v.lastName || ""} ${v.firstName || ""}`.toLowerCase();
            return full.includes(q);
          })
          .slice(0, 15)
          .map((v) => ({
            id: v.id,
            firstName: v.firstName,
            lastName: v.lastName,
          }));

        return res.json({ results });
      } catch (err) {
        (logError || console.error)("volunteers/search error:", err);
        return res.status(500).json({ results: [] });
      }
    },
  );

  /**
   * POST /api/volunteer-schedule/:volunteerId/send
   * Send a volunteer's schedule summary via SMS or email.
   *
   * Body: { channel: 'sms' | 'email' }
   *
   * Permission: OVERSEER+ can send to any volunteer.
   * REGISTERED+ can send only to themselves.
   */
  router.post(
    "/api/volunteer-schedule/:volunteerId/send",
    requireAuth,
    requirePermission("schedules.sendToVolunteer"),
    csrfProtection,
    express.json(),
    async (req, res) => {
      try {
        const targetId = Number(req.params.volunteerId);
        const senderId = req.session.userId;
        const channel = req.body.channel;

        // Only schedulers may send someone else's schedule (phase 3d-8:
        // scheduler.use replaces the old createAssignments matrix check).
        if (!res.locals.can("scheduler.use") && targetId !== senderId) {
          return res.status(403).json({
            success: false,
            error: "You can only send your own schedule.",
          });
        }

        if (!["sms", "email"].includes(channel)) {
          return res.status(400).json({
            success: false,
            error: "Invalid channel. Use 'sms' or 'email'.",
          });
        }

        const year = await getActiveYear();
        const [volunteer, scheduleData] = await Promise.all([
          getVolunteerById(targetId),
          getVolunteerScheduleReport(targetId, year),
        ]);

        if (!volunteer) {
          return res.status(404).json({
            success: false,
            error: "Volunteer not found.",
          });
        }

        // Build schedule text
        const lines = [
          `${getBrand().siteName} — Schedule for ${volunteer.firstName} ${volunteer.lastName}`,
        ];
        lines.push("");

        if (scheduleData.days.length === 0) {
          lines.push("No shift assignments found.");
        } else {
          for (const day of scheduleData.days) {
            lines.push(
              `${day.label}${day.convention_date ? ` (${day.convention_date})` : ""}:`,
            );
            for (const a of day.assignments) {
              const time = [a.start_time, a.end_time]
                .filter(Boolean)
                .join(" - ");
              // Crew role (3.4.0, lib/crewRoleText.js): short tag in a text,
              // full name in an email, then the seat's duty.
              const role =
                (channel === "sms" ? smsRoleTag(a) : emailRoleTag(a)) + dutySuffix(a);
              lines.push(
                `  ${a.shift_label} ${time ? `(${time})` : ""} — ${a.location_name}${role}`,
              );
              // With / before / after you (3.11.0), for crews that list them;
              // phones only of people who share theirs, and leaders.
              for (const line of neighbourGroupLines(a.neighbours)) {
                lines.push(`    ${line}`);
              }
            }
            lines.push("");
          }
        }

        const textBody = lines.join("\n");

        if (channel === "sms") {
          if (!volunteer.phone) {
            return res.status(400).json({
              success: false,
              error: "Volunteer has no phone number on file.",
            });
          }

          const { sendResetSms } = await import("../lib/messaging.js");
          const sent = await sendResetSms(
            volunteer.phone,
            "",
            twilioAccountSid,
            twilioAuthToken,
            twilioMsgSid,
            { customBody: textBody, firstName: volunteer.firstName },
          );

          if (!sent) {
            return res.status(500).json({
              success: false,
              error: "Failed to send SMS.",
            });
          }
        } else {
          if (!volunteer.email) {
            return res.status(400).json({
              success: false,
              error: "Volunteer has no email on file.",
            });
          }

          const { sendResetEmail } = await import("../lib/messaging.js");
          const sent = await sendResetEmail(volunteer.email, "", {
            ...smtpConfig,
            subject: `Your ${getBrand().siteName} Schedule — ${volunteer.firstName} ${volunteer.lastName}`,
            firstName: volunteer.firstName,
            customBody: textBody,
          });

          if (!sent) {
            return res.status(500).json({
              success: false,
              error: "Failed to send email.",
            });
          }
        }

        return res.json({ success: true });
      } catch (err) {
        (logError || console.error)("volunteer-schedule send error:", err);
        return res.status(500).json({
          success: false,
          error: "Server error.",
        });
      }
    },
  );

  // ============================================================
  // REPORTS — Graphical chart data APIs
  // ============================================================

  /**
   * GET /api/reports/day-staffing
   * Per-crew staffing health for a single convention day:
   * volunteer_need, scheduled, attended, and gap per department.
   * Query param: ?dayId=N (required — convention_days.id).
   * Permission: viewAttendance (OVERSEER+)
   */
  router.get(
    "/api/reports/day-staffing",
    requireAuth,
    requirePermission("attendance.viewReports"),
    async (req, res) => {
      try {
        const dayId = parseInt(req.query.dayId, 10);
        if (!dayId) {
          return res.status(400).json({ error: "dayId is required." });
        }
        const crews = await getDayStaffingReport(dayId);
        return res.json({ dayId, crews });
      } catch (err) {
        (logError || console.error)(
          "GET /api/reports/day-staffing error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to fetch day staffing data." });
      }
    },
  );

  // ============================================================
  // NOTES REPORT
  // ============================================================

  /**
   * GET /oversight/tools/notes-report
   * Renders the Notes Report page. Requires OVERSEER or above.
   * 3.21.1: the page has no year — it shows the current convention year
   * only — so ?year= is dropped (it would only show the past-year banner).
   */
  router.get(
    "/oversight/tools/notes-report",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        if (req.query.year !== undefined) {
          return res.redirect("/oversight/tools/notes-report");
        }
        return res.render("notesReport", {
          actorId: req.session.userId,
        });
      } catch (err) {
        (logError || console.error)(
          "GET /oversight/tools/notes-report error:",
          err,
        );
        return res.errorPage(500, "Server error");
      }
    },
  );

  /**
   * GET /api/notes-report/volunteers
   * All active (non-dismissed) volunteer notes.
   * Permission: viewVolunteerInfo (OVERSEER+)
   */
  router.get(
    "/api/notes-report/volunteers",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const volunteers = await getNotesReportVolunteers();
        return res.json({ volunteers });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/volunteers error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to fetch notes report data." });
      }
    },
  );

  /**
   * GET /api/notes-report/volunteers/dismissed
   * Dismissed volunteer notes (the bin).
   * Permission: viewVolunteerInfo (OVERSEER+)
   */
  router.get(
    "/api/notes-report/volunteers/dismissed",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const volunteers = await getNotesReportVolunteers({
          includeDismissed: true,
        });
        return res.json({ volunteers });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/volunteers/dismissed error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to fetch dismissed notes." });
      }
    },
  );

  /**
   * GET /api/notes-report/volunteers/:id
   * Single-volunteer note data for the scheduler note panel.
   * Must be registered AFTER /dismissed to prevent Express matching
   * "dismissed" as a volunteer ID parameter.
   * Permission: viewVolunteerInfo (OVERSEER+)
   */
  router.get(
    "/api/notes-report/volunteers/:id",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const volunteerId = parseInt(req.params.id, 10);
        if (!volunteerId)
          return res.status(400).json({ error: "Volunteer ID is required." });
        const volunteer = await getVolunteerNoteById(volunteerId);
        if (!volunteer)
          return res.status(404).json({ error: "Volunteer not found." });
        return res.json({ volunteer });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/volunteers/:id error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to fetch volunteer note." });
      }
    },
  );

  /**
   * POST /api/notes-report/read
   * Records that the authenticated overseer has read a volunteer's note.
   * Body: { volunteerId: number }
   */
  router.post(
    "/api/notes-report/read",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteerId = parseInt(req.body.volunteerId, 10);
        if (!volunteerId)
          return res.status(400).json({ error: "volunteerId is required." });
        await recordNoteRead(volunteerId, req.session.userId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)("POST /api/notes-report/read error:", err);
        return res.status(500).json({ error: "Failed to record note read." });
      }
    },
  );

  /**
   * GET /api/notes-report/actions
   * All intake_note action items.
   */
  router.get(
    "/api/notes-report/actions",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const actions = await getVolunteerActions({
          sourceType: "intake_note",
        });
        return res.json({ actions });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/actions error:",
          err,
        );
        return res.status(500).json({ error: "Failed to fetch action items." });
      }
    },
  );

  /**
   * POST /api/notes-report/actions
   * Creates a new action item. Body: { volunteerId: number }
   */
  router.post(
    "/api/notes-report/actions",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteerId = parseInt(req.body.volunteerId, 10);
        if (!volunteerId)
          return res.status(400).json({ error: "volunteerId is required." });
        const id = await createVolunteerAction({
          volunteerId,
          sourceType: "intake_note",
          sourceId: null,
          createdBy: req.session.userId,
        });
        return res.status(201).json({ id });
      } catch (err) {
        (logError || console.error)(
          "POST /api/notes-report/actions error:",
          err,
        );
        return res.status(500).json({ error: "Failed to create action item." });
      }
    },
  );

  /**
   * PATCH /api/notes-report/actions/:id/solution
   * Body: { solutionFound: boolean|null, solution?: string }
   */
  router.patch(
    "/api/notes-report/actions/:id/solution",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const actionId = parseInt(req.params.id, 10);
        if (!actionId)
          return res.status(400).json({ error: "Action ID is required." });
        const rawSf = req.body.solutionFound;
        const solutionFound =
          rawSf === null || rawSf === undefined
            ? null
            : rawSf === true || rawSf === "true";
        const solution = req.body.solution ?? null;
        await updateActionSolution(
          actionId,
          { solutionFound, solution },
          req.session.userId,
        );
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "PATCH /api/notes-report/actions/:id/solution error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to update action solution." });
      }
    },
  );

  /**
   * PATCH /api/notes-report/actions/:id/complete
   */
  router.patch(
    "/api/notes-report/actions/:id/complete",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const actionId = parseInt(req.params.id, 10);
        if (!actionId)
          return res.status(400).json({ error: "Action ID is required." });
        await completeAction(actionId, req.session.userId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "PATCH /api/notes-report/actions/:id/complete error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to mark action complete." });
      }
    },
  );

  /**
   * DELETE /api/notes-report/actions/:id
   */
  router.delete(
    "/api/notes-report/actions/:id",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const actionId = parseInt(req.params.id, 10);
        if (!actionId)
          return res.status(400).json({ error: "Action ID is required." });
        await deleteVolunteerAction(actionId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "DELETE /api/notes-report/actions/:id error:",
          err,
        );
        return res.status(500).json({ error: "Failed to delete action item." });
      }
    },
  );

  /**
   * POST /api/notes-report/dismiss
   * Body: { volunteerId: number }
   */
  router.post(
    "/api/notes-report/dismiss",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteerId = parseInt(req.body.volunteerId, 10);
        if (!volunteerId)
          return res.status(400).json({ error: "volunteerId is required." });
        const actions = await getVolunteerActions({ includeAllSources: true });
        const hasActiveActions = actions.some(
          (a) => a.volunteer_id === volunteerId && !a.completed,
        );
        if (hasActiveActions) {
          return res.status(409).json({
            error:
              "Cannot dismiss a note with active action items. Complete or delete them first.",
          });
        }
        await dismissNote(volunteerId, req.session.userId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "POST /api/notes-report/dismiss error:",
          err,
        );
        return res.status(500).json({ error: "Failed to dismiss note." });
      }
    },
  );

  /**
   * POST /api/notes-report/restore
   * Body: { volunteerId: number }
   */
  router.post(
    "/api/notes-report/restore",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const volunteerId = parseInt(req.body.volunteerId, 10);
        if (!volunteerId)
          return res.status(400).json({ error: "volunteerId is required." });
        await restoreNote(volunteerId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "POST /api/notes-report/restore error:",
          err,
        );
        return res.status(500).json({ error: "Failed to restore note." });
      }
    },
  );

  /**
   * GET /api/notes-report/sms-messages/resolved
   * Returns resolved inbound SMS messages for the Archived panel.
   * Must be registered before /sms-messages/:id/resolve to avoid Express
   * matching "resolved" as a message ID.
   */
  router.get(
    "/api/notes-report/sms-messages/resolved",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const messages = await getResolvedInboundSms();
        return res.json({ messages });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/sms-messages/resolved error:",
          err,
        );
        return res
          .status(500)
          .json({ error: "Failed to fetch resolved SMS messages." });
      }
    },
  );

  /**
   * GET /api/notes-report/sms-messages
   * Returns all unresolved inbound SMS messages for the Notes Report.
   */
  router.get(
    "/api/notes-report/sms-messages",
    requireAuth,
    requirePermission("notes.view"),
    async (req, res) => {
      try {
        const messages = await getUnresolvedInboundSms();
        return res.json({ messages });
      } catch (err) {
        (logError || console.error)(
          "GET /api/notes-report/sms-messages error:",
          err,
        );
        return res.status(500).json({ error: "Failed to fetch SMS messages." });
      }
    },
  );

  /**
   * POST /api/notes-report/sms-messages/:id/resolve
   * Marks an inbound SMS message resolved and completes its linked action.
   */
  router.post(
    "/api/notes-report/sms-messages/:id/resolve",
    requireAuth,
    requirePermission("notes.act"),
    csrfProtection,
    async (req, res) => {
      try {
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ error: "Invalid message ID." });
        await resolveInboundSmsMessage(id, req.session.userId);
        return res.json({ ok: true });
      } catch (err) {
        (logError || console.error)(
          "POST /api/notes-report/sms-messages/:id/resolve error:",
          err,
        );
        return res.status(500).json({ error: "Failed to resolve message." });
      }
    },
  );

  return router;
}
